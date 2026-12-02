/**
 * Typed D1 queries for `submission_photos`.
 *
 * Shared by the photo routes (upload/store, task 5) and moderation (detail and
 * admin photo stream, task 6). The bytes live in R2 under `r2_key`; this table
 * is the index and the metadata the media route uses to serve a fixed type.
 */
import { allRows, firstRow, runStatement } from './client.js';

/** One `submission_photos` row. */
export interface PhotoRow {
  id: string;
  submission_id: string;
  r2_key: string;
  sha256: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  position: number;
  created_at: string;
}

/** The new-row fields a photo upload produces. */
export interface InsertPhotoInput {
  id: string;
  submissionId: string;
  r2Key: string;
  sha256: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  position: number;
  createdAt: string;
}

/** Insert one uploaded photo row. */
export async function insertPhoto(db: D1Database, input: InsertPhotoInput): Promise<void> {
  await runStatement(
    db,
    `INSERT INTO submission_photos (
       id, submission_id, r2_key, sha256, mime, bytes, width, height, position, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id,
      input.submissionId,
      input.r2Key,
      input.sha256,
      input.mime,
      input.bytes,
      input.width,
      input.height,
      input.position,
      input.createdAt,
    ],
  );
}

/** Every photo of a submission in upload order. */
export async function listPhotosForSubmission(
  db: D1Database,
  submissionId: string,
): Promise<PhotoRow[]> {
  return allRows<PhotoRow>(
    db,
    `SELECT * FROM submission_photos WHERE submission_id = ? ORDER BY position ASC`,
    [submissionId],
  );
}

/** Load one photo by id. */
export async function findPhotoById(
  db: D1Database,
  photoId: string,
): Promise<PhotoRow | null> {
  return firstRow<PhotoRow>(db, 'SELECT * FROM submission_photos WHERE id = ?', [photoId]);
}

/** Per-submission quota inputs: how many photo files and how many bytes so far. */
export interface PhotoTotals {
  count: number;
  bytes: number;
}

/** Count and byte total for a submission's photos. */
export async function photoTotalsForSubmission(
  db: D1Database,
  submissionId: string,
): Promise<PhotoTotals> {
  const row = await firstRow<{ count: number; bytes: number | null }>(
    db,
    `SELECT COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS bytes
       FROM submission_photos WHERE submission_id = ?`,
    [submissionId],
  );
  return { count: row?.count ?? 0, bytes: row?.bytes ?? 0 };
}

/** Find an identical image (same sha256) already attached to this submission. */
export async function findPhotoBySha(
  db: D1Database,
  submissionId: string,
  sha256: string,
): Promise<PhotoRow | null> {
  return firstRow<PhotoRow>(
    db,
    `SELECT * FROM submission_photos WHERE submission_id = ? AND sha256 = ? LIMIT 1`,
    [submissionId, sha256],
  );
}
