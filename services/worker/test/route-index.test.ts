/**
 * `GET /api/routes` from the `EXPORTS` R2 bucket.
 *
 * The Worker cannot read the build directory the BFF uses, so the catalogue
 * comes from R2 under `route-index.json`. These tests run the bundled Worker in
 * Miniflare and exercise the real bucket binding: the same parsing/ETag rules as
 * the BFF, but a missing binding/artifact must degrade to `{ routes: [] }`
 * instead of failing the correction flow.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import { buildApp } from '../src/app.js';
import type { Env } from '../src/env.js';
import { ROUTE_INDEX_KEY, clearRouteIndexCache } from '../src/routes/route-index.js';
import { createTestWorker } from './helpers/worker.js';

const JEEP = {
  routeId: 'jeep-01a',
  code: '01A',
  name: 'A - B',
  mode: 'jeepney' as const,
  endpoints: ['A', 'B'] as [string, string],
};

const UV = {
  routeId: 'uv-01',
  code: 'UV1',
  name: 'C - D',
  mode: 'uv-express' as const,
  endpoints: ['C', 'D'] as [string, string],
};

const CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';

let mf: Miniflare;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ mf, dispose } = await createTestWorker());
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  clearRouteIndexCache();
  const bucket = await mf.getR2Bucket('EXPORTS');
  await bucket.delete(ROUTE_INDEX_KEY);
});

async function putIndex(contents: string): Promise<void> {
  const bucket = await mf.getR2Bucket('EXPORTS');
  await bucket.put(ROUTE_INDEX_KEY, contents);
}

function fetchRoutes(headers: Record<string, string> = {}) {
  return mf.dispatchFetch('http://localhost/api/routes', { headers });
}

describe('GET /api/routes (EXPORTS R2)', () => {
  it('answers an empty catalogue when the artifact is missing', async () => {
    const response = await fetchRoutes();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ routes: [] });
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
    expect(response.headers.get('etag')).toMatch(/^W\/"/);
  });

  it('serves the catalogue and drops rows the picker cannot address', async () => {
    await putIndex(
      JSON.stringify([
        { code: 'X', name: 'Missing id', mode: 'jeepney', endpoints: ['A', 'B'] },
        { routeId: 'bus-01', code: 'B1', name: 'A bus', mode: 'bus', endpoints: ['A', 'B'] },
        JEEP,
        UV,
      ]),
    );
    const response = await fetchRoutes();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await response.json()).toEqual({ routes: [JEEP, UV] });
  });

  it('answers an empty catalogue for malformed JSON', async () => {
    await putIndex('{{{');
    const response = await fetchRoutes();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ routes: [] });
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
  });

  it('turns an out-of-range endpoints pair into null', async () => {
    await putIndex(JSON.stringify([{ ...JEEP, endpoints: ['A'] }]));
    const response = await fetchRoutes();
    expect(await response.json()).toEqual({
      routes: [{ ...JEEP, endpoints: null }],
    });
  });

  it('revalidates with a weak ETag and answers 304', async () => {
    await putIndex(JSON.stringify([JEEP]));
    const first = await fetchRoutes();
    const etag = first.headers.get('etag') as string;
    const body = await first.text();
    expect(etag).toMatch(/^W\/"[A-Za-z0-9_-]{16,}"$/);

    const second = await fetchRoutes();
    expect(await second.text()).toBe(body);
    expect(second.headers.get('etag')).toBe(etag);

    const revalidated = await fetchRoutes({ 'if-none-match': etag });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe('');
    expect(revalidated.headers.get('cache-control')).toBe(CACHE_CONTROL);
    expect(revalidated.headers.get('etag')).toBe(etag);
  });

  it('answers an empty catalogue when the EXPORTS binding is absent', async () => {
    const response = await buildApp().request(
      'http://localhost/api/routes',
      {},
      { ENVIRONMENT: 'development' } as unknown as Env,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ routes: [] });
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
  });
});
