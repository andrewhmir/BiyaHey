/**
 * Typed D1 queries for `submissions`.
 *
 * The table is the anonymous-submission record: no account, one row per
 * submission, the manage token stored only as a hash, and the decision columns
 * written by moderation (task 6). Keep raw SQL here so routes stay readable and
 * every column has exactly one spelling in the codebase.
 */
import { allRows, firstRow, runStatement } from './client.js';
import type { SubmissionKind, SubmissionStatus } from '../domain/submission.js';

/** One `submissions` row, snake_case as D1 returns it. */
export interface SubmissionRow {
  id: string;
  token_hash: string;
  kind: SubmissionKind;
  status: SubmissionStatus;
  payload: string;
  evidence_url: string | null;
  notes: string | null;
  contact_email: string | null;
  contributor_handle: string | null;
  ip_hash: string;
  dup_key: string | null;
  schema_version: number;
  submitted_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decision_note: string | null;
  verification_method: string | null;
}

/** The new-row fields a create request produces. */
export interface InsertSubmissionInput {
  id: string;
  tokenHash: string;
  kind: SubmissionKind;
  payload: string;
  evidenceUrl: string | null;
  notes: string | null;
  contactEmail: string | null;
  contributorHandle: string | null;
  ipHash: string;
  dupKey: string;
  submittedAt: string;
}

/** The subset of a row the duplicate-rejection path needs to explain itself. */
export interface DuplicateHit {
  id: string;
  status: SubmissionStatus;
  submitted_at: string;
}

/** Insert a new `pending` submission. */
export async function insertSubmission(
  db: D1Database,
  input: InsertSubmissionInput,
): Promise<void> {
  await runStatement(
    db,
    `INSERT INTO submissions (
       id, token_hash, kind, status, payload, evidence_url, notes, contact_email,
       contributor_handle, ip_hash, dup_key, schema_version, submitted_at
     ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [
      input.id,
      input.tokenHash,
      input.kind,
      input.payload,
      input.evidenceUrl,
      input.notes,
      input.contactEmail,
      input.contributorHandle,
      input.ipHash,
      input.dupKey,
      input.submittedAt,
    ],
  );
}

/** Load one submission by id. */
export async function findSubmissionById(
  db: D1Database,
  id: string,
): Promise<SubmissionRow | null> {
  return firstRow<SubmissionRow>(db, 'SELECT * FROM submissions WHERE id = ?', [id]);
}

/**
 * Find the submission that `dupKey` already describes for this client within the
 * duplicate window.
 *
 * Withdrawn rows are ignored so a rider who withdraws a mistake can submit the
 * corrected version; decided rows still count, because re-submitting a rejected
 * or approved route is spam rather than a correction.
 */
export async function findRecentDuplicate(
  db: D1Database,
  input: { dupKey: string; ipHash: string; sinceIso: string },
): Promise<DuplicateHit | null> {
  return firstRow<DuplicateHit>(
    db,
    `SELECT id, status, submitted_at
       FROM submissions
      WHERE dup_key = ? AND ip_hash = ? AND submitted_at >= ? AND status <> 'withdrawn'
      ORDER BY submitted_at DESC
      LIMIT 1`,
    [input.dupKey, input.ipHash, input.sinceIso],
  );
}

/** Mark a submission withdrawn; the route has already checked the current state. */
export async function markSubmissionWithdrawn(
  db: D1Database,
  id: string,
): Promise<void> {
  await runStatement(
    db,
    `UPDATE submissions SET status = 'withdrawn' WHERE id = ?`,
    [id],
  );
}

/** The decision columns moderation writes (exported for the moderation routes). */
export interface SubmissionDecisionInput {
  id: string;
  status: SubmissionStatus;
  decidedAt: string;
  decidedBy: string;
  decisionNote: string | null;
  verificationMethod: string | null;
}

/** Record a moderation decision on the submission row. */
export async function applySubmissionDecision(
  db: D1Database,
  input: SubmissionDecisionInput,
): Promise<void> {
  await runStatement(
    db,
    `UPDATE submissions
        SET status = ?, decided_at = ?, decided_by = ?, decision_note = ?, verification_method = ?
      WHERE id = ?`,
    [
      input.status,
      input.decidedAt,
      input.decidedBy,
      input.decisionNote,
      input.verificationMethod,
      input.id,
    ],
  );
}

/** A moderation-queue row with the evidence counters the reviewer needs. */
export interface QueuedSubmission {
  id: string;
  kind: SubmissionKind;
  status: SubmissionStatus;
  submitted_at: string;
  contributor_handle: string | null;
  evidence_url: string | null;
  decided_at: string | null;
  /** The kind-specific JSON payload (route or patch), for the queue summary. */
  payload: string;
  photo_count: number;
}

/**
 * Newest-first queue page.
 *
 * Cursor pagination on `(submitted_at, id)` so a page boundary is stable even
 * when two submissions share a timestamp. `before` is the last row of the
 * previous page.
 */
export async function listQueuedSubmissions(
  db: D1Database,
  input: { status: SubmissionStatus; limit: number; before?: { submittedAt: string; id: string } },
): Promise<QueuedSubmission[]> {
  const params: Array<string | number | null> = [input.status];
  let cursorClause = '';
  if (input.before) {
    cursorClause = 'AND (s.submitted_at < ? OR (s.submitted_at = ? AND s.id < ?))';
    params.push(input.before.submittedAt, input.before.submittedAt, input.before.id);
  }
  params.push(input.limit);
  return allRows<QueuedSubmission>(
    db,
    `SELECT s.id, s.kind, s.status, s.submitted_at, s.contributor_handle, s.evidence_url,
            s.decided_at, s.payload,
            (SELECT COUNT(*) FROM submission_photos p WHERE p.submission_id = s.id) AS photo_count
       FROM submissions s
      WHERE s.status = ? ${cursorClause}
      ORDER BY s.submitted_at DESC, s.id DESC
      LIMIT ?`,
    params,
  );
}

/** Every approved submission, oldest first, for the community registry export. */
export async function listApprovedSubmissions(db: D1Database): Promise<SubmissionRow[]> {
  return allRows<SubmissionRow>(
    db,
    `SELECT * FROM submissions
      WHERE status = 'approved'
      ORDER BY submitted_at ASC, id ASC`,
  );
}
