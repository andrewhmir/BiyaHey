/**
 * `GET /api/sources` parity with the Fastify BFF.
 *
 * The registry body, its cache headers and its validator are part of the PWA's
 * offline/cache contract, so these tests pin the same behaviour the BFF tests
 * assert (`services/api/test/app.test.ts`): canonical order, byte-stable weak
 * ETag, bodyless 304 with the freshness policy retained, and an exact payload.
 */
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { getProvenance } from '../src/data/bundled.js';
import type { Env } from '../src/env.js';
import { createTestWorker } from './helpers/worker.js';

const env = {
  ENVIRONMENT: 'development',
  PUBLIC_ORIGIN: 'http://localhost:8788',
} as unknown as Env;

const CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';

async function fetchSources(headers: Record<string, string> = {}): Promise<Response> {
  return buildApp().request('http://localhost/api/sources', { headers }, env);
}

describe('GET /api/sources', () => {
  it('serves the provenance registry in canonical order', async () => {
    const response = await fetchSources();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');

    const body = (await response.json()) as { id: string }[];
    expect(body).toHaveLength(11);
    expect(body.map((row) => row.id)).toEqual([
      'osm',
      'osm-wiki-jeepney',
      'ltfrb-fares',
      'rail-fares',
      'mmda-ferry',
      'psgc',
      'photon',
      'openfreemap',
      'motis',
      'crowd-reports',
      'walk-estimate',
    ]);
    // The served rows are the parsed bundle rows, not a re-serialized shadow.
    expect(body).toEqual(getProvenance());
  });

  it('carries the deploy-static cache policy and a weak base64url ETag', async () => {
    const response = await fetchSources();
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
    expect(response.headers.get('etag')).toMatch(/^W\/"[A-Za-z0-9_-]{16,}"$/);
  });

  it('revalidates a cached body with a bodyless 304', async () => {
    const first = await fetchSources();
    const etag = first.headers.get('etag') as string;
    const firstBody = await first.text();

    const second = await fetchSources();
    expect(await second.text()).toBe(firstBody);
    expect(second.headers.get('etag')).toBe(etag);

    const revalidated = await fetchSources({ 'if-none-match': etag });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe('');
    // A 304 still carries the freshness policy so the cache can extend its life.
    expect(revalidated.headers.get('etag')).toBe(etag);
    expect(revalidated.headers.get('cache-control')).toBe(CACHE_CONTROL);
  });

  it('matches RFC 9110 weak comparison for lists, strong spellings and *', async () => {
    const first = await fetchSources();
    const etag = first.headers.get('etag') as string;
    for (const header of [etag.replace(/^W\//, ''), `W/"not-it", ${etag}`, '*']) {
      const response = await fetchSources({ 'if-none-match': header });
      expect(response.status, header).toBe(304);
    }
  });

  it('resends the full body when the validator does not match', async () => {
    const first = await fetchSources();
    const body = await first.text();

    const mismatch = await fetchSources({ 'if-none-match': 'W/"a-different-registry"' });
    expect(mismatch.status).toBe(200);
    expect(await mismatch.text()).toBe(body);
  });
});

describe('GET /api/sources in the Worker runtime (Miniflare)', () => {
  it('serves the bundled registry without a filesystem', async () => {
    const { mf, dispose } = await createTestWorker();
    try {
      const response = await mf.dispatchFetch('http://localhost/api/sources');
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
      expect(response.headers.get('etag')).toMatch(/^W\/"/);
      const body = (await response.json()) as { id: string }[];
      expect(body).toHaveLength(11);
      expect(body[0]?.id).toBe('osm');
    } finally {
      await dispose();
    }
  });
});
