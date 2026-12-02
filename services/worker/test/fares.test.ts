/**
 * Fare routes parity with the Fastify BFF.
 *
 * The engine is `@biyahey/shared`, so the important assertions are the wire
 * ones: identical bodies and statuses for the cases the BFF tests pin, the
 * documented error envelope for client mistakes, and the per-date ETag/cache
 * policy of `/api/fares/status`.
 */
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { Env } from '../src/env.js';

const env = {
  ENVIRONMENT: 'development',
  PUBLIC_ORIGIN: 'http://localhost:8788',
} as unknown as Env;

const CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';

async function quote(payload: unknown): Promise<Response> {
  return buildApp().request(
    'http://localhost/api/fares/quote',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    },
    env,
  );
}

async function status(query = '', headers: Record<string, string> = {}): Promise<Response> {
  return buildApp().request(`http://localhost/api/fares/status${query}`, { headers }, env);
}

describe('POST /api/fares/quote', () => {
  it('quotes a jeepney fare', async () => {
    const response = await quote({ mode: 'jeepney', distanceKm: 10 });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      amount: 26,
      currency: 'PHP',
      source_id: 'ltfrb-fares',
      effective_from: '2026-09-28',
    });
  });

  it('quotes a p2p fare from the operator route fare', async () => {
    const response = await quote({ mode: 'p2p', distanceKm: 12, routeFare: 100 });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      amount: 115,
      currency: 'PHP',
      source_id: 'ltfrb-fares',
    });
  });

  it('accepts a p2p free ride without a route fare', async () => {
    const response = await quote({ mode: 'p2p', distanceKm: 12, freeRideOverride: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      amount: 0,
      currency: 'PHP',
      confidence: 'estimated',
    });
  });

  it('rejects a p2p quote without a route fare unless it is a free ride', async () => {
    for (const freeRideOverride of [undefined, false]) {
      const response = await quote({ mode: 'p2p', distanceKm: 12, freeRideOverride });
      expect(response.status, String(freeRideOverride)).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'INVALID_BODY',
      );
    }
  });

  it('rejects an unknown mode with 400 INVALID_MODE', async () => {
    for (const mode of ['hovercraft', 'toString']) {
      const response = await quote({ mode, distanceKm: 1 });
      expect(response.status, mode).toBe(400);
      expect(await response.json(), mode).toEqual({
        error: { code: 'INVALID_MODE', message: `Unknown fare mode: ${mode}` },
      });
    }
  });

  it('rejects a malformed body with 400 INVALID_BODY', async () => {
    for (const payload of [
      { mode: 'jeepney' },
      { mode: 'jeepney', distanceKm: -1 },
      { mode: 'jeepney', distanceKm: '10' },
      {},
    ]) {
      const response = await quote(payload);
      expect(response.status, JSON.stringify(payload)).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'INVALID_BODY',
      );
    }
  });

  it('rejects a body that is not JSON with 400 INVALID_BODY', async () => {
    const response = await quote('{not json');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_BODY' } });
  });

  it('flags a quote as stale after the 183-day window and fresh inside it', async () => {
    const fresh = await quote({ mode: 'jeepney', distanceKm: 10, today: '2026-11-01' });
    expect(fresh.status).toBe(200);
    expect(await fresh.json()).toMatchObject({ effective_from: '2026-09-28', stale: false });

    const stale = await quote({ mode: 'jeepney', distanceKm: 10, today: '2027-04-01' });
    expect(stale.status).toBe(200);
    expect(((await stale.json()) as { stale: boolean }).stale).toBe(true);
  });

  it('rejects an impossible today value instead of rolling it over', async () => {
    for (const today of ['2026-02-30', '2026-13-01', 'yesterday']) {
      const response = await quote({ mode: 'jeepney', distanceKm: 1, today });
      expect(response.status, today).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'INVALID_BODY',
      );
    }
  });
});

describe('GET /api/fares/status', () => {
  it('serves the matrix status with a stale flag and effective date', async () => {
    const fresh = await status('?today=2026-11-01');
    expect(fresh.status).toBe(200);
    expect(fresh.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await fresh.json()).toEqual({
      effective_from: '2026-09-28',
      stale: false,
      stale_after_days: 183,
      checked_on: '2026-11-01',
    });

    const stale = await status('?today=2027-04-01');
    expect(stale.status).toBe(200);
    expect(await stale.json()).toMatchObject({ stale: true, checked_on: '2027-04-01' });
  });

  it('rejects an invalid today query with 400 INVALID_BODY', async () => {
    for (const query of ['?today=2026-02-30', '?today=2026-13-01', '?today=yesterday']) {
      const response = await status(query);
      expect(response.status, query).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'INVALID_BODY',
      );
    }
  });

  it('gives each date a weak ETag and a 304 for If-None-Match', async () => {
    const fresh = await status('?today=2026-11-01');
    expect(fresh.headers.get('cache-control')).toBe(CACHE_CONTROL);
    const freshEtag = fresh.headers.get('etag') as string;
    expect(freshEtag).toMatch(/^W\/"[A-Za-z0-9_-]{16,}"$/);

    const same = await status('?today=2026-11-01');
    expect(await same.text()).toBe(await fresh.clone().text());
    expect(same.headers.get('etag')).toBe(freshEtag);

    const revalidated = await status('?today=2026-11-01', { 'if-none-match': freshEtag });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe('');
    expect(revalidated.headers.get('cache-control')).toBe(CACHE_CONTROL);

    // Crossing the staleness boundary changes the body, so the old validator
    // must not 304 the new representation.
    const stale = await status('?today=2027-04-01');
    expect(stale.status).toBe(200);
    expect(stale.headers.get('etag')).not.toBe(freshEtag);
    const mixed = await status('?today=2027-04-01', { 'if-none-match': freshEtag });
    expect(mixed.status).toBe(200);
    expect(await mixed.text()).toBe(await stale.clone().text());
  });
});
