/**
 * Contribution route catalogue (`GET /api/routes`), served from R2.
 *
 * A port of `services/api/src/routes/route-index.ts`. The BFF reads the build's
 * `data/build/route-index.json` from disk; the Worker reads the same payload
 * from the `EXPORTS` R2 bucket under the key `route-index.json`, where the data
 * pipeline publishes it.
 *
 * The endpoint never fails for data reasons. A deployment whose build predates
 * the catalogue (or a local run with no `EXPORTS` binding) answers
 * `{routes: []}` with the usual cache headers, and the correction picker
 * explains that state instead of the screen breaking.
 */
import type { Hono } from 'hono';
import type { RouteIndexEntryDto, RouteIndexResponse } from '@biyahey/shared';
import type { AppEnv } from '../env.js';
import { REGISTRY_CACHE_CONTROL, ifNoneMatchHits, weakEtag } from './sources.js';

/** R2 key the data pipeline publishes the catalogue under. */
export const ROUTE_INDEX_KEY = 'route-index.json';

/** One isolate-lifetime cache entry, keyed by the R2 object's identity. */
interface CachedIndex {
  key: string;
  payload: string;
  etag: Promise<string>;
}

const cache = new Map<string, CachedIndex>();

/** A parsed catalogue row, or `null` when the file's row does not match. */
function asEntry(value: unknown): RouteIndexEntryDto | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const mode = row.mode;
  // Only the two arms the correction flow can address are served, matching the
  // BFF: a bus row is not correctable through this catalogue (`bus` stays in the
  // shared DTO for forward compatibility, not as an accepted row here).
  if (mode !== 'jeepney' && mode !== 'uv-express') return null;
  if (typeof row.routeId !== 'string' || row.routeId.length === 0) return null;
  if (typeof row.code !== 'string') return null;
  if (typeof row.name !== 'string') return null;
  const endpoints = row.endpoints;
  const pair =
    Array.isArray(endpoints) &&
    endpoints.length === 2 &&
    typeof endpoints[0] === 'string' &&
    typeof endpoints[1] === 'string'
      ? ([endpoints[0], endpoints[1]] as [string, string])
      : null;
  return { routeId: row.routeId, code: row.code, name: row.name, mode, endpoints: pair };
}

/** Parse the catalogue text; anything unreadable or malformed is empty. */
function parseIndex(text: string): RouteIndexEntryDto[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Malformed or unreadable: an empty catalog is the honest answer, since the
    // picker has an explanatory state and the add flow still works.
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((row) => {
    const entry = asEntry(row);
    return entry === null ? [] : [entry];
  });
}

/**
 * The catalogue for the current `EXPORTS` object, serialized.
 *
 * An existing object's cache entry is keyed by its ETag + size (content and
 * length identify the bytes), so re-reading a stable artifact is avoided while
 * a re-uploaded catalogue is picked up on the next request. A missing binding
 * or object is not cached, so an artifact that appears mid-isolate is seen.
 */
async function loadIndex(bucket: R2Bucket | undefined): Promise<{
  payload: string;
  etag: Promise<string>;
}> {
  if (bucket === undefined) {
    const payload = JSON.stringify({ routes: [] } satisfies RouteIndexResponse);
    return { payload, etag: weakEtag(payload) };
  }

  let object: R2ObjectBody | null;
  try {
    object = await bucket.get(ROUTE_INDEX_KEY);
  } catch {
    // An R2 outage reads as "no catalogue yet"; the picker still works.
    object = null;
  }
  if (object === null) {
    const payload = JSON.stringify({ routes: [] } satisfies RouteIndexResponse);
    return { payload, etag: weakEtag(payload) };
  }

  const key = `${object.etag}:${object.size}`;
  const hit = cache.get(ROUTE_INDEX_KEY);
  if (hit !== undefined && hit.key === key) return hit;

  const text = await object.text();
  const body: RouteIndexResponse = { routes: parseIndex(text) };
  const payload = JSON.stringify(body);
  const entry: CachedIndex = { key, payload, etag: weakEtag(payload) };
  cache.set(ROUTE_INDEX_KEY, entry);
  return entry;
}

/** Test hook: forget the cached catalogue. */
export function clearRouteIndexCache(): void {
  cache.clear();
}

/** Serve the contribution route catalogue. */
export function registerRouteIndexRoutes(app: Hono<AppEnv>): void {
  app.get('/api/routes', async (c) => {
    const { payload, etag } = await loadIndex(c.env.EXPORTS);
    const etagValue = await etag;
    // A 304 still carries the freshness policy so the cache can extend its life.
    c.header('Cache-Control', REGISTRY_CACHE_CONTROL);
    c.header('ETag', etagValue);
    if (ifNoneMatchHits(c.req.header('if-none-match'), etagValue)) {
      return c.body(null, 304);
    }
    return c.body(payload, 200, { 'Content-Type': 'application/json; charset=utf-8' });
  });
}
