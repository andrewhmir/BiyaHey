import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { RouteIndexEntryDto, RouteIndexResponse } from '@biyahey/shared';
import { REGISTRY_CACHE_CONTROL, ifNoneMatchHits, weakEtag } from './sources.js';

/**
 * `GET /routes` — the contribution route catalog the correction picker searches.
 *
 * The catalog is written by the data build (`pipelines/pipeline/route_index.py`)
 * beside the GTFS zip, because the PWA cannot read a zip and the BFF carries no
 * zip dependency. This route is the only reader, so it is deliberately small:
 * read the file, drop rows that do not match the contract, serve it with the
 * same weak-ETag policy as `/sources`.
 *
 * The endpoint never fails for data reasons. A deployment whose build predates
 * the catalog (or a dev box with no `data/build` at all) answers `{routes: []}`,
 * and the picker explains that state instead of the screen breaking.
 */

/** The catalog file, relative to the repository `data/` directory. */
export const ROUTE_INDEX_PATH = join('build', 'route-index.json');

/** Cache-Control for the catalog: same policy as the other registry GETs. */
export const ROUTE_INDEX_CACHE_CONTROL = REGISTRY_CACHE_CONTROL;

/** One process-lifetime cache entry, keyed by source path + file identity. */
interface CachedIndex {
  key: string;
  payload: string;
  etag: string;
}

const cache = new Map<string, CachedIndex>();

/** A parsed catalog row, or `null` when the file's row does not match. */
function asEntry(value: unknown): RouteIndexEntryDto | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const mode = row.mode;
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

/**
 * The catalog for `dataDir`, serialized, reusing the previous read while the file
 * is unchanged. A read or parse failure is an empty catalog, never a throw.
 */
function loadIndex(dataDir: string): { payload: string; etag: string } {
  const path = join(dataDir, ROUTE_INDEX_PATH);
  let key: string;
  try {
    const stat = statSync(path);
    key = `${path}:${stat.mtimeMs}:${stat.size}`;
  } catch {
    key = `${path}:absent`;
  }
  const hit = cache.get(path);
  if (hit !== undefined && hit.key === key) return hit;

  let routes: RouteIndexEntryDto[] = [];
  if (!key.endsWith(':absent')) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (Array.isArray(parsed)) {
        routes = parsed.flatMap((row) => {
          const entry = asEntry(row);
          return entry === null ? [] : [entry];
        });
      }
    } catch {
      // Malformed or unreadable: an empty catalog is the honest answer, since
      // the picker has an explanatory state and the add flow still works.
      routes = [];
    }
  }

  const body: RouteIndexResponse = { routes };
  const payload = JSON.stringify(body);
  const entry: CachedIndex = { key, payload, etag: weakEtag(payload) };
  cache.set(path, entry);
  return entry;
}

/** Test hook: forget every cached catalog. */
export function clearRouteIndexCache(): void {
  cache.clear();
}

/** Serve the contribution route catalog. */
export function registerRouteIndexRoutes(app: FastifyInstance, dataDir: string): void {
  app.get('/routes', async (request, reply) => {
    const { payload, etag } = loadIndex(dataDir);
    reply.header('cache-control', ROUTE_INDEX_CACHE_CONTROL);
    reply.header('etag', etag);
    if (ifNoneMatchHits(request.headers['if-none-match'], etag)) {
      reply.code(304);
      return;
    }
    reply.type('application/json; charset=utf-8');
    return payload;
  });
}
