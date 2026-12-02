/**
 * Integration tests for evidence photo upload (`POST /api/submissions/:id/photos`).
 *
 * Miniflare gives a real D1 database and a real R2 bucket, so these tests check
 * the whole path: token auth, multipart parsing, probe/sanitize, the R2 object
 * key, the D1 index row and the per-IP / per-submission quotas.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import {
  buildPng,
  headerOnlyPng,
  jpegImage,
  multipartBody,
  notAnImage,
  pngImage,
} from './helpers/imageFixtures.js';
import { probeImage } from '../src/media/probe.js';
import { sanitizeImage } from '../src/media/sanitize.js';
import { createTestWorker } from './helpers/worker.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(resolve(HERE, '../migrations/0001_init.sql'), 'utf8');
const IP_PEPPER = 'test-ip-pepper';

type TestWorker = Awaited<ReturnType<typeof createTestWorker>>;
type TestResponse = Awaited<ReturnType<Miniflare['dispatchFetch']>>;
type TestRequestInit = NonNullable<Parameters<Miniflare['dispatchFetch']>[1]>;

let worker!: TestWorker;
let db!: D1Database;
let media!: R2Bucket;
let ipSeed = 0;
let routeSeed = 0;

function freshIp(): string {
  ipSeed += 1;
  return `198.51.100.${ipSeed}`;
}

/** An ArrayBuffer view Node's `File` constructor accepts without type friction. */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}

/** The sanitized bytes the Worker is expected to store for a fixture. */
function sanitizedBytes(raw: Uint8Array): Uint8Array {
  return sanitizeImage(raw, probeImage(raw));
}

async function dispatch(path: string, init: TestRequestInit): Promise<TestResponse> {
  return worker.mf.dispatchFetch(`http://localhost${path}`, init);
}

async function readJson<T>(response: TestResponse): Promise<T> {
  return (await response.json()) as T;
}

function headers(ip: string): Record<string, string> {
  return { 'content-type': 'application/json', 'cf-connecting-ip': ip };
}

/** A valid route-add body with a fresh route code. */
function submissionBody(): Record<string, unknown> {
  routeSeed += 1;
  return {
    kind: 'route-add',
    route: {
      code: `T${500 + routeSeed}`,
      name: `Terminal A - Terminal B via Sample Road ${routeSeed}`,
      mode: 'jeepney',
      endpoints: ['Terminal A', 'Terminal B'],
      via_roads: ['Sample Road'],
      stop_landmarks: ['Terminal A', 'Terminal B'],
      headway_peak_min: null,
      headway_offpeak_min: null,
      typical_length_km: null,
      operator: null,
    },
    evidence_url: 'https://example.com/operator-notice',
    contributor: 'rider-one',
    turnstileToken: 'dummy-token',
  };
}

interface CreatedSubmission {
  id: string;
  manageToken: string;
  statusPath: string;
}

async function createSubmission(ip = freshIp()): Promise<CreatedSubmission> {
  const response = await dispatch('/api/submissions', {
    method: 'POST',
    headers: headers(ip),
    body: JSON.stringify(submissionBody()),
  });
  expect(response.status).toBe(201);
  return readJson<CreatedSubmission>(response);
}

interface UploadFile {
  bytes: Uint8Array;
  name?: string;
  type?: string;
}

async function uploadPhotos(
  submissionId: string,
  token: string | undefined,
  files: readonly UploadFile[],
  ip: string,
  mode: 'query' | 'bearer' | 'none' = 'query',
): Promise<TestResponse> {
  const { body, contentType } = multipartBody(
    files.map((file, index) => ({
      bytes: file.bytes,
      name: file.name ?? `photo-${index}.png`,
      type: file.type ?? 'image/png',
    })),
  );
  const suffix = mode === 'query' && token !== undefined ? `?token=${encodeURIComponent(token)}` : '';
  const requestHeaders: Record<string, string> = {
    'cf-connecting-ip': ip,
    'content-type': contentType,
  };
  if (mode === 'bearer' && token !== undefined) {
    requestHeaders.authorization = `Bearer ${token}`;
  }
  return dispatch(`/api/submissions/${submissionId}/photos${suffix}`, {
    method: 'POST',
    headers: requestHeaders,
    body: body as unknown as NonNullable<TestRequestInit['body']>,
  });
}

interface StoredPhotoBody {
  id: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
  position: number;
}

interface UploadResponseBody {
  photos: StoredPhotoBody[];
}

interface PhotoRow {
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

async function photoRows(submissionId: string): Promise<PhotoRow[]> {
  const result = await db
    .prepare('SELECT * FROM submission_photos WHERE submission_id = ? ORDER BY position ASC')
    .bind(submissionId)
    .all<PhotoRow>();
  return result.results;
}

async function setStatus(submissionId: string, status: string): Promise<void> {
  await db.prepare('UPDATE submissions SET status = ? WHERE id = ?').bind(status, submissionId).run();
}

beforeAll(async () => {
  worker = await createTestWorker({
    migrations: [MIGRATION],
    vars: { IP_HASH_PEPPER: IP_PEPPER },
  });
  db = (await worker.mf.getD1Database('DB')) as unknown as D1Database;
  media = (await worker.mf.getR2Bucket('MEDIA')) as unknown as R2Bucket;
});

afterAll(async () => {
  await worker?.dispose();
});

describe('POST /api/submissions/:id/photos', () => {
  it('stores sanitized bytes in R2 and indexes them in D1', async () => {
    const submission = await createSubmission();
    const raw = pngImage();
    const expected = sanitizedBytes(raw);

    const response = await uploadPhotos(submission.id, submission.manageToken, [
      { bytes: raw, name: 'evidence.png', type: 'image/png' },
    ], freshIp());

    expect(response.status).toBe(201);
    const body = await readJson<UploadResponseBody>(response);
    expect(body.photos).toHaveLength(1);
    const photo = body.photos[0] as StoredPhotoBody;
    expect(photo).toMatchObject({
      width: 96,
      height: 72,
      bytes: expected.length,
      mime: 'image/png',
      position: 0,
    });
    expect(photo.id).toMatch(/^ph-[0-9a-f]{16}$/);

    const rows = await photoRows(submission.id);
    expect(rows).toHaveLength(1);
    const row = rows[0] as PhotoRow;
    expect(row.r2_key).toBe(`media/${submission.id}/${photo.id}.png`);
    expect(row.mime).toBe('image/png');
    expect(row.bytes).toBe(expected.length);
    expect(row.width).toBe(96);
    expect(row.height).toBe(72);
    expect(row.position).toBe(0);

    const stored = await media.get(row.r2_key);
    expect(stored).not.toBeNull();
    const storedBytes = new Uint8Array(await (stored as R2ObjectBody).arrayBuffer());
    expect(storedBytes).toEqual(expected);
    // The stored object is tracked by the sha256 of its sanitized bytes.
    const hex = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', toArrayBuffer(expected))))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    expect(row.sha256).toBe(hex);
  });

  it('accepts up to five photos in one request with ascending positions', async () => {
    const submission = await createSubmission();
    const files = [1, 2, 3, 4, 5].map((seed) => ({
      bytes: buildPng(96, 72, seed * 13),
      name: `photo-${seed}.png`,
      type: 'image/png',
    }));

    const response = await uploadPhotos(submission.id, submission.manageToken, files, freshIp());
    expect(response.status).toBe(201);
    const body = await readJson<UploadResponseBody>(response);
    expect(body.photos.map((photo) => photo.position)).toEqual([0, 1, 2, 3, 4]);
    expect((await photoRows(submission.id)).map((row) => row.position)).toEqual([0, 1, 2, 3, 4]);
  });

  it('rejects more than five files in one request', async () => {
    const submission = await createSubmission();
    const files = [1, 2, 3, 4, 5, 6].map((seed) => ({ bytes: buildPng(96, 72, seed) }));
    const response = await uploadPhotos(submission.id, submission.manageToken, files, freshIp());
    expect(response.status).toBe(400);
    expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe('UPLOAD_INVALID');
    expect(await photoRows(submission.id)).toHaveLength(0);
  });

  it('rejects a sixth photo on a submission that already has five', async () => {
    const submission = await createSubmission();
    const first = [1, 2, 3, 4, 5].map((seed) => ({ bytes: buildPng(96, 72, seed) }));
    const ip = freshIp();
    expect((await uploadPhotos(submission.id, submission.manageToken, first, ip)).status).toBe(201);

    const response = await uploadPhotos(
      submission.id,
      submission.manageToken,
      [{ bytes: buildPng(96, 72, 99) }],
      ip,
    );
    expect(response.status).toBe(400);
    expect((await readJson<{ error: { message: string } }>(response)).error.message).toContain('at most 5');
  });

  it('rejects a missing or wrong manage token and accepts the bearer form', async () => {
    const submission = await createSubmission();
    const ip = freshIp();

    const missing = await uploadPhotos(submission.id, undefined, [{ bytes: pngImage() }], ip, 'none');
    expect(missing.status).toBe(401);
    expect((await readJson<{ error: { code: string } }>(missing)).error.code).toBe('TOKEN_INVALID');

    const wrong = await uploadPhotos(submission.id, 'not-the-token', [{ bytes: pngImage() }], ip);
    expect(wrong.status).toBe(401);

    const bearer = await uploadPhotos(submission.id, submission.manageToken, [{ bytes: pngImage() }], ip, 'bearer');
    expect(bearer.status).toBe(201);
  });

  it('rejects a non-multipart request and a multipart request without files', async () => {
    const submission = await createSubmission();
    const ip = freshIp();

    const json = await dispatch(`/api/submissions/${submission.id}/photos?token=${submission.manageToken}`, {
      method: 'POST',
      headers: { ...headers(ip), 'content-type': 'application/json' },
      body: JSON.stringify({ photos: [] }),
    });
    expect(json.status).toBe(400);
    expect((await readJson<{ error: { code: string } }>(json)).error.code).toBe('UPLOAD_INVALID');

    const emptyBody = multipartBody([]);
    const empty = await dispatch(`/api/submissions/${submission.id}/photos?token=${submission.manageToken}`, {
      method: 'POST',
      headers: { 'cf-connecting-ip': ip, 'content-type': emptyBody.contentType },
      body: emptyBody.body as unknown as NonNullable<TestRequestInit['body']>,
    });
    expect(empty.status).toBe(400);
  });

  it('rejects a non-image with 415 UNSUPPORTED_MEDIA', async () => {
    const submission = await createSubmission();
    const response = await uploadPhotos(
      submission.id,
      submission.manageToken,
      [{ bytes: notAnImage(), name: 'evidence.png', type: 'image/png' }],
      freshIp(),
    );
    expect(response.status).toBe(415);
    expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe(
      'UNSUPPORTED_MEDIA',
    );
    expect(await photoRows(submission.id)).toHaveLength(0);
  });

  it('rejects an extension/type spoof: JPEG bytes declared as PNG', async () => {
    const submission = await createSubmission();
    const response = await uploadPhotos(
      submission.id,
      submission.manageToken,
      [{ bytes: jpegImage(), name: 'evidence.png', type: 'image/png' }],
      freshIp(),
    );
    expect(response.status).toBe(400);
    expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe('UPLOAD_INVALID');
  });

  it('rejects photos below 64 px and above 40 MP', async () => {
    const submission = await createSubmission();
    const small = await uploadPhotos(
      submission.id,
      submission.manageToken,
      [{ bytes: headerOnlyPng(32, 200), name: 'small.png', type: 'image/png' }],
      freshIp(),
    );
    expect(small.status).toBe(400);

    const huge = await uploadPhotos(
      submission.id,
      submission.manageToken,
      [{ bytes: headerOnlyPng(8000, 5001), name: 'huge.png', type: 'image/png' }],
      freshIp(),
    );
    expect(huge.status).toBe(400);
    expect((await readJson<{ error: { message: string } }>(huge)).error.message).toContain(
      'megapixel',
    );
  });

  it('rejects a file larger than 8 MiB before parsing it', async () => {
    const submission = await createSubmission();
    const oversized = new Uint8Array(8 * 1024 * 1024 + 1);
    oversized.set([0x89, 0x50, 0x4e, 0x47]);
    const response = await uploadPhotos(
      submission.id,
      submission.manageToken,
      [{ bytes: oversized, name: 'huge.png', type: 'image/png' }],
      freshIp(),
    );
    expect(response.status).toBe(400);
    expect((await readJson<{ error: { message: string } }>(response)).error.message).toContain('8 MiB');
  });

  it('rejects duplicate photos within a batch and against existing photos', async () => {
    const submission = await createSubmission();
    const ip = freshIp();

    const sameBatch = await uploadPhotos(
      submission.id,
      submission.manageToken,
      [
        { bytes: pngImage(), name: 'one.png' },
        { bytes: pngImage(), name: 'two.png' },
      ],
      ip,
    );
    expect(sameBatch.status).toBe(400);
    expect(await photoRows(submission.id)).toHaveLength(0);

    expect(
      (await uploadPhotos(submission.id, submission.manageToken, [{ bytes: pngImage() }], ip)).status,
    ).toBe(201);
    const again = await uploadPhotos(
      submission.id,
      submission.manageToken,
      [{ bytes: pngImage(), name: 'same-again.png' }],
      ip,
    );
    expect(again.status).toBe(400);
    expect((await readJson<{ error: { message: string } }>(again)).error.message).toContain(
      'already attached',
    );
    expect(await photoRows(submission.id)).toHaveLength(1);
  });

  it('records the same bytes on a different submission (cross-submission duplicate)', async () => {
    const first = await createSubmission();
    const second = await createSubmission();
    const bytes = buildPng(96, 72, 7);

    expect((await uploadPhotos(first.id, first.manageToken, [{ bytes }], freshIp())).status).toBe(201);
    expect((await uploadPhotos(second.id, second.manageToken, [{ bytes }], freshIp())).status).toBe(201);

    const rows = await photoRows(second.id);
    expect(rows).toHaveLength(1);
    // The sha256 index makes the cross-submission match visible to moderation.
    const matches = await db
      .prepare('SELECT COUNT(*) AS count FROM submission_photos WHERE sha256 = ?')
      .bind((rows[0] as PhotoRow).sha256)
      .first<{ count: number }>();
    expect(matches?.count).toBe(2);
  });

  it('rejects uploads once a submission is closed but allows changes_requested', async () => {
    const approved = await createSubmission();
    await setStatus(approved.id, 'approved');
    const closed = await uploadPhotos(approved.id, approved.manageToken, [{ bytes: pngImage() }], freshIp());
    expect(closed.status).toBe(409);
    expect((await readJson<{ error: { code: string } }>(closed)).error.code).toBe('SUBMISSION_CLOSED');

    const changes = await createSubmission();
    await setStatus(changes.id, 'changes_requested');
    const allowed = await uploadPhotos(changes.id, changes.manageToken, [{ bytes: pngImage() }], freshIp());
    expect(allowed.status).toBe(201);
  });

  it('enforces the 30-per-day per-IP upload quota', async () => {
    const uploadIp = freshIp();
    // Six submissions with five distinct photos each: exactly 30 upload units.
    for (let round = 0; round < 6; round += 1) {
      const submission = await createSubmission();
      const files = [1, 2, 3, 4, 5].map((index) => ({
        bytes: buildPng(96, 72, round * 100 + index + 1),
      }));
      const response = await uploadPhotos(submission.id, submission.manageToken, files, uploadIp);
      expect(response.status).toBe(201);
    }

    const overLimit = await createSubmission();
    const response = await uploadPhotos(
      overLimit.id,
      overLimit.manageToken,
      [{ bytes: buildPng(96, 72, 999) }],
      uploadIp,
    );
    expect(response.status).toBe(429);
    const body = await readJson<{ error: { code: string; retryAfterSeconds?: number } }>(response);
    expect(body.error.code).toBe('RATE_LIMITED');
    expect(body.error.retryAfterSeconds).toBeGreaterThan(0);
    expect(response.headers.get('retry-after')).toBe(String(body.error.retryAfterSeconds));
  });
});
