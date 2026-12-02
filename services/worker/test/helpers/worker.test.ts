import { describe, expect, it } from 'vitest';
import { createTestWorker, splitSqlStatements } from './worker.js';

/** A realistic migration: header comments, block comment, multi-line DDL. */
const MIGRATION = `-- BiyaHey! platform migration
-- A line comment is not a statement.

CREATE TABLE example (
  id TEXT PRIMARY KEY,
  note TEXT NOT NULL DEFAULT ';'
);

/* Block comments can contain a ; and should be ignored. */
CREATE INDEX example_note_idx ON example (note);
`;

describe('splitSqlStatements', () => {
  it('drops comments and keeps semicolons inside string literals', () => {
    expect(splitSqlStatements(MIGRATION)).toHaveLength(2);
    const statements = splitSqlStatements("SELECT ';' AS semi; SELECT 2");
    expect(statements).toEqual(["SELECT ';' AS semi", 'SELECT 2']);
  });
});

describe('createTestWorker migrations', () => {
  it('applies a multi-line migration with comments', async () => {
    const { mf, dispose } = await createTestWorker({ migrations: [MIGRATION] });
    try {
      const db = await mf.getD1Database('DB');
      const inserted = await db
        .prepare("INSERT INTO example (id) VALUES ('a') RETURNING note")
        .first<{ note: string }>();
      expect(inserted).toEqual({ note: ';' });

      const index = await db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'example_note_idx'")
        .first<{ name: string }>();
      expect(index?.name).toBe('example_note_idx');
    } finally {
      await dispose();
    }
  });
});
