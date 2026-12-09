/**
 * Public media delivery: `GET|HEAD /api/media/:photoId`.
 *
 * Evidence photos are private until a moderator approves the submission. This
 * route is the only public reader: it answers for photos of an approved
 * submission and 404s everything else (a pending photo's existence is not
 * disclosed). Responses carry the plan's fixed security headers, an immutable
 * cache policy keyed on the sanitized bytes' SHA-256, conditional-request
 * support and single-range requests so a thumbnail can seek cheaply.
 *
 * The admin/pending stream is task 6's route; it reuses
 * {@link readPhotoBytes} from the media store rather than duplicating R2 access.
 */
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { requireDb } from '../db/client.js';
import { findSubmissionById } from '../db/submissions.js';
import { findPhotoById, type PhotoRow } from '../db/photos.js';
import { readPhotoBytes } from '../media/store.js';

/** Approved media is content-addressed by its SHA-256, so it never changes. */
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

/** One satisfiable byte range. */
interface ByteRange {
  offset: number;
  length: number;
}

/**
 * Parse a single `Range: bytes=…` header against a known object size.
 *
 * Returns `null` for a header this route does not honour (malformed or
 * multi-range, where the HTTP answer is the full object) and the string
 * `'invalid'` for a well-formed but unsatisfiable range (416).
 */
export function parseByteRange(header: string, size: number): ByteRange | 'invalid' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return null;
  const startText = match[1] ?? '';
  const endText = match[2] ?? '';
  if (startText === '' && endText === '') return 'invalid';

  if (startText === '') {
    const suffix = Number(endText);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
    const length = Math.min(suffix, size);
    return { offset: size - length, length };
  }

  const start = Number(startText);
  if (!Number.isSafeInteger(start) || start >= size) return 'invalid';
  const end = endText === '' ? size - 1 : Math.min(Number(endText), size - 1);
  if (!Number.isSafeInteger(end) || end < start) return 'invalid';
  return { offset: start, length: end - start + 1 };
}

function responseHeaders(photo: PhotoRow, etag: string): Record<string, string> {
  return {
    'content-type': photo.mime,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'",
    'cache-control': IMMUTABLE_CACHE,
    'accept-ranges': 'bytes',
    etag,
  };
}

function ifNoneMatchMatches(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return header
    .split(',')
    .map((candidate) => candidate.trim())
    .some((candidate) => candidate === etag || candidate === '*');
}

async function servePhoto(c: Context<AppEnv>): Promise<Response> {
  const db = requireDb(c.env);
  const photoId = c.req.param('photoId') ?? '';
  const photo = await findPhotoById(db, photoId);
  if (photo === null) throw ApiError.notFound('Photo not found');

  const submission = await findSubmissionById(db, photo.submission_id);
  if (submission === null || submission.status !== 'approved') {
    // Pending/rejected evidence must not be reachable from the public API.
    throw ApiError.notFound('Photo not found');
  }

  const etag = `"${photo.sha256}"`;
  const headers = responseHeaders(photo, etag);

  if (ifNoneMatchMatches(c.req.header('if-none-match'), etag)) {
    return c.body(null, 304, headers);
  }

  if (c.req.method === 'HEAD') {
    headers['content-length'] = String(photo.bytes);
    return c.body(null, 200, headers);
  }

  const rangeHeader = c.req.header('range');
  let range: ByteRange | undefined;
  if (rangeHeader !== undefined) {
    const parsed = parseByteRange(rangeHeader, photo.bytes);
    if (parsed === 'invalid') {
      return c.body(null, 416, {
        ...headers,
        'content-range': `bytes */${photo.bytes}`,
      });
    }
    if (parsed !== null) range = parsed;
  }

  const object = range
    ? await readPhotoBytes(c.env, photo, { range: { offset: range.offset, length: range.length } })
    : await readPhotoBytes(c.env, photo);
  if (object === null) throw ApiError.notFound('Photo not found');

  if (range !== undefined) {
    headers['content-length'] = String(range.length);
    headers['content-range'] = `bytes ${range.offset}-${range.offset + range.length - 1}/${photo.bytes}`;
    return c.body(object.body, 206, headers);
  }

  headers['content-length'] = String(photo.bytes);
  return c.body(object.body, 200, headers);
}

/** Register the public media route. */
export function registerMediaRoutes(app: Hono<AppEnv>): void {
  app.on(['GET', 'HEAD'], '/api/media/:photoId', servePhoto);
}
