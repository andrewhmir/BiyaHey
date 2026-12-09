/**
 * Evidence photo upload: `POST /api/submissions/:id/photos`.
 *
 * The rider authenticates with the manage token (bearer header or `?token=`),
 * sends `multipart/form-data` with up to five `photos` files, and gets back the
 * metadata for the stored photos. Every file is size-checked, magic-byte
 * sniffed, dimension-checked, metadata-stripped and re-probed before it reaches
 * R2; only the sanitized bytes are ever stored.
 *
 * Ordering matters for the limits: the cheap checks (auth, count, file size)
 * run first, then the per-IP daily quota is consumed, then the expensive
 * sanitization, then the per-submission totals and duplicate check, then the
 * writes. A rejected request never writes a partial batch: all files are
 * prepared and checked before the first R2 put.
 */
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { nowIso, requireDb } from '../db/client.js';
import { sha256Hex, timingSafeEqual } from '../db/hash.js';
import { findSubmissionById } from '../db/submissions.js';
import { findPhotoBySha, photoTotalsForSubmission } from '../db/photos.js';
import type { PhotoRow } from '../db/photos.js';
import { ensureRequestContext } from '../middleware/request-context.js';
import { enforceRateLimits, PHOTO_UPLOAD_LIMITS } from '../middleware/rate-limit.js';
import { ImageError, probeImage, type ImageProbe } from '../media/probe.js';
import { sanitizeImage } from '../media/sanitize.js';
import {
  MAX_PHOTO_BYTES,
  MAX_PHOTOS_PER_SUBMISSION,
  MAX_SUBMISSION_PHOTO_BYTES,
  preparePhoto,
  storePreparedPhoto,
  type PreparedPhoto,
  type StoredPhoto,
} from '../media/store.js';

/** Statuses in which a rider may still attach evidence. */
const OPEN_STATUSES = new Set(['pending', 'changes_requested']);

/** Map a container-level rejection to the documented API error. */
function imageFailureToApiError(error: unknown): ApiError {
  if (error instanceof ImageError) {
    return new ApiError(
      error.code === 'UNSUPPORTED_MEDIA' ? 415 : 400,
      error.code,
      error.message,
    );
  }
  throw error;
}

/** The manage token from the query string or the bearer header. */
function requestToken(c: Context<AppEnv>): string | undefined {
  const query = c.req.query('token');
  if (query !== undefined && query !== '') return query;
  const header = c.req.header('authorization');
  if (header === undefined) return undefined;
  const match = /^bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim();
}

/** Constant-time compare of the manage token against the stored hash. */
async function authorizeSubmission(
  row: { token_hash: string },
  token: string | undefined,
): Promise<void> {
  if (token === undefined || token === '') {
    throw new ApiError(401, 'TOKEN_INVALID', 'A manage token is required');
  }
  const candidate = await sha256Hex(token);
  if (!timingSafeEqual(candidate, row.token_hash)) {
    throw new ApiError(401, 'TOKEN_INVALID', 'Invalid manage token');
  }
}

const FORMAT_EXTENSION: Record<string, string> = {
  jpg: 'jpeg',
  jpeg: 'jpeg',
  png: 'png',
  webp: 'webp',
};

/**
 * Reject a file whose declared type or extension contradicts its magic bytes.
 *
 * The content type is advisory (browsers set it from the blob), so it is only
 * enforced when it makes a claim about an image format. The filename extension
 * is enforced the same way: `evidence.png` containing a JPEG is a spoof.
 */
function assertDeclaredTypeMatches(file: File, probe: ImageProbe): void {
  const declared = (file.type ?? '').trim().toLowerCase();
  if (declared.startsWith('image/') && declared !== probe.mime) {
    throw new ApiError(
      400,
      'UPLOAD_INVALID',
      `Declared type ${declared} does not match the file contents (${probe.mime})`,
    );
  }

  const name = (file.name ?? '').trim().toLowerCase();
  const dot = name.lastIndexOf('.');
  if (dot < 0) return;
  const extension = name.slice(dot + 1);
  const expectedFormat = FORMAT_EXTENSION[extension];
  if (expectedFormat !== undefined && expectedFormat !== probe.format) {
    throw new ApiError(
      400,
      'UPLOAD_INVALID',
      `File extension .${extension} does not match the file contents (${probe.mime})`,
    );
  }
}

/** Probe → sanitize → re-probe one upload. */
async function prepareUpload(file: File): Promise<PreparedPhoto> {
  if (file.size > MAX_PHOTO_BYTES) {
    throw new ApiError(400, 'UPLOAD_INVALID', 'Each photo must be 8 MiB or smaller');
  }
  const raw = new Uint8Array(await file.arrayBuffer());
  if (raw.length > MAX_PHOTO_BYTES) {
    throw new ApiError(400, 'UPLOAD_INVALID', 'Each photo must be 8 MiB or smaller');
  }

  try {
    const probe = probeImage(raw);
    assertDeclaredTypeMatches(file, probe);
    const sanitized = sanitizeImage(raw, probe);
    // Re-probe the output: a sanitizer regression must never store bytes that
    // the media route cannot serve as a valid image.
    const reprobed = probeImage(sanitized);
    return await preparePhoto(sanitized, reprobed);
  } catch (error) {
    throw imageFailureToApiError(error);
  }
}

/** Register the photo upload route. */
export function registerPhotoRoutes(app: Hono<AppEnv>): void {
  app.post('/api/submissions/:id/photos', async (c) => {
    const db = requireDb(c.env);
    const submission = await findSubmissionById(db, c.req.param('id'));
    if (submission === null) throw ApiError.notFound('Submission not found');

    await authorizeSubmission(submission, requestToken(c));

    if (!OPEN_STATUSES.has(submission.status)) {
      throw ApiError.conflict('This submission can no longer accept photos');
    }

    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    if (!contentType.startsWith('multipart/form-data')) {
      throw new ApiError(
        400,
        'UPLOAD_INVALID',
        'Upload must be multipart/form-data with a photos field',
      );
    }

    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      throw new ApiError(400, 'UPLOAD_INVALID', 'Could not read the multipart upload body');
    }
    const files = form
      .getAll('photos')
      .filter((entry): entry is File => typeof entry !== 'string');

    if (files.length === 0) {
      throw new ApiError(400, 'UPLOAD_INVALID', 'Attach at least one photo in the photos field');
    }
    if (files.length > MAX_PHOTOS_PER_SUBMISSION) {
      throw new ApiError(
        400,
        'UPLOAD_INVALID',
        `At most ${MAX_PHOTOS_PER_SUBMISSION} photos can be uploaded at once`,
      );
    }

    const totals = await photoTotalsForSubmission(db, submission.id);
    if (totals.count + files.length > MAX_PHOTOS_PER_SUBMISSION) {
      throw new ApiError(
        400,
        'UPLOAD_INVALID',
        `A submission can have at most ${MAX_PHOTOS_PER_SUBMISSION} photos (it already has ${totals.count})`,
      );
    }

    // The per-IP daily quota counts one unit per photo, so a five-photo batch
    // consumes five of the thirty daily uploads.
    const { ipHash } = await ensureRequestContext(c);
    for (const _file of files) {
      await enforceRateLimits(c, PHOTO_UPLOAD_LIMITS, ipHash);
    }

    const prepared: PreparedPhoto[] = [];
    let newBytes = 0;
    for (const file of files) {
      const photo = await prepareUpload(file);
      prepared.push(photo);
      newBytes += photo.sanitized.length;
    }

    if (totals.bytes + newBytes > MAX_SUBMISSION_PHOTO_BYTES) {
      throw new ApiError(
        400,
        'UPLOAD_INVALID',
        'The photos on a submission must total 40 MiB or less',
      );
    }

    // Reject a duplicate batch before the first write so an upload is all-or-nothing.
    const seen = new Set<string>();
    for (const photo of prepared) {
      if (seen.has(photo.sha256)) {
        throw new ApiError(400, 'UPLOAD_INVALID', 'The same photo was uploaded twice');
      }
      seen.add(photo.sha256);
      const existing: PhotoRow | null = await findPhotoBySha(db, submission.id, photo.sha256);
      if (existing !== null) {
        throw new ApiError(
          400,
          'UPLOAD_INVALID',
          'That photo is already attached to this submission',
        );
      }
    }

    const createdAt = nowIso();
    const stored: StoredPhoto[] = [];
    for (let index = 0; index < prepared.length; index += 1) {
      stored.push(
        await storePreparedPhoto(c.env, db, {
          submissionId: submission.id,
          position: totals.count + index,
          prepared: prepared[index] as PreparedPhoto,
          createdAt,
        }),
      );
    }

    return c.json({ photos: stored }, 201);
  });
}
