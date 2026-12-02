/**
 * Typed D1 queries for moderation: the append-only audit trail and the blocklist.
 *
 * A moderation decision never mutates history: it updates the submission row and
 * appends a `moderation_events` row. The blocklist stores only a peppered hash of
 * an IP or email, so an operator can block an abuser without the database keeping
 * the value itself.
 */
import type { Env } from '../env.js';
import { allRows, firstRow, runStatement } from './client.js';
import { hashIp, sha256Hex, ipHashPepper } from './hash.js';

/** One `moderation_events` row. */
export interface ModerationEventRow {
  id: string;
  submission_id: string;
  actor_email: string;
  actor_role: string;
  action: string;
  note: string | null;
  created_at: string;
}

/** Append one audit event. */
export async function insertModerationEvent(
  db: D1Database,
  input: {
    id: string;
    submissionId: string;
    actorEmail: string;
    actorRole: string;
    action: string;
    note: string | null;
    createdAt: string;
  },
): Promise<void> {
  await runStatement(
    db,
    `INSERT INTO moderation_events (
       id, submission_id, actor_email, actor_role, action, note, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id,
      input.submissionId,
      input.actorEmail,
      input.actorRole,
      input.action,
      input.note,
      input.createdAt,
    ],
  );
}

/** The audit timeline for one submission, oldest first. */
export async function listModerationEvents(
  db: D1Database,
  submissionId: string,
): Promise<ModerationEventRow[]> {
  return allRows<ModerationEventRow>(
    db,
    `SELECT * FROM moderation_events WHERE submission_id = ? ORDER BY created_at ASC`,
    [submissionId],
  );
}

/** The blocklist entry kinds, shared by the routes and the schema checks. */
export const BLOCKLIST_KINDS = ['ip', 'email', 'device'] as const;

/** The blocklist kinds the platform supports. */
export type BlocklistKind = (typeof BLOCKLIST_KINDS)[number];

/**
 * Hash a blocklist value the same way the matching code does.
 *
 * An IP uses the request-context hash (`sha256(ip + IP_HASH_PEPPER)`) so a
 * blocklisted client matches `submissions.ip_hash` exactly. Email and device
 * values are trimmed, lowercased and peppered the same way; the raw value is
 * never stored.
 */
export async function hashBlocklistValue(
  env: Env,
  kind: BlocklistKind,
  value: string,
): Promise<string> {
  if (kind === 'ip') return hashIp(env, value.trim());
  return sha256Hex(`${value.trim().toLowerCase()}${ipHashPepper(env)}`);
}

/** True when an unexpired blocklist row matches this hashed value. */
export async function isBlocklisted(
  db: D1Database,
  kind: BlocklistKind,
  valueHash: string,
  nowIso: string,
): Promise<boolean> {
  const row = await firstRow<{ id: string }>(
    db,
    `SELECT id FROM blocklist
      WHERE kind = ? AND value_hash = ? AND (expires_at IS NULL OR expires_at > ?)
      LIMIT 1`,
    [kind, valueHash, nowIso],
  );
  return row !== null;
}

/** Insert a blocklist entry; `valueHash` must come from {@link hashBlocklistValue}. */
export async function insertBlocklistEntry(
  db: D1Database,
  input: {
    id: string;
    kind: BlocklistKind;
    valueHash: string;
    reason: string | null;
    createdBy: string | null;
    createdAt: string;
    expiresAt: string | null;
  },
): Promise<void> {
  await runStatement(
    db,
    `INSERT INTO blocklist (id, kind, value_hash, reason, created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id,
      input.kind,
      input.valueHash,
      input.reason,
      input.createdBy,
      input.createdAt,
      input.expiresAt,
    ],
  );
}
