/**
 * Integration tests for public media delivery (`GET|HEAD /api/media/:photoId`).
 *
 * A photo is only reachable once its submission is approved; the response must
 * carry the fixed content type and security headers, an immutable cache policy
 * keyed on the sanitized bytes' hash, conditional-request support, HEAD and
 * single-range behaviour.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import { buildPng, multipartBody } from './helpers/imageFixtures.js';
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
let ipSeed = 0;
let routeSeed = 0;

function freshIp(): string {
  ipSeed += 1;
  return `198.51.100.${ipSeed}`;
}

async function dispatch(path: string, init?: TestRequestInit): Promise<TestResponse> {
  return worker.mf.dispatchFetch(`http://localhost${path}`, init);
}

async function readJson<T>(response: TestResponse): Promise<T> {
  return (await response.json()) as T;
}

function assertStatus(response: TestResponse, expected: number): void {
  if (response.status !== expected) {
    throw new Error(`expected HTTP ${expected}, got ${response.status}`);
  }
}

async function createSubmission(): Promise<{ id: string; manageToken: string }> {
  routeSeed += 1;
  const response = await dispatch('/api/submissions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': freshIp() },
    body: JSON.stringify({
      kind: 'route-add',
      route: {
        code: `T${600 + routeSeed}`,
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
    }),
  });
  assertStatus(response, 201);
  return readJson<{ id: string; manageToken: string }>(response);
}

interface StoredPhotoBody {
  id: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
  position: number;
}

async function uploadPng(
  submissionId: string,
  token: string,
  bytes: Uint8Array,
): Promise<StoredPhotoBody> {
  const { body, contentType } = multipartBody([{ bytes, name: 'evidence.png', type: 'image/png' }]);
  const response = await dispatch(
    `/api/submissions/${submissionId}/photos?token=${encodeURIComponent(token)}`,
    {
      method: 'POST',
      headers: { 'cf-connecting-ip': freshIp(), 'content-type': contentType },
      body: body as unknown as NonNullable<TestRequestInit['body']>,
    },
  );
  assertStatus(response, 201);
  const uploaded = await readJson<{ photos: StoredPhotoBody[] }>(response);
  const photo = uploaded.photos[0];
  if (photo === undefined) throw new Error('upload returned no photo');
  return photo;
}

async function setStatus(submissionId: string, status: string): Promise<void> {
  await db.prepare('UPDATE submissions SET status = ? WHERE id = ?').bind(status, submissionId).run();
}

/** Upload one fixture to a fresh submission; the photo is pending by default. */
async function pendingPhoto(seed = 1): Promise<{
  submissionId: string;
  photo: StoredPhotoBody;
  expectedBytes: Uint8Array;
}> {
  const submission = await createSubmission();
  const raw = buildPng(96, 72, seed);
  const upload = await uploadPng(submission.id, submission.manageToken, raw);
  return {
    submissionId: submission.id,
    photo: upload,
    expectedBytes: sanitizeImage(raw, probeImage(raw)),
  };
}

beforeAll(async () => {
  worker = await createTestWorker({
    migrations: [MIGRATION],
    vars: { IP_HASH_PEPPER: IP_PEPPER },
  });
  db = (await worker.mf.getD1Database('DB')) as unknown as D1Database;
});

afterAll(async () => {
  await worker?.dispose();
});

describe('GET /api/media/:photoId', () => {
  it('404s a photo whose submission is still pending', async () => {
    const { photo } = await pendingPhoto();
    const response = await dispatch(`/api/media/${photo.id}`);
    expect(response.status).toBe(404);
    expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe('NOT_FOUND');

    const head = await dispatch(`/api/media/${photo.id}`, { method: 'HEAD' });
    expect(head.status).toBe(404);
  });

  it('serves approved media with the fixed type, security and cache headers', async () => {
    const { submissionId, photo, expectedBytes } = await pendingPhoto();
    await setStatus(submissionId, 'approved');

    const response = await dispatch(`/api/media/${photo.id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'");
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(response.headers.get('content-length')).toBe(String(expectedBytes.length));
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{64}"$/);

    const body = new Uint8Array(await response.arrayBuffer());
    expect(body).toEqual(expectedBytes);
  });

  it('answers 304 for a matching If-None-Match', async () => {
    const { submissionId, photo } = await pendingPhoto();
    await setStatus(submissionId, 'approved');

    const first = await dispatch(`/api/media/${photo.id}`);
    const etag = first.headers.get('etag');
    expect(etag).not.toBeNull();

    const cached = await dispatch(`/api/media/${photo.id}`, {
      headers: { 'if-none-match': etag as string },
    });
    expect(cached.status).toBe(304);
    expect(cached.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await cached.arrayBuffer()).byteLength).toBe(0);
  });

  it('answers HEAD with headers but no body', async () => {
    const { submissionId, photo, expectedBytes } = await pendingPhoto();
    await setStatus(submissionId, 'approved');

    const response = await dispatch(`/api/media/${photo.id}`, { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('content-length')).toBe(String(expectedBytes.length));
    expect((await response.arrayBuffer()).byteLength).toBe(0);
  });

  it('serves a single byte range with 206 and Content-Range', async () => {
    const { submissionId, photo, expectedBytes } = await pendingPhoto();
    await setStatus(submissionId, 'approved');
    const size = expectedBytes.length;

    const firstTen = await dispatch(`/api/media/${photo.id}`, {
      headers: { range: 'bytes=0-9' },
    });
    expect(firstTen.status).toBe(206);
    expect(firstTen.headers.get('content-range')).toBe(`bytes 0-9/${size}`);
    expect(firstTen.headers.get('content-length')).toBe('10');
    const firstTenBytes = new Uint8Array(await firstTen.arrayBuffer());
    expect(firstTenBytes).toEqual(expectedBytes.subarray(0, 10));

    const suffix = await dispatch(`/api/media/${photo.id}`, {
      headers: { range: 'bytes=-5' },
    });
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('content-range')).toBe(`bytes ${size - 5}-${size - 1}/${size}`);
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(expectedBytes.subarray(size - 5));

    const openEnded = await dispatch(`/api/media/${photo.id}`, {
      headers: { range: `bytes=${size - 3}-` },
    });
    expect(openEnded.status).toBe(206);
    expect(openEnded.headers.get('content-range')).toBe(`bytes ${size - 3}-${size - 1}/${size}`);
    expect((await openEnded.arrayBuffer()).byteLength).toBe(3);
  });

  it('answers 416 for an unsatisfiable range', async () => {
    const { submissionId, photo, expectedBytes } = await pendingPhoto();
    await setStatus(submissionId, 'approved');

    const response = await dispatch(`/api/media/${photo.id}`, {
      headers: { range: `bytes=${expectedBytes.length}-` },
    });
    expect(response.status).toBe(416);
    expect(response.headers.get('content-range')).toBe(`bytes */${expectedBytes.length}`);
  });

  it('hides media for rejected submissions and unknown photo ids', async () => {
    const { submissionId, photo } = await pendingPhoto();
    await setStatus(submissionId, 'rejected');
    expect((await dispatch(`/api/media/${photo.id}`)).status).toBe(404);

    expect((await dispatch('/api/media/ph-0000000000000000')).status).toBe(404);
  });
});
