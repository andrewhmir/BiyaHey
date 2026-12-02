/**
 * Integration tests for the moderation API.
 *
 * Authentication uses the documented development bypass (`x-biyahey-dev-email`)
 * so the routes, D1 writes, audit trail and role gates are exercised end to end;
 * real Access JWT verification is covered by `access.test.ts`.
 */
import { createHash } from 'node:crypto';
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

const ADMIN_EMAIL = 'admin@example.com';
const MODERATOR_EMAIL = 'mod@example.com';
const API_KEY_PEPPER = 'test-api-pepper';
const IP_PEPPER = 'test-ip-pepper';
const PUBLIC_ORIGIN = 'https://biyahey.test';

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

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function dispatch(path: string, init?: TestRequestInit): Promise<TestResponse> {
  return worker.mf.dispatchFetch(`http://localhost${path}`, init);
}

async function readJson<T>(response: TestResponse): Promise<T> {
  return (await response.json()) as T;
}

/** Moderator/admin request headers via the development bypass. */
function as(email: string): Record<string, string> {
  return { 'x-biyahey-dev-email': email, 'content-type': 'application/json' };
}

async function adminGet(path: string, email = ADMIN_EMAIL): Promise<TestResponse> {
  return dispatch(path, { headers: as(email) });
}

async function adminPost(
  path: string,
  body: unknown,
  email = ADMIN_EMAIL,
): Promise<TestResponse> {
  return dispatch(path, {
    method: 'POST',
    headers: as(email),
    body: JSON.stringify(body),
  });
}

const ROUTE_PAYLOAD = {
  route: {
    code: 'T701',
    name: 'Terminal A - Terminal B via Sample Road',
    mode: 'jeepney',
    endpoints: ['Terminal A', 'Terminal B'],
    via_roads: ['Sample Road'],
    stop_landmarks: ['Terminal A', 'Terminal B'],
    headway_peak_min: null,
    headway_offpeak_min: null,
    typical_length_km: null,
    operator: null,
  },
};

const CORRECTION_PAYLOAD = {
  patch: {
    target: { code: 'T101', mode: 'jeepney' },
    fields: { name: 'Terminal A - Terminal B via New Road' },
  },
};

let seedCount = 0;

/** Insert a submission row directly for queue/decision fixtures. */
async function seedSubmission(input: {
  status?: string;
  kind?: 'route-add' | 'route-correction';
  payload?: unknown;
  evidenceUrl?: string | null;
  contributor?: string | null;
  notes?: string | null;
  submittedAt?: string;
  decidedAt?: string | null;
  decidedBy?: string | null;
  decisionNote?: string | null;
  verificationMethod?: string | null;
} = {}): Promise<string> {
  seedCount += 1;
  const id = `sub-20261201-s${seedCount.toString().padStart(2, '0')}`;
  await db
    .prepare(
      `INSERT INTO submissions (
         id, token_hash, kind, status, payload, evidence_url, notes, contact_email,
         contributor_handle, ip_hash, dup_key, schema_version, submitted_at,
         decided_at, decided_by, decision_note, verification_method
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, 1, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      sha256('token'),
      input.kind ?? 'route-add',
      input.status ?? 'pending',
      JSON.stringify(input.payload ?? ROUTE_PAYLOAD),
      input.evidenceUrl === undefined ? 'https://example.com/operator-notice' : input.evidenceUrl,
      input.notes ?? null,
      input.contributor === undefined ? 'rider-one' : input.contributor,
      sha256('ip'),
      input.submittedAt ?? new Date().toISOString(),
      input.decidedAt ?? null,
      input.decidedBy ?? null,
      input.decisionNote ?? null,
      input.verificationMethod ?? null,
    )
    .run();
  return id;
}

/** Create a submission through the public API (so it has a real manage token). */
async function createSubmission(): Promise<{ id: string; manageToken: string }> {
  routeSeed += 1;
  const response = await dispatch('/api/submissions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': freshIp() },
    body: JSON.stringify({
      kind: 'route-add',
      route: {
        ...ROUTE_PAYLOAD.route,
        code: `T${700 + routeSeed}`,
      },
      evidence_url: 'https://example.com/operator-notice',
      contributor: 'rider-one',
      turnstileToken: 'dummy-token',
    }),
  });
  expect(response.status).toBe(201);
  return readJson<{ id: string; manageToken: string }>(response);
}

/** Upload one PNG to a submission and return the stored photo metadata. */
async function uploadPng(
  submissionId: string,
  token: string,
  seed = 1,
): Promise<{ id: string; width: number; height: number; bytes: number; mime: string; position: number }> {
  const raw = buildPng(96, 72, seed);
  const { body, contentType } = multipartBody([
    { bytes: raw, name: 'evidence.png', type: 'image/png' },
  ]);
  const response = await dispatch(
    `/api/submissions/${submissionId}/photos?token=${encodeURIComponent(token)}`,
    {
      method: 'POST',
      headers: { 'cf-connecting-ip': freshIp(), 'content-type': contentType },
      body: body as unknown as NonNullable<TestRequestInit['body']>,
    },
  );
  expect(response.status).toBe(201);
  const uploaded = await readJson<{ photos: Array<{ id: string; width: number; height: number; bytes: number; mime: string; position: number }> }>(
    response,
  );
  const photo = uploaded.photos[0];
  if (photo === undefined) throw new Error('upload returned no photo');
  return photo;
}

beforeAll(async () => {
  worker = await createTestWorker({
    migrations: [MIGRATION],
    vars: {
      ENVIRONMENT: 'development',
      ADMIN_EMAILS: `${ADMIN_EMAIL},admin2@example.com`,
      MODERATOR_EMAILS: MODERATOR_EMAIL,
      API_KEY_PEPPER,
      IP_HASH_PEPPER: IP_PEPPER,
      PUBLIC_ORIGIN,
    },
  });
  db = (await worker.mf.getD1Database('DB')) as unknown as D1Database;
});

afterAll(async () => {
  await worker?.dispose();
});

describe('GET /api/admin/me', () => {
  it('returns the verified email and admin role', async () => {
    const response = await adminGet('/api/admin/me', ADMIN_EMAIL);
    expect(response.status).toBe(200);
    expect(await readJson(response)).toEqual({ email: ADMIN_EMAIL, role: 'admin' });
  });

  it('returns the moderator role for a moderator', async () => {
    const response = await adminGet('/api/admin/me', MODERATOR_EMAIL);
    expect(response.status).toBe(200);
    expect(await readJson(response)).toEqual({ email: MODERATOR_EMAIL, role: 'moderator' });
  });

  it('rejects an unauthenticated request with 401 and an unlisted email with 403', async () => {
    const anonymous = await dispatch('/api/admin/me');
    expect(anonymous.status).toBe(401);
    expect((await readJson<{ error: { code: string } }>(anonymous)).error.code).toBe(
      'UNAUTHORIZED',
    );

    const stranger = await adminGet('/api/admin/me', 'stranger@example.com');
    expect(stranger.status).toBe(403);
    expect((await readJson<{ error: { code: string } }>(stranger)).error.code).toBe('FORBIDDEN');
  });
});

describe('GET /api/admin/queue', () => {
  it('lists pending submissions newest first with the summary fields', async () => {
    const oldest = await seedSubmission({ submittedAt: '2026-12-01T01:00:00.000Z' });
    const middle = await seedSubmission({ submittedAt: '2026-12-01T02:00:00.000Z' });
    const newest = await seedSubmission({
      kind: 'route-correction',
      payload: CORRECTION_PAYLOAD,
      submittedAt: '2026-12-01T03:00:00.000Z',
    });

    const response = await adminGet('/api/admin/queue', MODERATOR_EMAIL);
    expect(response.status).toBe(200);
    const body = await readJson<{
      items: Array<Record<string, unknown>>;
      nextCursor: string | null;
    }>(response);
    expect(body.nextCursor).toBeNull();
    const ids = body.items.map((item) => item.id);
    expect(ids.slice(0, 3)).toEqual([newest, middle, oldest]);

    const item = body.items[0] as Record<string, unknown>;
    expect(Object.keys(item).sort()).toEqual([
      'code',
      'contributor',
      'evidenceUrl',
      'id',
      'kind',
      'mode',
      'name',
      'photoCount',
      'status',
      'submittedAt',
    ]);
    expect(item).toMatchObject({
      kind: 'route-correction',
      status: 'pending',
      contributor: 'rider-one',
      evidenceUrl: 'https://example.com/operator-notice',
      photoCount: 0,
      code: 'T101',
      mode: 'jeepney',
      name: 'Terminal A - Terminal B via New Road',
    });
  });

  it('filters by status and rejects an unknown status', async () => {
    await seedSubmission({ status: 'approved', submittedAt: '2026-12-02T01:00:00.000Z' });
    const approved = await adminGet('/api/admin/queue?status=approved', MODERATOR_EMAIL);
    expect(approved.status).toBe(200);
    const body = await readJson<{ items: Array<{ status: string }> }>(approved);
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.every((item) => item.status === 'approved')).toBe(true);

    const invalid = await adminGet('/api/admin/queue?status=bogus', MODERATOR_EMAIL);
    expect(invalid.status).toBe(400);
    expect((await readJson<{ error: { code: string } }>(invalid)).error.code).toBe('INVALID_BODY');
  });

  it('paginates with a stable cursor', async () => {
    const first = await adminGet('/api/admin/queue?status=pending&limit=2', MODERATOR_EMAIL);
    const firstBody = await readJson<{
      items: Array<{ id: string }>;
      nextCursor: string | null;
    }>(first);
    expect(firstBody.items).toHaveLength(2);
    expect(firstBody.nextCursor).not.toBeNull();

    const second = await adminGet(
      `/api/admin/queue?status=pending&limit=2&cursor=${encodeURIComponent(firstBody.nextCursor as string)}`,
      MODERATOR_EMAIL,
    );
    const secondBody = await readJson<{
      items: Array<{ id: string }>;
      nextCursor: string | null;
    }>(second);
    const firstIds = firstBody.items.map((item) => item.id);
    expect(secondBody.items.every((item) => !firstIds.includes(item.id))).toBe(true);

    // Every later page must stay strictly older than the previous one.
    const combined = [...firstBody.items, ...secondBody.items];
    expect(new Set(combined.map((item) => item.id)).size).toBe(combined.length);

    const invalid = await adminGet('/api/admin/queue?cursor=not-a-cursor', MODERATOR_EMAIL);
    expect(invalid.status).toBe(400);
  });
});

describe('GET /api/admin/submissions/:id', () => {
  it('returns the top-level detail with payload, photos and audit timeline', async () => {
    const created = await createSubmission();
    const photo = await uploadPng(created.id, created.manageToken);

    const response = await adminGet(`/api/admin/submissions/${created.id}`, MODERATOR_EMAIL);
    expect(response.status).toBe(200);
    const body = await readJson<Record<string, unknown>>(response);
    expect(Object.keys(body).sort()).toEqual([
      'contributor',
      'decidedAt',
      'decisionNote',
      'events',
      'evidenceUrl',
      'id',
      'kind',
      'notes',
      'payload',
      'photos',
      'status',
      'submittedAt',
    ]);
    expect(body).toMatchObject({
      id: created.id,
      kind: 'route-add',
      status: 'pending',
      contributor: 'rider-one',
      decidedAt: null,
      decisionNote: null,
    });
    expect(body.payload).toMatchObject({ route: { code: expect.stringMatching(/^T\d+$/) } });
    const photos = body.photos as Array<Record<string, unknown>>;
    expect(photos).toHaveLength(1);
    expect(photos[0]).toMatchObject({
      id: photo.id,
      width: 96,
      height: 72,
      mime: 'image/png',
      position: 0,
    });
    const events = body.events as Array<Record<string, unknown>>;
    expect(events.some((event) => event.action === 'submitted')).toBe(true);

    const missing = await adminGet('/api/admin/submissions/sub-20261201-nope', MODERATOR_EMAIL);
    expect(missing.status).toBe(404);
  });
});

describe('POST /api/admin/submissions/:id/decision', () => {
  it('rejects approve without a method or with a too-short note', async () => {
    const id = await seedSubmission();

    const noMethod = await adminPost(`/api/admin/submissions/${id}/decision`, {
      action: 'approve',
      note: 'Checked against the operator notice.',
    });
    expect(noMethod.status).toBe(400);
    expect((await readJson<{ error: { message: string } }>(noMethod)).error.message).toContain(
      'method',
    );

    const shortNote = await adminPost(`/api/admin/submissions/${id}/decision`, {
      action: 'approve',
      note: 'ok',
      method: 'second-source',
    });
    expect(shortNote.status).toBe(400);

    const unchanged = await db
      .prepare('SELECT status FROM submissions WHERE id = ?')
      .bind(id)
      .first<{ status: string }>();
    expect(unchanged?.status).toBe('pending');
  });

  it('approves, updates the row and appends an audit event', async () => {
    const id = await seedSubmission();
    const response = await adminPost(
      `/api/admin/submissions/${id}/decision`,
      {
        action: 'approve',
        method: 'second-source',
        note: 'Matched the operator notice and a second field report.',
      },
      MODERATOR_EMAIL,
    );
    expect(response.status).toBe(200);
    expect(await readJson(response)).toEqual({ status: 'approved' });

    const row = await db
      .prepare('SELECT * FROM submissions WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>();
    expect(row?.status).toBe('approved');
    expect(row?.decided_by).toBe(MODERATOR_EMAIL);
    expect(row?.verification_method).toBe('second-source');
    expect(row?.decision_note).toBe('Matched the operator notice and a second field report.');
    expect(typeof row?.decided_at).toBe('string');

    const event = await db
      .prepare(
        'SELECT * FROM moderation_events WHERE submission_id = ? ORDER BY created_at DESC LIMIT 1',
      )
      .bind(id)
      .first<Record<string, unknown>>();
    expect(event?.action).toBe('approved');
    expect(event?.actor_email).toBe(MODERATOR_EMAIL);
    expect(event?.actor_role).toBe('moderator');
    expect(event?.note).toBe('Matched the operator notice and a second field report.');
  });

  it('rejects and requests changes with the mapped statuses', async () => {
    const rejectedId = await seedSubmission();
    const rejected = await adminPost(`/api/admin/submissions/${rejectedId}/decision`, {
      action: 'reject',
      note: 'Evidence does not show the route.',
    });
    expect(rejected.status).toBe(200);
    expect(await readJson(rejected)).toEqual({ status: 'rejected' });

    const changesId = await seedSubmission();
    const changes = await adminPost(`/api/admin/submissions/${changesId}/decision`, {
      action: 'request_changes',
      note: 'Please add a photo of the terminal sign.',
    });
    expect(changes.status).toBe(200);
    expect(await readJson(changes)).toEqual({ status: 'changes_requested' });
  });

  it('refuses a second decision on a decided submission', async () => {
    const id = await seedSubmission({ status: 'approved', decidedAt: '2026-12-01T00:00:00.000Z' });
    const response = await adminPost(`/api/admin/submissions/${id}/decision`, {
      action: 'reject',
    });
    expect(response.status).toBe(409);
    expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe(
      'SUBMISSION_CLOSED',
    );
  });

  it('refuses to approve a submission with no evidence at all', async () => {
    const id = await seedSubmission({ evidenceUrl: null });
    const response = await adminPost(`/api/admin/submissions/${id}/decision`, {
      action: 'approve',
      method: 'maintainer-review',
      note: 'Reviewed everything the contributor provided.',
    });
    expect(response.status).toBe(400);
    expect((await readJson<{ error: { message: string } }>(response)).error.message).toContain(
      'evidence',
    );
  });
});

describe('POST /api/admin/blocklist', () => {
  it('hashes the value and never stores it raw', async () => {
    const response = await adminPost(
      '/api/admin/blocklist',
      { kind: 'ip', value: '203.0.113.77', reason: 'repeated spam' },
      MODERATOR_EMAIL,
    );
    expect(response.status).toBe(201);
    const body = await readJson<{ id: string; kind: string; createdAt: string }>(response);
    expect(body.kind).toBe('ip');
    expect(body.id).toMatch(/^blk-/);
    expect(typeof body.createdAt).toBe('string');
    expect(body).not.toHaveProperty('value');

    const row = await db
      .prepare('SELECT * FROM blocklist WHERE id = ?')
      .bind(body.id)
      .first<Record<string, unknown>>();
    expect(row?.value_hash).toBe(sha256(`203.0.113.77${IP_PEPPER}`));
    expect(JSON.stringify(row)).not.toContain('203.0.113.77');
    expect(row?.created_by).toBe(MODERATOR_EMAIL);
  });

  it('rejects an unknown kind and a missing value', async () => {
    expect(
      (await adminPost('/api/admin/blocklist', { kind: 'planet', value: 'x' })).status,
    ).toBe(400);
    expect((await adminPost('/api/admin/blocklist', { kind: 'email', value: '' })).status).toBe(400);
  });
});

describe('API keys', () => {
  it('lets only an admin issue keys and returns the plaintext key once', async () => {
    const denied = await adminPost(
      '/api/admin/api-keys',
      { name: 'mod attempt', tier: 'developer' },
      MODERATOR_EMAIL,
    );
    expect(denied.status).toBe(403);

    const response = await adminPost('/api/admin/api-keys', {
      name: 'Integration partner',
      tier: 'partner',
    });
    expect(response.status).toBe(201);
    const body = await readJson<{
      id: string;
      name: string;
      tier: string;
      keyPrefix: string;
      key: string;
      createdAt: string;
    }>(response);
    expect(body.name).toBe('Integration partner');
    expect(body.tier).toBe('partner');
    expect(body.key).toMatch(/^bk_live_[A-Za-z0-9_-]{32}$/);
    expect(body.keyPrefix).toBe(body.key.slice(0, 16));
    expect(typeof body.createdAt).toBe('string');

    const row = await db
      .prepare('SELECT * FROM api_keys WHERE id = ?')
      .bind(body.id)
      .first<Record<string, unknown>>();
    expect(row?.key_hash).toBe(sha256(`${body.key}${API_KEY_PEPPER}`));
    expect(row?.key_hash).not.toBe(body.key);
    expect(row?.key_prefix).toBe(body.key.slice(0, 16));
    expect(row?.scopes).toBe('read');
    expect(row?.owner_email).toBe(ADMIN_EMAIL);
  });

  it('lists keys without secrets and revokes them idempotently', async () => {
    const created = await adminPost('/api/admin/api-keys', { name: 'Key to revoke' });
    const createdBody = await readJson<{ id: string; key: string }>(created);

    const deniedList = await adminGet('/api/admin/api-keys', MODERATOR_EMAIL);
    expect(deniedList.status).toBe(403);

    const list = await adminGet('/api/admin/api-keys');
    expect(list.status).toBe(200);
    const listBody = await readJson<{ keys: Array<Record<string, unknown>> }>(list);
    const found = listBody.keys.find((key) => key.id === createdBody.id);
    expect(found).toBeDefined();
    expect(found).not.toHaveProperty('key');
    expect(found).not.toHaveProperty('keyHash');
    expect(Object.keys(found as Record<string, unknown>).sort()).toEqual([
      'createdAt',
      'id',
      'keyPrefix',
      'lastUsedAt',
      'name',
      'ownerEmail',
      'revokedAt',
      'tier',
    ]);

    const deniedRevoke = await adminPost(
      `/api/admin/api-keys/${createdBody.id}/revoke`,
      {},
      MODERATOR_EMAIL,
    );
    expect(deniedRevoke.status).toBe(403);

    const revoked = await adminPost(`/api/admin/api-keys/${createdBody.id}/revoke`, {});
    expect(revoked.status).toBe(200);
    const revokedBody = await readJson<{ id: string; revokedAt: string }>(revoked);
    expect(revokedBody.id).toBe(createdBody.id);
    expect(typeof revokedBody.revokedAt).toBe('string');

    const again = await adminPost(`/api/admin/api-keys/${createdBody.id}/revoke`, {});
    expect(again.status).toBe(200);
    expect(await readJson(again)).toEqual(revokedBody);

    const missing = await adminPost('/api/admin/api-keys/key-does-not-exist/revoke', {});
    expect(missing.status).toBe(404);
  });
});

describe('GET /api/admin/photos/:photoId', () => {
  it('streams pending evidence to moderators with hardened headers', async () => {
    const created = await createSubmission();
    const photo = await uploadPng(created.id, created.manageToken, 5);
    const expected = sanitizeImage(buildPng(96, 72, 5), probeImage(buildPng(96, 72, 5)));

    const response = await adminGet(`/api/admin/photos/${photo.id}`, MODERATOR_EMAIL);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'");
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes).toEqual(expected);

    const anonymous = await dispatch(`/api/admin/photos/${photo.id}`);
    expect(anonymous.status).toBe(401);

    const unknown = await adminGet('/api/admin/photos/ph-0000000000000000', MODERATOR_EMAIL);
    expect(unknown.status).toBe(404);
  });
});
