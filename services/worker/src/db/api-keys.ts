/**
 * Typed D1 queries for `api_keys`.
 *
 * Developer API keys are shown exactly once and stored only as
 * `sha256(key + API_KEY_PEPPER)`; `key_prefix` is the public identifying stub a
 * dashboard may display. Revocation is a timestamp, never a delete, so the audit
 * trail survives.
 */
import { allRows, firstRow, runStatement } from './client.js';

/** One `api_keys` row. */
export interface ApiKeyRow {
  id: string;
  name: string;
  key_hash: string;
  key_prefix: string;
  tier: 'developer' | 'partner';
  scopes: string;
  owner_email: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

/** Insert a newly issued key. */
export async function insertApiKey(
  db: D1Database,
  input: {
    id: string;
    name: string;
    keyHash: string;
    keyPrefix: string;
    tier: 'developer' | 'partner';
    scopes: string;
    ownerEmail: string | null;
    createdAt: string;
  },
): Promise<void> {
  await runStatement(
    db,
    `INSERT INTO api_keys (
       id, name, key_hash, key_prefix, tier, scopes, owner_email, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id,
      input.name,
      input.keyHash,
      input.keyPrefix,
      input.tier,
      input.scopes,
      input.ownerEmail,
      input.createdAt,
    ],
  );
}

/** Every key, newest first, for the admin dashboard. */
export async function listApiKeys(db: D1Database): Promise<ApiKeyRow[]> {
  return allRows<ApiKeyRow>(db, 'SELECT * FROM api_keys ORDER BY created_at DESC, id DESC');
}

/** Load one key by id. */
export async function findApiKeyById(
  db: D1Database,
  id: string,
): Promise<ApiKeyRow | null> {
  return firstRow<ApiKeyRow>(db, 'SELECT * FROM api_keys WHERE id = ?', [id]);
}

/** Load one key by its hash (the developer API's bearer-key lookup). */
export async function findApiKeyByHash(
  db: D1Database,
  keyHash: string,
): Promise<ApiKeyRow | null> {
  return firstRow<ApiKeyRow>(db, 'SELECT * FROM api_keys WHERE key_hash = ?', [keyHash]);
}

/**
 * Revoke a key, keeping the first revocation timestamp.
 *
 * Returns the resulting row, or null when the id does not exist.
 */
export async function revokeApiKey(
  db: D1Database,
  id: string,
  revokedAt: string,
): Promise<ApiKeyRow | null> {
  await runStatement(
    db,
    `UPDATE api_keys SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?`,
    [revokedAt, id],
  );
  return findApiKeyById(db, id);
}
