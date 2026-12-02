/**
 * Developer API (`/v1`) tests.
 *
 * Runs the bundled Worker in Miniflare so the real `EXPORTS` R2 binding and the
 * real D1 schema (migration 0001) are exercised: artifact reads, cursor
 * pagination, API-key lookup, the D1 fixed-window rate limits and the documented
 * error envelopes. Only the artifacts themselves are fixtures.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import { getBuildId } from '../src/data/bundled.js';
import { DEV_IP_HASH_PEPPER } from '../src/db/hash.js';
import { fixedWindow } from '../src/db/rate-limit.js';
import { OPENAPI_JSON } from '../src/openapi/document.js';
import { createTestWorker } from './helpers/worker.js';

const MIGRATION = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '..', 'migrations', '0001_init.sql'),
  'utf8',
);

const PEPPER = 'test-api-key-pepper';
const DEVELOPER_KEY = 'bk_live_developer_0123456789';
const PARTNER_KEY = 'bk_live_partner_9876543210';
const UNKNOWN_KEY = 'bk_live_unknown_0000000000';
const IP = '203.0.113.9';

const CACHE_CONTROL = 'public, max-age=300';

interface RouteRow {
  routeId: string;
  code: string;
  name: string;
  mode: string;
  endpoints: [string, string] | null;
}

interface StopRow {
  id: string;
  name: string;
  lat: number;
  lon: number;
  modes: string[];
  distance_m?: number;
}

interface Pagination {
  limit: number;
  next_cursor: string | null;
  total: number;
}

const ROUTES: RouteRow[] = [
  {
    routeId: 'jeep-t1',
    code: 'T1',
    name: 'Alpha–Beta',
    mode: 'jeepney',
    endpoints: ['Alpha', 'Beta'],
  },
  {
    routeId: 'bus-23',
    code: '23',
    name: 'Route 23: Alabang–Plaza Lawton',
    mode: 'bus',
    endpoints: ['Alabang', 'Plaza Lawton'],
  },
  {
    routeId: 'uv-c85',
    code: 'C85',
    name: 'Lawton–Paliparan Site',
    mode: 'uv-express',
    endpoints: ['Lawton', 'Paliparan Site'],
  },
];

const STOPS: StopRow[] = [
  { id: 's-a', name: 'Alpha Terminal', lat: 14.5, lon: 121.0, modes: ['jeepney'] },
  { id: 's-b', name: 'Beta Stop', lat: 14.6, lon: 121.1, modes: ['bus', 'jeepney'] },
  { id: 's-c', name: 'Gamma Terminal', lat: 14.7, lon: 121.2, modes: ['uv-express'] },
];

const FARES = {
  matrix_id: 'ltfrb-puv-2026-09-28',
  effective_from: '2026-09-28',
  source_id: 'ltfrb-fares',
  source_url: 'https://ltfrb.gov.ph',
  currency: 'PHP',
  stale_after_days: 183,
  fares: [{ mode: 'jeepney', base_fare: 14, base_km: 4, per_km: 2 }],
};

const MANIFEST = {
  built_at: '2026-12-01T10:00:00Z',
  engine: { name: 'motis', version: 'v2.11.4' },
  licences: {
    feed: 'ODbL-1.0',
    community_submissions: 'CC0-1.0',
    attribution: '© OpenStreetMap contributors',
  },
  sources: [{ id: 'osm', licence_spdx: 'ODbL-1.0' }],
  artifacts: [{ name: 'gtfs.zip', bytes: 8, sha256: 'a'.repeat(64) }],
};

const ZIP_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02, 0x03]);

let mf: Miniflare;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const worker = await createTestWorker({
    vars: { API_KEY_PEPPER: PEPPER, ENVIRONMENT: 'development' },
    migrations: [MIGRATION],
  });
  mf = worker.mf;
  dispose = worker.dispose;
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  const bucket = await mf.getR2Bucket('EXPORTS');
  const listed = await bucket.list();
  for (const object of listed.objects) {
    await bucket.delete(object.key);
  }
  const db = await mf.getD1Database('DB');
  await db.exec('DELETE FROM api_keys');
  await db.exec('DELETE FROM rate_counters');
});

interface ArtifactOptions {
  routes?: boolean;
  stops?: boolean;
  fares?: boolean;
  manifest?: boolean;
  zip?: boolean;
}

/** Publish the fixture artifacts the build would normally upload. */
async function putArtifacts(options: ArtifactOptions = {}): Promise<void> {
  const bucket = await mf.getR2Bucket('EXPORTS');
  if (options.routes !== false) {
    await bucket.put('api/routes.json', JSON.stringify(ROUTES));
  }
  if (options.stops !== false) {
    await bucket.put('api/stops.json', JSON.stringify(STOPS));
  }
  if (options.fares !== false) {
    await bucket.put('api/fares.json', JSON.stringify(FARES));
  }
  if (options.manifest !== false) {
    await bucket.put('api/manifest.json', JSON.stringify(MANIFEST));
  }
  if (options.zip !== false) {
    await bucket.put('gtfs.zip', ZIP_BYTES);
  }
}

interface Fetched {
  status: number;
  headers: Headers;
  json(): Promise<unknown>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

type DispatchInit = Parameters<Miniflare['dispatchFetch']>[1];

async function get(path: string, init?: DispatchInit): Promise<Fetched> {
  return (await mf.dispatchFetch(`http://localhost${path}`, init)) as unknown as Fetched;
}

async function bodyOf<T>(response: Fetched): Promise<T> {
  return (await response.json()) as T;
}

/** Seed a fixed-window counter as if `count` requests already happened. */
async function seedCounter(bucket: string, subject: string, count: number): Promise<void> {
  const db = await mf.getD1Database('DB');
  const window = fixedWindow(new Date(), 'minute');
  await db
    .prepare(
      'INSERT INTO rate_counters (bucket, subject, window_key, count) VALUES (?, ?, ?, ?)',
    )
    .bind(bucket, subject, window.windowKey, count)
    .run();
}

async function anonymousSubject(): Promise<string> {
  return createHash('sha256').update(`${IP}${DEV_IP_HASH_PEPPER}`).digest('hex');
}

/** Insert one API key row with the same hashing the routes use. */
async function seedApiKey(
  id: string,
  tier: 'developer' | 'partner',
  rawKey: string,
  revokedAt: string | null = null,
): Promise<void> {
  const db = await mf.getD1Database('DB');
  const keyHash = createHash('sha256').update(`${rawKey}${PEPPER}`).digest('hex');
  await db
    .prepare(
      `INSERT INTO api_keys (id, name, key_hash, key_prefix, tier, scopes, created_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      `test-${id}`,
      keyHash,
      rawKey.slice(0, 10),
      tier,
      'read',
      '2026-12-01T00:00:00Z',
      revokedAt,
    )
    .run();
}

const auth = (key: string): Record<string, string> => ({ authorization: `Bearer ${key}` });

describe('GET /v1/meta', () => {
  it('describes the API, licences and rate-limit tiers', async () => {
    const response = await get('/api/v1/meta');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('x-ratelimit-limit')).toBe('120');
    expect(response.headers.get('etag')).toMatch(/^W\/"/);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');

    const body = await bodyOf<{
      api: string;
      version: string;
      openapi: string;
      data: { build_id: string };
      licences: {
        feed: { spdx: string };
        community_submissions: { spdx: string };
        attribution: string;
      };
      rate_limits: { anonymous: number; developer: number; partner: number; window: string };
      endpoints: string[];
    }>(response);

    expect(body.api).toBe('biyahey');
    expect(body.version).toBe('1');
    expect(body.openapi).toBe('/v1/openapi.json');
    expect(body.data.build_id).toBe(getBuildId());
    expect(body.licences.feed.spdx).toBe('ODbL-1.0');
    expect(body.licences.community_submissions.spdx).toBe('CC0-1.0');
    expect(body.licences.attribution).toContain('OpenStreetMap');
    expect(body.rate_limits).toMatchObject({
      window: 'minute',
      anonymous: 120,
      developer: 600,
      partner: 3000,
    });
    expect(body.endpoints).toEqual(
      expect.arrayContaining([
        '/v1/meta',
        '/v1/routes',
        '/v1/routes/:routeId',
        '/v1/stops',
        '/v1/fares',
        '/v1/exports/gtfs.zip',
        '/v1/openapi.json',
      ]),
    );
  });
});

describe('GET /v1/sources', () => {
  it('serves the provenance registry with a revalidating ETag', async () => {
    const response = await get('/api/v1/sources');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
    const rows = await bodyOf<{ id: string }[]>(response);
    expect(rows).toHaveLength(11);
    expect(rows[0]?.id).toBe('osm');

    const etag = response.headers.get('etag') as string;
    const revalidated = await get('/api/v1/sources', {
      headers: { 'if-none-match': etag },
    });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe('');
    expect(revalidated.headers.get('etag')).toBe(etag);
    expect(revalidated.headers.get('access-control-allow-origin')).toBe('*');
  });
});

describe('GET /v1/routes', () => {
  it('paginates the catalogue in route-id order', async () => {
    await putArtifacts();
    const first = await get('/api/v1/routes');
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe(CACHE_CONTROL);
    const page = await bodyOf<{ data: RouteRow[]; pagination: Pagination }>(first);
    expect(page.data.map((row) => row.routeId)).toEqual(['bus-23', 'jeep-t1', 'uv-c85']);
    expect(page.pagination).toEqual({ limit: 100, next_cursor: null, total: 3 });

    const second = await get('/api/v1/routes?limit=2');
    const secondBody = await bodyOf<{ data: RouteRow[]; pagination: Pagination }>(second);
    expect(secondBody.data.map((row) => row.routeId)).toEqual(['bus-23', 'jeep-t1']);
    expect(secondBody.pagination.next_cursor).toEqual(expect.any(String));

    const third = await get(
      `/api/v1/routes?limit=2&cursor=${secondBody.pagination.next_cursor as string}`,
    );
    const thirdBody = await bodyOf<{ data: RouteRow[]; pagination: Pagination }>(third);
    expect(thirdBody.data.map((row) => row.routeId)).toEqual(['uv-c85']);
    expect(thirdBody.pagination.next_cursor).toBeNull();
  });

  it('filters by mode and a case-insensitive name/code substring', async () => {
    await putArtifacts();
    const bus = await bodyOf<{ data: RouteRow[] }>(await get('/api/v1/routes?mode=bus'));
    expect(bus.data.map((row) => row.routeId)).toEqual(['bus-23']);

    const byName = await bodyOf<{ data: RouteRow[]; pagination: Pagination }>(
      await get('/api/v1/routes?q=ALABANG'),
    );
    expect(byName.data.map((row) => row.routeId)).toEqual(['bus-23']);

    const byCode = await bodyOf<{ data: RouteRow[] }>(await get('/api/v1/routes?q=c85'));
    expect(byCode.data.map((row) => row.routeId)).toEqual(['uv-c85']);

    const empty = await bodyOf<{ data: RouteRow[]; pagination: Pagination }>(
      await get('/api/v1/routes?q=nothing-matches'),
    );
    expect(empty.data).toEqual([]);
    expect(empty.pagination.total).toBe(0);
  });

  it('rejects malformed limit and cursor values', async () => {
    await putArtifacts();
    for (const query of ['limit=0', 'limit=abc', 'limit=501', 'cursor=not-a-cursor!']) {
      const response = await get(`/api/v1/routes?${query}`);
      expect(response.status, query).toBe(400);
      const body = await bodyOf<{ error: { code: string } }>(response);
      expect(body.error.code, query).toBe('INVALID_BODY');
    }
  });

  it('answers 503 SERVICE_NOT_READY when the artifact is missing', async () => {
    await putArtifacts({ routes: false });
    const response = await get('/api/v1/routes');
    expect(response.status).toBe(503);
    const body = await bodyOf<{ error: { code: string; message: string } }>(response);
    expect(body.error.code).toBe('SERVICE_NOT_READY');
    expect(body.error.message).toContain('not published');
  });
});

describe('GET /v1/routes/:routeId', () => {
  it('returns one route and 404s an unknown id', async () => {
    await putArtifacts();
    const found = await get('/api/v1/routes/jeep-t1');
    expect(found.status).toBe(200);
    expect(await bodyOf<RouteRow>(found)).toMatchObject({ routeId: 'jeep-t1', mode: 'jeepney' });

    const missing = await get('/api/v1/routes/jeep-nope');
    expect(missing.status).toBe(404);
    const body = await bodyOf<{ error: { code: string } }>(missing);
    expect(body.error.code).toBe('NOT_FOUND');
  });
});

describe('GET /v1/stops', () => {
  it('lists stops by id and filters by name', async () => {
    await putArtifacts();
    const all = await bodyOf<{ data: StopRow[]; pagination: Pagination }>(
      await get('/api/v1/stops'),
    );
    expect(all.data.map((row) => row.id)).toEqual(['s-a', 's-b', 's-c']);
    expect(all.pagination.total).toBe(3);

    const beta = await bodyOf<{ data: StopRow[] }>(await get('/api/v1/stops?q=beta'));
    expect(beta.data.map((row) => row.id)).toEqual(['s-b']);
  });

  it('filters by proximity and sorts nearest first with distance_m', async () => {
    await putArtifacts();
    const response = await get('/api/v1/stops?lat=14.6&lon=121.1&radius=20000');
    expect(response.status).toBe(200);
    const body = await bodyOf<{ data: StopRow[] }>(response);
    expect(body.data.length).toBe(3);
    expect(body.data[0]).toMatchObject({ id: 's-b', distance_m: 0 });
    for (let index = 1; index < body.data.length; index += 1) {
      const previous = body.data[index - 1] as StopRow;
      const current = body.data[index] as StopRow;
      expect(current.distance_m as number).toBeGreaterThanOrEqual(previous.distance_m as number);
    }

    const tight = await bodyOf<{ data: StopRow[] }>(
      await get('/api/v1/stops?lat=14.5&lon=121.0&radius=100'),
    );
    expect(tight.data.map((row) => row.id)).toEqual(['s-a']);
  });

  it('rejects ambiguous or malformed proximity queries', async () => {
    await putArtifacts();
    for (const query of [
      'lat=14.5',
      'lon=121.0',
      'radius=100',
      'q=beta&lat=14.5&lon=121.0',
      'lat=91&lon=121',
      'lat=14.5&lon=181',
      'lat=14.5&lon=121&radius=0',
    ]) {
      const response = await get(`/api/v1/stops?${query}`);
      expect(response.status, query).toBe(400);
      const body = await bodyOf<{ error: { code: string } }>(response);
      expect(body.error.code, query).toBe('INVALID_BODY');
    }
  });

  it('answers 503 when the stops artifact is missing', async () => {
    await putArtifacts({ stops: false });
    const response = await get('/api/v1/stops');
    expect(response.status).toBe(503);
    expect((await bodyOf<{ error: { code: string } }>(response)).error.code).toBe(
      'SERVICE_NOT_READY',
    );
  });
});

describe('GET /v1/fares', () => {
  it('serves the published fare matrix verbatim with revalidation', async () => {
    await putArtifacts();
    const response = await get('/api/v1/fares');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
    expect(await bodyOf<typeof FARES>(response)).toEqual(FARES);

    const etag = response.headers.get('etag') as string;
    const revalidated = await get('/api/v1/fares', { headers: { 'if-none-match': etag } });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe('');
  });

  it('answers 503 when the fares artifact is missing', async () => {
    await putArtifacts({ fares: false });
    const response = await get('/api/v1/fares');
    expect(response.status).toBe(503);
    expect((await bodyOf<{ error: { code: string } }>(response)).error.code).toBe(
      'SERVICE_NOT_READY',
    );
  });
});

describe('GET /v1/exports/*', () => {
  it('streams the JSON exports verbatim', async () => {
    await putArtifacts();
    const routes = await get('/api/v1/exports/routes.json');
    expect(routes.status).toBe(200);
    expect(routes.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await routes.text()).toBe(JSON.stringify(ROUTES));

    const etag = routes.headers.get('etag') as string;
    const revalidated = await get('/api/v1/exports/routes.json', {
      headers: { 'if-none-match': etag },
    });
    expect(revalidated.status).toBe(304);

    const manifest = await get('/api/v1/exports/manifest.json');
    expect(manifest.status).toBe(200);
    expect(await bodyOf<typeof MANIFEST>(manifest)).toEqual(MANIFEST);

    const stops = await get('/api/v1/exports/stops.json');
    expect(stops.status).toBe(200);
    expect(await bodyOf<StopRow[]>(stops)).toHaveLength(3);
  });

  it('streams the GTFS zip with its binary content type', async () => {
    await putArtifacts();
    const response = await get('/api/v1/exports/gtfs.zip');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('content-length')).toBe(String(ZIP_BYTES.length));
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual(
      Array.from(ZIP_BYTES),
    );
  });

  it('answers 503 for a missing export and 404 for an unknown export path', async () => {
    await putArtifacts({ zip: false });
    const missing = await get('/api/v1/exports/gtfs.zip');
    expect(missing.status).toBe(503);
    expect((await bodyOf<{ error: { code: string } }>(missing)).error.code).toBe(
      'SERVICE_NOT_READY',
    );

    const unknown = await get('/api/v1/exports/secret.json');
    expect(unknown.status).toBe(404);
    expect((await bodyOf<{ error: { code: string } }>(unknown)).error.code).toBe('NOT_FOUND');
  });
});

describe('GET /v1/openapi.json', () => {
  it('serves the OpenAPI 3.1 document with CORS and cache headers', async () => {
    const response = await get('/api/v1/openapi.json');
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
    expect(await response.text()).toBe(OPENAPI_JSON);

    const body = await bodyOf<{ openapi: string; paths: Record<string, unknown> }>(
      await get('/api/v1/openapi.json'),
    );
    expect(body.openapi).toBe('3.1.0');
    expect(Object.keys(body.paths)).toContain('/v1/routes');
  });
});

describe('/v1 API keys and rate limits', () => {
  it('raises the advertised limit for a developer and a partner key', async () => {
    await putArtifacts();
    await seedApiKey('key-dev', 'developer', DEVELOPER_KEY);
    await seedApiKey('key-partner', 'partner', PARTNER_KEY);

    const developer = await get('/api/v1/meta', { headers: auth(DEVELOPER_KEY) });
    expect(developer.status).toBe(200);
    expect(developer.headers.get('x-ratelimit-limit')).toBe('600');

    const partner = await get('/api/v1/meta', { headers: auth(PARTNER_KEY) });
    expect(partner.status).toBe(200);
    expect(partner.headers.get('x-ratelimit-limit')).toBe('3000');
  });

  it('rejects an unknown, revoked or malformed key with 401 UNAUTHORIZED', async () => {
    await putArtifacts();
    await seedApiKey('key-revoked', 'developer', DEVELOPER_KEY, '2026-12-01T12:00:00Z');

    for (const [label, header] of [
      ['unknown', auth(UNKNOWN_KEY)],
      ['revoked', auth(DEVELOPER_KEY)],
      ['wrong-scheme', { authorization: 'Basic abc' }],
      ['not-a-biyahey-key', auth('some-other-token')],
    ] as const) {
      const response = await get('/api/v1/meta', { headers: header });
      expect(response.status, label).toBe(401);
      const body = await bodyOf<{ error: { code: string } }>(response);
      expect(body.error.code, label).toBe('UNAUTHORIZED');
    }
  });

  it('answers 429 RATE_LIMITED with Retry-After when the anonymous window is full', async () => {
    await putArtifacts();
    await seedCounter('v1:anonymous:minute', await anonymousSubject(), 120);

    const response = await get('/api/v1/meta', { headers: { 'cf-connecting-ip': IP } });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(response.headers.get('x-ratelimit-limit')).toBe('120');
    expect(response.headers.get('x-ratelimit-remaining')).toBe('0');
    const body = await bodyOf<{ error: { code: string; retryAfterSeconds: number } }>(response);
    expect(body.error.code).toBe('RATE_LIMITED');
    expect(body.error.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('answers 429 when a keyed developer window is full', async () => {
    await putArtifacts();
    await seedApiKey('key-dev', 'developer', DEVELOPER_KEY);
    await seedCounter('v1:key:minute', 'key-dev', 600);

    const response = await get('/api/v1/meta', { headers: auth(DEVELOPER_KEY) });
    expect(response.status).toBe(429);
    expect(response.headers.get('x-ratelimit-limit')).toBe('600');
    expect((await bodyOf<{ error: { code: string } }>(response)).error.code).toBe('RATE_LIMITED');
  });

  it('counts each anonymous request against the window', async () => {
    await putArtifacts();
    const first = await get('/api/v1/meta');
    expect(first.headers.get('x-ratelimit-remaining')).toBe('119');
    const second = await get('/api/v1/meta');
    expect(second.headers.get('x-ratelimit-remaining')).toBe('118');
  });
});
