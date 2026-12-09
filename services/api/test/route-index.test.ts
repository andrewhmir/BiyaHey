import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RouteIndexResponse } from '@biyahey/shared';
import { buildApp } from '../src/app.js';
import { clearRouteIndexCache } from '../src/routes/route-index.js';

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

let dataDir = '';

beforeEach(() => {
  // The route keeps a process-lifetime cache, so each temporary catalog must
  // start from a clean map rather than colliding with the previous test.
  clearRouteIndexCache();
  dataDir = mkdtempSync(join(tmpdir(), 'biyahey-route-index-'));
  // `buildApp` loads the provenance registry at boot even for this route, and a
  // missing registry is a boot error rather than a degraded catalog.
  mkdirSync(join(dataDir, 'provenance'), { recursive: true });
  writeFileSync(
    join(dataDir, 'provenance', 'sources.yaml'),
    ['sources:', '  - id: "osm"', '    attribution: "Test attribution"', ''].join('\n'),
  );
});

afterEach(() => {
  clearRouteIndexCache();
  rmSync(dataDir, { recursive: true, force: true });
});

function writeIndex(contents: string): void {
  mkdirSync(join(dataDir, 'build'), { recursive: true });
  writeFileSync(join(dataDir, 'build', 'route-index.json'), contents);
}

describe('GET /routes', () => {
  it('test_unknown_file_returns_empty_list', async () => {
    const app = buildApp({ dataDir });

    const res = await app.inject({ method: 'GET', url: '/routes' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ routes: [] });
    expect(res.headers['cache-control']).toBeDefined();
    await app.close();
  });

  it('test_serves_index_verbatim', async () => {
    writeIndex(JSON.stringify([JEEP, UV]));
    const app = buildApp({ dataDir });

    const res = await app.inject({ method: 'GET', url: '/routes' });
    const body = res.json() as RouteIndexResponse;
    expect(res.statusCode).toBe(200);
    expect(body.routes).toEqual([JEEP, UV]);
    await app.close();
  });

  it('test_malformed_json_returns_empty_list', async () => {
    writeIndex('{{{');
    const app = buildApp({ dataDir });

    const res = await app.inject({ method: 'GET', url: '/routes' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ routes: [] });
    expect(res.headers['cache-control']).toBeDefined();
    await app.close();
  });

  it('test_rows_with_bad_shape_are_dropped', async () => {
    writeIndex(
      JSON.stringify([
        { code: 'X', name: 'Missing id', mode: 'jeepney', endpoints: ['A', 'B'] },
        { routeId: 'bus-01', code: 'B1', name: 'A bus', mode: 'bus', endpoints: ['A', 'B'] },
        JEEP,
      ]),
    );
    const app = buildApp({ dataDir });

    const res = await app.inject({ method: 'GET', url: '/routes' });
    const body = res.json() as RouteIndexResponse;
    expect(res.statusCode).toBe(200);
    // A row the picker cannot address or price is dropped, not repaired into a
    // misleading catalog entry; the valid row after it is still served.
    expect(body.routes).toEqual([JEEP]);
    await app.close();
  });

  it('test_etag_revalidates', async () => {
    writeIndex(JSON.stringify([JEEP]));
    const app = buildApp({ dataDir });

    const first = await app.inject({ method: 'GET', url: '/routes' });
    expect(first.statusCode).toBe(200);
    const etag = first.headers.etag;
    expect(etag).toBeDefined();

    const second = await app.inject({
      method: 'GET',
      url: '/routes',
      headers: { 'if-none-match': String(etag) },
    });
    expect(second.statusCode).toBe(304);
    expect(second.body).toBe('');
    await app.close();
  });

  it('test_out_of_range_endpoints_become_null', async () => {
    writeIndex(JSON.stringify([{ ...JEEP, endpoints: ['A'] }]));
    const app = buildApp({ dataDir });

    const res = await app.inject({ method: 'GET', url: '/routes' });
    const body = res.json() as RouteIndexResponse;
    expect(res.statusCode).toBe(200);
    expect(body.routes[0]?.endpoints).toBeNull();
    await app.close();
  });
});
