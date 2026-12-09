/**
 * Cross-boundary platform journey.
 *
 * Every other worker test proves one module's contract. This one proves the
 * seams between them, on a single Miniflare instance (real D1 + R2):
 *
 *   submission → photo upload → moderation queue/detail → approval
 *   → public media → registry export → admin-issued API key → /v1 key auth
 *
 * The step that no individual suite crosses is the last one: a key minted by the
 * admin API must hash exactly the way the developer API verifies it. If that
 * ever drifts, this test fails.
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
import { probeImage } from '../src/media/probe.js';
import { sanitizeImage } from '../src/media/sanitize.js';
import { createTestWorker } from './helpers/worker.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(resolve(HERE, '../migrations/0001_init.sql'), 'utf8');

const ADMIN_EMAIL = 'admin@example.com';
const MODERATOR_EMAIL = 'moderator@example.com';
const API_KEY_PEPPER = 'test-api-pepper';
const PUBLIC_ORIGIN = 'https://biyahey.test';
const ROUTE_CODE = 'T701';

const ajv = new Ajv({ allErrors: true, strict: false });
const validateRegistry = ajv.compile(registrySchemaJson);

type TestWorker = Awaited<ReturnType<typeof createTestWorker>>;
type TestResponse = Awaited<ReturnType<Miniflare['dispatchFetch']>>;
type TestRequestInit = NonNullable<Parameters<Miniflare['dispatchFetch']>[1]>;

let worker!: TestWorker;
let db!: D1Database;
let exportsBucket!: R2Bucket;

async function dispatch(path: string, init?: TestRequestInit): Promise<TestResponse> {
  return worker.mf.dispatchFetch(`http://localhost${path}`, init);
}

async function readJson<T>(response: TestResponse): Promise<T> {
  return (await response.json()) as T;
}

/** Moderator/admin headers via the documented development-only Access bypass. */
function as(email: string): Record<string, string> {
  return { 'x-biyahey-dev-email': email, 'content-type': 'application/json' };
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

beforeAll(async () => {
  worker = await createTestWorker({
    migrations: [MIGRATION],
    vars: {
      ENVIRONMENT: 'development',
      PUBLIC_ORIGIN,
      ADMIN_EMAILS: ADMIN_EMAIL,
      MODERATOR_EMAILS: MODERATOR_EMAIL,
      IP_HASH_PEPPER: 'test-ip-pepper',
      API_KEY_PEPPER,
    },
  });
  db = (await worker.mf.getD1Database('DB')) as unknown as D1Database;
  exportsBucket = (await worker.mf.getR2Bucket('EXPORTS')) as unknown as R2Bucket;
});

afterAll(async () => {
  await worker?.dispose();
});

describe('platform journey', () => {
  it('runs submit → photo → moderate → publish → export → API key → /v1', async () => {
    // ---------------------------------------------------------------------
    // 1. Anonymous submission (development: no Turnstile secret, so the bot
    //    check is skipped) → one-time manage token + status path.
    // ---------------------------------------------------------------------
    const createResponse = await dispatch('/api/submissions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.10' },
      body: JSON.stringify({
        kind: 'route-add',
        route: {
          code: ROUTE_CODE,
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
        evidence_url: 'https://example.com/operator-notice',
        contributor: 'journey-rider',
        notes: 'Notice photographed at the terminal.',
        turnstileToken: 'dev-token',
      }),
    });
    expect(createResponse.status).toBe(201);
    const created = await readJson<{ id: string; manageToken: string; statusPath: string }>(
      createResponse,
    );
    expect(Object.keys(created).sort()).toEqual(['id', 'manageToken', 'statusPath']);
    expect(created.id).toMatch(/^sub-\d{8}-[a-z0-9]{2,40}$/);
    expect(created.statusPath).toBe(
      `/s/${created.id}?token=${encodeURIComponent(created.manageToken)}`,
    );
    // The token is stored only as a hash, and nothing else leaks the raw IP.
    const row = await db
      .prepare('SELECT token_hash, ip_hash, status FROM submissions WHERE id = ?')
      .bind(created.id)
      .first<{ token_hash: string; ip_hash: string; status: string }>();
    expect(row?.token_hash).toBe(sha256(created.manageToken));
    expect(row?.token_hash).not.toBe(created.manageToken);
    expect(row?.ip_hash).toBe(sha256('198.51.100.10test-ip-pepper'));
    expect(row?.status).toBe('pending');

    // ---------------------------------------------------------------------
    // 2. The rider can read the status with the token and not without it.
    // ---------------------------------------------------------------------
    const statusResponse = await dispatch(
      `/api/submissions/${created.id}?token=${encodeURIComponent(created.manageToken)}`,
    );
    expect(statusResponse.status).toBe(200);
    expect(await readJson(statusResponse)).toMatchObject({
      id: created.id,
      status: 'pending',
      kind: 'route-add',
    });

    const wrongToken = await dispatch(`/api/submissions/${created.id}?token=not-the-token`);
    expect(wrongToken.status).toBe(401);
    expect((await readJson<{ error: { code: string } }>(wrongToken)).error.code).toBe(
      'TOKEN_INVALID',
    );

    // ---------------------------------------------------------------------
    // 3. Evidence photo via the bearer manage token; private until approval.
    // ---------------------------------------------------------------------
    const rawPng = buildPng(96, 72, 21);
    const sanitizedPng = sanitizeImage(rawPng, probeImage(rawPng));
    const body = multipartBody([{ bytes: rawPng, name: 'evidence.png', type: 'image/png' }]);
    const uploadResponse = await dispatch(`/api/submissions/${created.id}/photos`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${created.manageToken}`,
        'cf-connecting-ip': '198.51.100.10',
        'content-type': body.contentType,
      },
      body: body.body as unknown as NonNullable<TestRequestInit['body']>,
    });
    expect(uploadResponse.status).toBe(201);
    const uploaded = await readJson<{
      photos: Array<{ id: string; width: number; height: number; bytes: number; mime: string; position: number }>;
    }>(uploadResponse);
    expect(uploaded.photos).toHaveLength(1);
    const photo = uploaded.photos[0];
    if (photo === undefined) throw new Error('upload returned no photo');
    expect(photo).toMatchObject({ width: 96, height: 72, mime: 'image/png', position: 0 });
    expect(photo.bytes).toBe(sanitizedPng.length);

    const pendingMedia = await dispatch(`/api/media/${photo.id}`);
    expect(pendingMedia.status).toBe(404);

    // ---------------------------------------------------------------------
    // 4. Moderator sees it in the queue and in the detail view (payload,
    //    photo, audit trail). The submit itself is audited.
    // ---------------------------------------------------------------------
    const queueResponse = await dispatch('/api/admin/queue', { headers: as(MODERATOR_EMAIL) });
    expect(queueResponse.status).toBe(200);
    const queue = await readJson<{
      items: Array<{ id: string; code: string | null; photoCount: number }>;
      nextCursor: string | null;
    }>(queueResponse);
    const queued = queue.items.find((item) => item.id === created.id);
    expect(queued).toMatchObject({ code: ROUTE_CODE, photoCount: 1 });

    const detailResponse = await dispatch(`/api/admin/submissions/${created.id}`, {
      headers: as(MODERATOR_EMAIL),
    });
    expect(detailResponse.status).toBe(200);
    const detail = await readJson<{
      id: string;
      status: string;
      payload: { route?: { code?: string } };
      photos: Array<{ id: string }>;
      events: Array<{ action: string; actorRole: string }>;
    }>(detailResponse);
    expect(detail.id).toBe(created.id);
    expect(detail.status).toBe('pending');
    expect(detail.payload.route?.code).toBe(ROUTE_CODE);
    expect(detail.photos.map((entry) => entry.id)).toEqual([photo.id]);
    expect(detail.events.map((event) => event.action)).toEqual(['submitted']);

    // ---------------------------------------------------------------------
    // 5. Moderator approves (method + note required); the photo becomes public
    //    and the export carries a verified registry row.
    // ---------------------------------------------------------------------
    const decisionResponse = await dispatch(`/api/admin/submissions/${created.id}/decision`, {
      method: 'POST',
      headers: as(MODERATOR_EMAIL),
      body: JSON.stringify({
        action: 'approve',
        method: 'second-source',
        note: 'Matched the operator notice and an independent field report.',
      }),
    });
    expect(decisionResponse.status).toBe(200);
    expect(await readJson(decisionResponse)).toEqual({ status: 'approved' });

    const publicMedia = await dispatch(`/api/media/${photo.id}`);
    expect(publicMedia.status).toBe(200);
    expect(publicMedia.headers.get('content-type')).toBe('image/png');
    expect(publicMedia.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(new Uint8Array(await publicMedia.arrayBuffer())).toEqual(sanitizedPng);

    const exportResponse = await dispatch('/api/admin/community/export', {
      headers: as(ADMIN_EMAIL),
    });
    expect(exportResponse.status).toBe(200);
    expect(exportResponse.headers.get('content-disposition')).toBe(
      'attachment; filename="route-submissions.yaml"',
    );
    const exportText = await exportResponse.text();
    expect(exportText).toContain('docs/COMMUNITY-ROUTES.md');
    const exported = parseYaml(exportText) as {
      submissions: Array<Record<string, unknown>>;
    };
    expect(validateRegistry(exported), JSON.stringify(validateRegistry.errors)).toBe(true);

    const exportedRow = exported.submissions.find((entry) => entry.id === created.id);
    expect(exportedRow).toMatchObject({
      id: created.id,
      kind: 'route-add',
      status: 'verified',
      contributor: 'journey-rider',
      evidence_url: 'https://example.com/operator-notice',
      route: { code: ROUTE_CODE, mode: 'jeepney' },
      verification: {
        verified_by: 'moderator',
        method: 'second-source',
        note: 'Matched the operator notice and an independent field report.',
      },
    });

    // ---------------------------------------------------------------------
    // 6. Cross-boundary step: a key minted by /api/admin/api-keys must
    //    authenticate against /api/v1, which reads the EXPORTS artifacts.
    // ---------------------------------------------------------------------
    const keyResponse = await dispatch('/api/admin/api-keys', {
      method: 'POST',
      headers: as(ADMIN_EMAIL),
      body: JSON.stringify({ name: 'journey partner', tier: 'partner' }),
    });
    expect(keyResponse.status).toBe(201);
    const apiKey = await readJson<{
      id: string;
      key: string;
      keyPrefix: string;
      tier: string;
    }>(keyResponse);
    expect(apiKey.key).toMatch(/^bk_live_[A-Za-z0-9_-]{32}$/);
    expect(apiKey.tier).toBe('partner');

    // The admin response is the only place the plaintext key exists; storage is
    // exactly what /v1 will hash a presented key to.
    const keyRow = await db
      .prepare('SELECT key_hash, key_prefix, revoked_at FROM api_keys WHERE id = ?')
      .bind(apiKey.id)
      .first<{ key_hash: string; key_prefix: string; revoked_at: string | null }>();
    expect(keyRow?.key_hash).toBe(sha256(`${apiKey.key}${API_KEY_PEPPER}`));
    expect(keyRow?.key_hash).not.toBe(apiKey.key);
    expect(keyRow?.key_prefix).toBe(apiKey.keyPrefix);
    expect(keyRow?.revoked_at).toBeNull();

    const routesArtifact = [
      {
        routeId: 'jeep-t701',
        code: ROUTE_CODE,
        name: 'Terminal A - Terminal B',
        mode: 'jeepney',
        endpoints: ['Terminal A', 'Terminal B'],
      },
    ];
    await exportsBucket.put('api/routes.json', JSON.stringify(routesArtifact), {
      httpMetadata: { contentType: 'application/json' },
    });

    const v1Response = await dispatch('/api/v1/routes', {
      headers: { authorization: `Bearer ${apiKey.key}` },
    });
    expect(v1Response.status).toBe(200);
    const v1Body = await readJson<{
      data: Array<{ routeId: string; code: string }>;
      pagination: { limit: number; next_cursor: string | null; total: number };
    }>(v1Response);
    expect(v1Body.data).toEqual([
      {
        routeId: 'jeep-t701',
        code: ROUTE_CODE,
        name: 'Terminal A - Terminal B',
        mode: 'jeepney',
        endpoints: ['Terminal A', 'Terminal B'],
      },
    ]);
    expect(v1Body.pagination).toMatchObject({ total: 1, next_cursor: null });
    // Partner tier: 3000/min, and the headers expose the window.
    expect(v1Response.headers.get('x-ratelimit-limit')).toBe('3000');
    expect(Number(v1Response.headers.get('x-ratelimit-remaining'))).toBeGreaterThanOrEqual(0);
    expect(Number(v1Response.headers.get('x-ratelimit-reset'))).toBeGreaterThan(0);
    expect(v1Response.headers.get('access-control-allow-origin')).toBe('*');
    expect(v1Response.headers.get('cache-control')).toBe('public, max-age=300');

    // Conditional request: the same artifact validates with its ETag.
    const etag = v1Response.headers.get('etag');
    expect(etag).not.toBeNull();
    const notModified = await dispatch('/api/v1/routes', {
      headers: {
        authorization: `Bearer ${apiKey.key}`,
        'if-none-match': etag as string,
      },
    });
    expect(notModified.status).toBe(304);

    // A wrong key is rejected before any artifact is touched.
    const wrongKey = await dispatch('/api/v1/routes', {
      headers: { authorization: 'Bearer bk_live_0000000000000000000000000000000' },
    });
    expect(wrongKey.status).toBe(401);
    expect((await readJson<{ error: { code: string } }>(wrongKey)).error.code).toBe(
      'UNAUTHORIZED',
    );

    // Revoking through the admin API immediately invalidates the /v1 key.
    const revokeResponse = await dispatch(`/api/admin/api-keys/${apiKey.id}/revoke`, {
      method: 'POST',
      headers: as(ADMIN_EMAIL),
      body: JSON.stringify({}),
    });
    expect(revokeResponse.status).toBe(200);
    const revoked = await readJson<{ id: string; revokedAt: string }>(revokeResponse);
    expect(revoked.id).toBe(apiKey.id);
    expect(typeof revoked.revokedAt).toBe('string');

    const afterRevoke = await dispatch('/api/v1/routes', {
      headers: { authorization: `Bearer ${apiKey.key}` },
    });
    expect(afterRevoke.status).toBe(401);

    // ---------------------------------------------------------------------
    // 7. Roles: a moderator may moderate but never mint developer keys.
    // ---------------------------------------------------------------------
    const moderatorKeyAttempt = await dispatch('/api/admin/api-keys', {
      method: 'POST',
      headers: as(MODERATOR_EMAIL),
      body: JSON.stringify({ name: 'moderator attempt' }),
    });
    expect(moderatorKeyAttempt.status).toBe(403);
    expect((await readJson<{ error: { code: string } }>(moderatorKeyAttempt)).error.code).toBe(
      'FORBIDDEN',
    );

    // The moderator can still read the queue after all of the above.
    const finalQueue = await dispatch('/api/admin/queue?status=pending', {
      headers: as(MODERATOR_EMAIL),
    });
    expect(finalQueue.status).toBe(200);
    const finalItems = await readJson<{ items: Array<{ id: string }> }>(finalQueue);
    expect(finalItems.items.some((item) => item.id === created.id)).toBe(false);
  });

  it('answers 503 SERVICE_NOT_READY for /v1 when the routes artifact is absent', async () => {
    // A second, migration-only worker without artifacts.
    const cold = await createTestWorker({
      migrations: [MIGRATION],
      vars: {
        ENVIRONMENT: 'development',
        PUBLIC_ORIGIN,
        ADMIN_EMAILS: ADMIN_EMAIL,
        MODERATOR_EMAILS: MODERATOR_EMAIL,
        IP_HASH_PEPPER: 'test-ip-pepper',
        API_KEY_PEPPER,
      },
    });
    try {
      const response = await cold.mf.dispatchFetch('http://localhost/api/v1/routes');
      expect(response.status).toBe(503);
      const body = (await response.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe('SERVICE_NOT_READY');
      expect(body.error.message).toContain('api/routes.json');
    } finally {
      await cold.dispose();
    }
  });
});
