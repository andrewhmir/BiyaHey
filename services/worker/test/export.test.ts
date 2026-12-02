/**
 * Integration tests for the community registry export.
 *
 * The exported YAML must validate against the committed JSON Schema, contain
 * only approved rows, and map the database decision columns into a `verified`
 * registry row. A malformed approved row must fail loudly instead of shipping a
 * file the data build would reject.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { parse as parseYaml } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import registrySchemaJson from '../../../data/community/schema/route-submissions.schema.json';
import { buildPng, multipartBody } from './helpers/imageFixtures.js';
import { createTestWorker } from './helpers/worker.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(resolve(HERE, '../migrations/0001_init.sql'), 'utf8');

const ADMIN_EMAIL = 'admin@example.com';
const MODERATOR_EMAIL = 'mod@example.com';
const PUBLIC_ORIGIN = 'https://biyahey.test';

const ajv = new Ajv({ allErrors: true, strict: false });
const validateRegistry = ajv.compile(registrySchemaJson);

type TestWorker = Awaited<ReturnType<typeof createTestWorker>>;
type TestResponse = Awaited<ReturnType<Miniflare['dispatchFetch']>>;
type TestRequestInit = NonNullable<Parameters<Miniflare['dispatchFetch']>[1]>;

let worker!: TestWorker;
let db!: D1Database;
let ipSeed = 0;
let seedCount = 0;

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

function as(email: string): Record<string, string> {
  return { 'x-biyahey-dev-email': email, 'content-type': 'application/json' };
}

const ROUTE_PAYLOAD = {
  route: {
    code: 'T801',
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
    fields: { stop_landmarks: ['Terminal A', 'New Landmark', 'Terminal B'] },
  },
};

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
  const id = `sub-20261201-e${seedCount.toString().padStart(2, '0')}`;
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
      input.notes ?? 'Observed at the terminal on 2026-12-01.',
      input.contributor === undefined ? 'rider-one' : input.contributor,
      sha256('ip'),
      input.submittedAt ?? '2026-12-01T08:00:00.000Z',
      input.decidedAt ?? null,
      input.decidedBy ?? null,
      input.decisionNote ?? null,
      input.verificationMethod ?? null,
    )
    .run();
  return id;
}

/** An approved route-add row with a complete verification record. */
async function seedApprovedRoute(): Promise<string> {
  return seedSubmission({
    status: 'approved',
    submittedAt: '2026-12-01T08:00:00.000Z',
    decidedAt: '2026-12-02T09:30:00.000Z',
    decidedBy: MODERATOR_EMAIL,
    decisionNote: 'Matched the operator notice and a second field report at the terminal.',
    verificationMethod: 'second-source',
  });
}

/** Upload one PNG to a submission (used by the photo-evidence export test). */
async function uploadPng(submissionId: string, token: string): Promise<string> {
  const raw = buildPng(96, 72, 11);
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
  const uploaded = await readJson<{ photos: Array<{ id: string }> }>(response);
  const photo = uploaded.photos[0];
  if (photo === undefined) throw new Error('upload returned no photo');
  return photo.id;
}

beforeAll(async () => {
  worker = await createTestWorker({
    migrations: [MIGRATION],
    vars: {
      ENVIRONMENT: 'development',
      ADMIN_EMAILS: ADMIN_EMAIL,
      MODERATOR_EMAILS: MODERATOR_EMAIL,
      IP_HASH_PEPPER: 'test-ip-pepper',
      API_KEY_PEPPER: 'test-api-pepper',
      PUBLIC_ORIGIN,
    },
  });
  db = (await worker.mf.getD1Database('DB')) as unknown as D1Database;
});

afterAll(async () => {
  await worker?.dispose();
});

describe('GET /api/admin/community/export', () => {
  it('exports only approved rows as YAML that validates against the committed schema', async () => {
    const approvedRoute = await seedApprovedRoute();
    const approvedCorrection = await seedSubmission({
      status: 'approved',
      kind: 'route-correction',
      payload: CORRECTION_PAYLOAD,
      contributor: 'rider-two',
      submittedAt: '2026-12-01T09:00:00.000Z',
      decidedAt: '2026-12-02T10:00:00.000Z',
      decidedBy: `field-checker@example.com`,
      decisionNote: 'Confirmed the new landmark with two independent riders.',
      verificationMethod: 'field-observation',
    });
    const pending = await seedSubmission({ status: 'pending' });
    const rejected = await seedSubmission({ status: 'rejected' });
    const withdrawn = await seedSubmission({ status: 'withdrawn' });

    const response = await dispatch('/api/admin/community/export', {
      headers: as(ADMIN_EMAIL),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/yaml');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="route-submissions.yaml"',
    );

    const text = await response.text();
    expect(text.startsWith('# BiyaHey! community route submissions')).toBe(true);
    expect(text).toContain('data/community/schema/route-submissions.schema.json');
    expect(text).toContain('docs/COMMUNITY-ROUTES.md');

    const parsed = parseYaml(text) as { submissions: Array<Record<string, unknown>> };
    expect(validateRegistry(parsed), JSON.stringify(validateRegistry.errors)).toBe(true);
    expect(parsed.submissions).toHaveLength(2);

    const ids = parsed.submissions.map((row) => row.id);
    expect(ids).toEqual([approvedRoute, approvedCorrection]);
    expect(ids).not.toContain(pending);
    expect(ids).not.toContain(rejected);
    expect(ids).not.toContain(withdrawn);

    const routeRow = parsed.submissions.find((row) => row.id === approvedRoute);
    expect(routeRow).toMatchObject({
      kind: 'route-add',
      status: 'verified',
      contributor: 'rider-one',
      submitted_at: '2026-12-01',
      evidence_url: 'https://example.com/operator-notice',
      verification: {
        verified_at: '2026-12-02',
        verified_by: 'mod',
        method: 'second-source',
        note: 'Matched the operator notice and a second field report at the terminal.',
      },
      route: ROUTE_PAYLOAD.route,
    });
    expect(routeRow).not.toHaveProperty('patch');

    const correctionRow = parsed.submissions.find((row) => row.id === approvedCorrection);
    expect(correctionRow).toMatchObject({
      kind: 'route-correction',
      status: 'verified',
      patch: CORRECTION_PAYLOAD.patch,
      verification: {
        verified_by: 'field-checker',
        method: 'field-observation',
      },
    });
    expect(correctionRow).not.toHaveProperty('route');
  });

  it('uses the public media URL as evidence when approval rested on photos', async () => {
    // Create through the public API so the photo upload has a real manage token.
    const createResponse = await dispatch('/api/submissions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': freshIp() },
      body: JSON.stringify({
        kind: 'route-add',
        route: { ...ROUTE_PAYLOAD.route, code: 'T802' },
        contributor: 'photo-rider',
        turnstileToken: 'dummy-token',
      }),
    });
    expect(createResponse.status).toBe(201);
    const created = await readJson<{ id: string; manageToken: string }>(createResponse);
    const photoId = await uploadPng(created.id, created.manageToken);

    const decision = await dispatch(`/api/admin/submissions/${created.id}/decision`, {
      method: 'POST',
      headers: as(MODERATOR_EMAIL),
      body: JSON.stringify({
        action: 'approve',
        method: 'field-observation',
        note: 'The terminal photo is clear and matches the claim.',
      }),
    });
    expect(decision.status).toBe(200);

    const response = await dispatch('/api/admin/community/export', { headers: as(ADMIN_EMAIL) });
    expect(response.status).toBe(200);
    const text = await response.text();
    const parsed = parseYaml(text) as { submissions: Array<Record<string, unknown>> };
    expect(validateRegistry(parsed), JSON.stringify(validateRegistry.errors)).toBe(true);

    const row = parsed.submissions.find((entry) => entry.id === created.id);
    expect(row).toMatchObject({
      evidence_url: `${PUBLIC_ORIGIN}/api/media/${photoId}`,
      contributor: 'photo-rider',
      status: 'verified',
    });
  });

  it('fails loudly when an approved row cannot form a valid registry row', async () => {
    // An approved correction whose payload lost its patch cannot be represented.
    await seedSubmission({
      status: 'approved',
      kind: 'route-correction',
      payload: {},
      decidedAt: '2026-12-02T11:00:00.000Z',
      decidedBy: ADMIN_EMAIL,
      decisionNote: 'Approved with a malformed payload for the test.',
      verificationMethod: 'maintainer-review',
    });

    const response = await dispatch('/api/admin/community/export', { headers: as(ADMIN_EMAIL) });
    expect(response.status).toBe(500);
    expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe(
      'INTERNAL_ERROR',
    );
  });

  it('is admin-only', async () => {
    const moderator = await dispatch('/api/admin/community/export', {
      headers: as(MODERATOR_EMAIL),
    });
    expect(moderator.status).toBe(403);

    const anonymous = await dispatch('/api/admin/community/export');
    expect(anonymous.status).toBe(401);
  });
});

describe('GET /api/admin/community/export on an empty database', () => {
  let emptyWorker!: TestWorker;

  beforeAll(async () => {
    emptyWorker = await createTestWorker({
      migrations: [MIGRATION],
      vars: {
        ENVIRONMENT: 'development',
        ADMIN_EMAILS: ADMIN_EMAIL,
        MODERATOR_EMAILS: MODERATOR_EMAIL,
        IP_HASH_PEPPER: 'test-ip-pepper',
        API_KEY_PEPPER: 'test-api-pepper',
        PUBLIC_ORIGIN,
      },
    });
  });

  afterAll(async () => {
    await emptyWorker?.dispose();
  });

  it('returns a valid empty registry file', async () => {
    const response = await emptyWorker.mf.dispatchFetch(
      'http://localhost/api/admin/community/export',
      { headers: as(ADMIN_EMAIL) },
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    const parsed = parseYaml(text) as { submissions: unknown[] };
    expect(parsed).toEqual({ submissions: [] });
    expect(validateRegistry(parsed), JSON.stringify(validateRegistry.errors)).toBe(true);
  });
});
