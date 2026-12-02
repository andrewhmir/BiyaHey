/**
 * Integration tests for the anonymous submission routes.
 *
 * These run against a real Miniflare instance with a real D1 binding and the
 * committed migration applied, so the assertions cover the SQL and the Worker
 * runtime, not mocks. Each test uses a fresh `CF-Connecting-IP` so the D1
 * fixed-window counters of one test never leak into another; the duplicate and
 * quota tests deliberately reuse an address.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Miniflare } from 'miniflare';
import { ApiError } from '../src/errors.js';
import type { SubmissionRow } from '../src/db/submissions.js';
import { sha256Hex } from '../src/db/hash.js';
import { fixedWindow } from '../src/db/rate-limit.js';
import {
  SITEVERIFY_URL,
  TURNSTILE_TEST_SECRETS,
  verifyTurnstile,
} from '../src/middleware/turnstile.js';
import { createTestWorker } from './helpers/worker.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(resolve(HERE, '../migrations/0001_init.sql'), 'utf8');
const IP_PEPPER = 'test-ip-pepper';
const TEST_VARS = { IP_HASH_PEPPER: IP_PEPPER };

type TestWorker = Awaited<ReturnType<typeof createTestWorker>>;
type TestResponse = Awaited<ReturnType<Miniflare['dispatchFetch']>>;
type TestRequestInit = NonNullable<Parameters<Miniflare['dispatchFetch']>[1]>;

let worker!: TestWorker;
let db!: D1Database;
let ipSeed = 0;

/** A fresh client address per test (TEST-NET-2, never routed). */
function freshIp(): string {
  ipSeed += 1;
  return `198.51.100.${ipSeed}`;
}

/** The peppered hash the Worker is expected to store for an address. */
async function expectedIpHash(ip: string): Promise<string> {
  return sha256Hex(`${ip}${IP_PEPPER}`);
}

function jsonHeaders(ip: string): Record<string, string> {
  return { 'content-type': 'application/json', 'cf-connecting-ip': ip };
}

async function dispatch(path: string, init: TestRequestInit): Promise<TestResponse> {
  return worker.mf.dispatchFetch(`http://localhost${path}`, init);
}

async function readJson<T>(response: TestResponse): Promise<T> {
  return (await response.json()) as T;
}

let routeSeed = 0;

/** A valid route-add body with a unique route code per call. */
function validRouteAdd(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  routeSeed += 1;
  const code = `T${300 + routeSeed}`;
  return {
    kind: 'route-add',
    route: {
      code,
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
    notes: 'Operator notice photographed at the terminal.',
    turnstileToken: 'dummy-token',
    ...overrides,
  };
}

interface CreatedSubmission {
  id: string;
  manageToken: string;
  statusPath: string;
}

async function createSubmission(
  payload: Record<string, unknown>,
  ip: string,
): Promise<TestResponse> {
  return dispatch('/api/submissions', {
    method: 'POST',
    headers: jsonHeaders(ip),
    body: JSON.stringify(payload),
  });
}

async function createOk(payload: Record<string, unknown>, ip: string): Promise<CreatedSubmission> {
  const response = await createSubmission(payload, ip);
  expect(response.status).toBe(201);
  return readJson<CreatedSubmission>(response);
}

async function fetchRow(id: string): Promise<SubmissionRow | null> {
  return db.prepare('SELECT * FROM submissions WHERE id = ?').bind(id).first<SubmissionRow>();
}

/** Assert a promise rejects with the documented {@link ApiError} shape. */
async function captureApiError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected an ApiError, but the promise resolved');
}

beforeAll(async () => {
  worker = await createTestWorker({ migrations: [MIGRATION], vars: TEST_VARS });
  db = (await worker.mf.getD1Database('DB')) as unknown as D1Database;
});

afterAll(async () => {
  await worker?.dispose();
});

describe('POST /api/submissions', () => {
  it('creates a pending submission, hashes the token and stores no raw IP', async () => {
    const ip = freshIp();
    const payload = validRouteAdd();

    const response = await createSubmission(payload, ip);
    expect(response.status).toBe(201);
    expect(response.headers.get('x-request-id')).not.toBeNull();

    const body = await readJson<CreatedSubmission>(response);
    expect(Object.keys(body).sort()).toEqual(['id', 'manageToken', 'statusPath']);
    expect(body.id).toMatch(/^sub-\d{8}-[a-z0-9]{2,40}$/);
    // 32 random bytes, base64url without padding.
    expect(body.manageToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.statusPath).toBe(`/s/${body.id}?token=${body.manageToken}`);

    const row = await fetchRow(body.id);
    expect(row).not.toBeNull();
    const stored = row as SubmissionRow;
    expect(stored.status).toBe('pending');
    expect(stored.kind).toBe('route-add');
    expect(stored.contributor_handle).toBe('rider-one');
    expect(stored.evidence_url).toBe(payload.evidence_url);
    expect(stored.notes).toBe(payload.notes);
    expect(stored.payload).toBe(JSON.stringify({ route: payload.route }));
    expect(stored.token_hash).toBe(await sha256Hex(body.manageToken));
    expect(stored.token_hash).not.toBe(body.manageToken);
    expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.ip_hash).toBe(await expectedIpHash(ip));
    expect(stored.ip_hash).not.toContain(ip);
    expect(stored.schema_version).toBe(1);

    const event = await db
      .prepare('SELECT * FROM moderation_events WHERE submission_id = ?')
      .bind(body.id)
      .first<{ action: string; actor_role: string }>();
    expect(event?.action).toBe('submitted');
    expect(event?.actor_role).toBe('contributor');
  });

  it('accepts a route correction with a patch payload', async () => {
    const ip = freshIp();
    const payload = {
      kind: 'route-correction',
      patch: {
        target: { code: 'T101', mode: 'jeepney' },
        fields: { stop_landmarks: ['Terminal A', 'New Landmark', 'Terminal B'] },
      },
      evidence_url: 'https://example.com/new-stop-notice',
      contributor: 'rider-two',
      turnstileToken: 'dummy-token',
    };

    const created = await createOk(payload, ip);
    const stored = (await fetchRow(created.id)) as SubmissionRow;
    expect(stored.kind).toBe('route-correction');
    expect(JSON.parse(stored.payload)).toEqual({ patch: payload.patch });
  });

  it('rejects a honeypot fill with 400 INVALID_BODY', async () => {
    const response = await createSubmission(
      validRouteAdd({ website: 'https://spam.example' }),
      freshIp(),
    );
    expect(response.status).toBe(400);
    const body = await readJson<{ error: { code: string } }>(response);
    expect(body.error.code).toBe('INVALID_BODY');
  });

  it('rejects a route-add without a route and an http evidence URL', async () => {
    const missingRoute = await createSubmission(
      { kind: 'route-add', evidence_url: 'https://example.com/a', turnstileToken: 'x' },
      freshIp(),
    );
    expect(missingRoute.status).toBe(400);
    const missingBody = await readJson<{ error: { code: string; message: string } }>(missingRoute);
    expect(missingBody.error.code).toBe('INVALID_BODY');
    expect(missingBody.error.message).toContain('route');

    const badUrl = await createSubmission(
      validRouteAdd({ evidence_url: 'http://example.com/not-https' }),
      freshIp(),
    );
    expect(badUrl.status).toBe(400);
  });

  it('rejects a non-JSON body and an empty body', async () => {
    const notJson = await dispatch('/api/submissions', {
      method: 'POST',
      headers: jsonHeaders(freshIp()),
      body: 'not json at all',
    });
    expect(notJson.status).toBe(400);

    const empty = await dispatch('/api/submissions', {
      method: 'POST',
      headers: jsonHeaders(freshIp()),
      body: '',
    });
    expect(empty.status).toBe(400);
  });

  it('enforces the hourly create quota and reports Retry-After', async () => {
    const ip = freshIp();
    for (let index = 0; index < 5; index += 1) {
      const response = await createSubmission(validRouteAdd(), ip);
      expect(response.status).toBe(201);
    }

    const limited = await createSubmission(validRouteAdd(), ip);
    expect(limited.status).toBe(429);
    const body = await readJson<{ error: { code: string; retryAfterSeconds?: number } }>(limited);
    expect(body.error.code).toBe('RATE_LIMITED');
    expect(body.error.retryAfterSeconds).toBeGreaterThan(0);
    expect(body.error.retryAfterSeconds).toBeLessThanOrEqual(3600);
    expect(limited.headers.get('retry-after')).toBe(String(body.error.retryAfterSeconds));
  });

  it('rejects a duplicate report from the same client and names the existing id', async () => {
    const ip = freshIp();
    const payload = validRouteAdd();
    const first = await createOk(payload, ip);

    const duplicate = await createSubmission(payload, ip);
    expect(duplicate.status).toBe(429);
    const body = await readJson<{
      error: { code: string; message: string; retryAfterSeconds?: number };
    }>(duplicate);
    expect(body.error.code).toBe('RATE_LIMITED');
    expect(body.error.message).toContain(first.id);
    expect(body.error.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('rejects a blocklisted client address with 403 FORBIDDEN', async () => {
    const ip = freshIp();
    await db
      .prepare(
        `INSERT INTO blocklist (id, kind, value_hash, reason, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        `blk-${crypto.randomUUID()}`,
        'ip',
        await expectedIpHash(ip),
        'verified abuse',
        'test',
        new Date().toISOString(),
      )
      .run();

    const response = await createSubmission(validRouteAdd(), ip);
    expect(response.status).toBe(403);
    const body = await readJson<{ error: { code: string } }>(response);
    expect(body.error.code).toBe('FORBIDDEN');
  });
});

describe('GET /api/submissions/:id', () => {
  it('returns only the status fields and never the manage token again', async () => {
    const ip = freshIp();
    const created = await createOk(validRouteAdd(), ip);

    const response = await dispatch(`/api/submissions/${created.id}?token=${created.manageToken}`, {
      headers: { 'cf-connecting-ip': ip },
    });
    expect(response.status).toBe(200);
    const body = await readJson<Record<string, unknown>>(response);
    expect(Object.keys(body).sort()).toEqual(['id', 'kind', 'status', 'submittedAt']);
    expect(body).not.toHaveProperty('manageToken');
    expect(body).not.toHaveProperty('payload');
    expect(body).not.toHaveProperty('contactEmail');
    expect(body).not.toHaveProperty('ipHash');
    expect(body.status).toBe('pending');
  });

  it('shows the decision note once a decision exists', async () => {
    const ip = freshIp();
    const created = await createOk(validRouteAdd(), ip);
    const decidedAt = new Date().toISOString();
    await db
      .prepare(
        `UPDATE submissions
            SET status = 'changes_requested', decided_at = ?, decided_by = ?, decision_note = ?
          WHERE id = ?`,
      )
      .bind(decidedAt, 'mod@example.com', 'Please attach the operator notice.', created.id)
      .run();

    const response = await dispatch(`/api/submissions/${created.id}?token=${created.manageToken}`, {
      headers: { 'cf-connecting-ip': ip },
    });
    expect(response.status).toBe(200);
    const body = await readJson<Record<string, unknown>>(response);
    expect(body.status).toBe('changes_requested');
    expect(body.decidedAt).toBe(decidedAt);
    expect(body.decisionNote).toBe('Please attach the operator notice.');
  });

  it('rejects a missing or wrong manage token with 401 TOKEN_INVALID', async () => {
    const ip = freshIp();
    const created = await createOk(validRouteAdd(), ip);

    const missing = await dispatch(`/api/submissions/${created.id}`, {
      headers: { 'cf-connecting-ip': ip },
    });
    expect(missing.status).toBe(401);
    expect((await readJson<{ error: { code: string } }>(missing)).error.code).toBe('TOKEN_INVALID');

    const wrong = await dispatch(`/api/submissions/${created.id}?token=not-the-token`, {
      headers: { 'cf-connecting-ip': ip },
    });
    expect(wrong.status).toBe(401);
    expect((await readJson<{ error: { code: string } }>(wrong)).error.code).toBe('TOKEN_INVALID');
  });

  it('answers 404 NOT_FOUND for an unknown submission', async () => {
    const response = await dispatch('/api/submissions/sub-20261201-doesnotexist?token=x', {
      headers: { 'cf-connecting-ip': freshIp() },
    });
    expect(response.status).toBe(404);
    expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe('NOT_FOUND');
  });
});

describe('POST /api/submissions/:id/withdraw', () => {
  it('withdraws a pending submission and is idempotent', async () => {
    const ip = freshIp();
    const created = await createOk(validRouteAdd(), ip);

    const response = await dispatch(`/api/submissions/${created.id}/withdraw`, {
      method: 'POST',
      headers: jsonHeaders(ip),
      body: JSON.stringify({ token: created.manageToken }),
    });
    expect(response.status).toBe(200);
    expect(await readJson(response)).toEqual({ status: 'withdrawn' });
    expect((await fetchRow(created.id))?.status).toBe('withdrawn');

    const again = await dispatch(`/api/submissions/${created.id}/withdraw`, {
      method: 'POST',
      headers: jsonHeaders(ip),
      body: JSON.stringify({ token: created.manageToken }),
    });
    expect(again.status).toBe(200);
    expect(await readJson(again)).toEqual({ status: 'withdrawn' });
  });

  it('accepts the token as a query parameter', async () => {
    const ip = freshIp();
    const created = await createOk(validRouteAdd(), ip);
    const response = await dispatch(
      `/api/submissions/${created.id}/withdraw?token=${created.manageToken}`,
      { method: 'POST', headers: { 'cf-connecting-ip': ip } },
    );
    expect(response.status).toBe(200);
    expect((await fetchRow(created.id))?.status).toBe('withdrawn');
  });

  it('rejects a wrong token with 401 and a decided submission with 409', async () => {
    const ip = freshIp();
    const created = await createOk(validRouteAdd(), ip);

    const wrong = await dispatch(`/api/submissions/${created.id}/withdraw`, {
      method: 'POST',
      headers: jsonHeaders(ip),
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    expect(wrong.status).toBe(401);

    await db
      .prepare(`UPDATE submissions SET status = 'approved', decided_at = ? WHERE id = ?`)
      .bind(new Date().toISOString(), created.id)
      .run();

    const decided = await dispatch(`/api/submissions/${created.id}/withdraw`, {
      method: 'POST',
      headers: jsonHeaders(ip),
      body: JSON.stringify({ token: created.manageToken }),
    });
    expect(decided.status).toBe(409);
    expect((await readJson<{ error: { code: string } }>(decided)).error.code).toBe(
      'SUBMISSION_CLOSED',
    );
  });
});

describe('Turnstile enforcement (always-fail test secret)', () => {
  let enforced!: TestWorker;
  let enforcedDb!: D1Database;

  beforeAll(async () => {
    enforced = await createTestWorker({
      migrations: [MIGRATION],
      vars: { ...TEST_VARS, TURNSTILE_SECRET: TURNSTILE_TEST_SECRETS.alwaysFail },
    });
    enforcedDb = (await enforced.mf.getD1Database('DB')) as unknown as D1Database;
  });

  afterAll(async () => {
    await enforced?.dispose();
  });

  it('rejects a failed bot check with 403 TURNSTILE_FAILED and writes no row', async () => {
    const response = await enforced.mf.dispatchFetch('http://localhost/api/submissions', {
      method: 'POST',
      headers: jsonHeaders(freshIp()),
      body: JSON.stringify(validRouteAdd({ turnstileToken: 'any-token' })),
    });
    expect(response.status).toBe(403);
    expect((await readJson<{ error: { code: string } }>(response as unknown as TestResponse)).error.code).toBe(
      'TURNSTILE_FAILED',
    );
    const count = await enforcedDb
      .prepare('SELECT COUNT(*) AS count FROM submissions')
      .first<{ count: number }>();
    expect(count?.count).toBe(0);
  });

  it('rejects a missing token when the bot check is enabled', async () => {
    const payload = validRouteAdd();
    delete payload.turnstileToken;
    const response = await enforced.mf.dispatchFetch('http://localhost/api/submissions', {
      method: 'POST',
      headers: jsonHeaders(freshIp()),
      body: JSON.stringify(payload),
    });
    expect(response.status).toBe(403);
    expect((await readJson<{ error: { code: string } }>(response as unknown as TestResponse)).error.code).toBe(
      'TURNSTILE_FAILED',
    );
  });
});

describe('verifyTurnstile', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts the documented siteverify form and accepts a successful outcome', async () => {
    const fetchMock = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await verifyTurnstile(
      { TURNSTILE_SECRET: '0x4AAAAAAA-production-secret', ENVIRONMENT: 'production' },
      'client-token',
      '203.0.113.7',
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0];
    if (call === undefined) throw new Error('siteverify was not called');
    expect(call[0]).toBe(SITEVERIFY_URL);
    expect(call[1]?.method).toBe('POST');
    const form = call[1]?.body as unknown as FormData;
    expect(form.get('secret')).toBe('0x4AAAAAAA-production-secret');
    expect(form.get('response')).toBe('client-token');
    expect(form.get('remoteip')).toBe('203.0.113.7');
  });

  it('rejects a failed siteverify outcome with 403 TURNSTILE_FAILED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (_input: string | URL | Request, _init?: RequestInit) =>
          new Response(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }), {
            status: 200,
          }),
      ),
    );

    const error = await captureApiError(
      verifyTurnstile(
        { TURNSTILE_SECRET: '0x4AAAAAAA-production-secret', ENVIRONMENT: 'production' },
        'bad-token',
      ),
    );
    expect(error.status).toBe(403);
    expect(error.code).toBe('TURNSTILE_FAILED');
  });

  it('fails closed on a network error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );
    const error = await captureApiError(
      verifyTurnstile(
        { TURNSTILE_SECRET: '0x4AAAAAAA-production-secret', ENVIRONMENT: 'production' },
        'token',
      ),
    );
    expect(error.code).toBe('TURNSTILE_FAILED');
  });

  it('skips verification in development with no secret configured', async () => {
    const fetchMock = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      verifyTurnstile({ ENVIRONMENT: 'development' }, undefined),
    ).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts the documented always-pass test secret in development without a network call', async () => {
    const fetchMock = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      verifyTurnstile(
        { TURNSTILE_SECRET: TURNSTILE_TEST_SECRETS.alwaysPass, ENVIRONMENT: 'development' },
        'any-token',
      ),
    ).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a documented test secret outside development instead of bypassing the check', async () => {
    const error = await captureApiError(
      verifyTurnstile(
        { TURNSTILE_SECRET: TURNSTILE_TEST_SECRETS.alwaysPass, ENVIRONMENT: 'production' },
        'any-token',
      ),
    );
    expect(error.status).toBe(503);
    expect(error.code).toBe('SERVICE_NOT_READY');
  });

  it('fails closed outside development when no secret is configured', async () => {
    const error = await captureApiError(
      verifyTurnstile({ ENVIRONMENT: 'production' }, 'token'),
    );
    expect(error.status).toBe(403);
    expect(error.code).toBe('TURNSTILE_FAILED');
  });
});

describe('fixed-window counters', () => {
  it('keys windows on UTC boundaries and reports the rollover', async () => {
    const hour = fixedWindow(new Date('2026-12-01T10:34:56Z'), 'hour');
    expect(hour.windowKey).toBe('20261201T10');
    expect(hour.retryAfterSeconds).toBe(25 * 60 + 4);

    const day = fixedWindow(new Date('2026-12-01T23:00:00Z'), 'day');
    expect(day.windowKey).toBe('20261201');
    expect(day.retryAfterSeconds).toBe(3600);

    const minute = fixedWindow(new Date('2026-12-01T10:34:56Z'), 'minute');
    expect(minute.windowKey).toBe('20261201T1034');
    expect(minute.retryAfterSeconds).toBe(4);
  });
});
