/**
 * Public developer data API (`/api/v1/*`).
 *
 * A versioned, read-only surface for the published data: browse endpoints with
 * filtering and cursor pagination, the provenance registry, the fare matrix,
 * bulk artifact downloads and an OpenAPI 3.1 document. Nothing here mutates
 * state; `/v1` never exposes the planner (that stays behind the PWA's proxy).
 *
 * Data comes from the `EXPORTS` R2 bucket, the same artifacts the data build
 * publishes (`gtfs.zip` plus `api/*.json`). A deployment whose artifacts are not
 * uploaded yet answers `503 SERVICE_NOT_READY` with a clear message instead of
 * failing as a 500 — "not built yet" is an expected state, not a bug.
 *
 * Every GET carries a weak `ETag` and `Cache-Control: public, max-age=300`, and
 * answers `If-None-Match` with a bodyless 304. Every response is CORS-readable
 * from any origin (`Access-Control-Allow-Origin: *`) because this is public
 * read-only data; the PWA itself never needs CORS.
 *
 * Access: anonymous callers are rate-limited per peppered IP hash (120/min); a
 * developer API key raises that to 600/min (partner 3000/min). Limits are
 * fixed-window counters in D1 (`src/db/rate-limit.ts`), the hard backstop under
 * Cloudflare's WAF rate rules. `X-RateLimit-Limit/Remaining/Reset` describe the
 * current window; an exhausted caller gets 429 `RATE_LIMITED` + `Retry-After`.
 */
import type { Context, Hono, MiddlewareHandler } from 'hono';
import type { DataSource } from '@biyahey/shared';
import type { AppEnv, Env } from '../env.js';
import { ApiError } from '../errors.js';
import { getBuildId, getProvenanceRegistry } from '../data/bundled.js';
import { firstRow, requireDb } from '../db/client.js';
import { sha256Hex } from '../db/hash.js';
import { bumpRateCounter, fixedWindow } from '../db/rate-limit.js';
import { ensureRequestContext } from '../middleware/request-context.js';
import { OPENAPI_JSON } from '../openapi/document.js';
import { ifNoneMatchHits, weakEtag } from './sources.js';

/** Cache policy for the developer API (deploy-static data revalidated by ETag). */
export const V1_CACHE_CONTROL = 'public, max-age=300';

/** Anonymous requests per minute per IP hash. */
export const V1_ANONYMOUS_LIMIT = 120;

/** Keyed `developer` tier requests per minute. */
export const V1_DEVELOPER_LIMIT = 600;

/** Keyed `partner` tier requests per minute. */
export const V1_PARTNER_LIMIT = 3000;

/** Rows per page when `limit` is absent. */
export const V1_DEFAULT_LIMIT = 100;

/** Largest accepted `limit`. */
export const V1_MAX_LIMIT = 500;

/** Default proximity search radius, in metres. */
export const V1_DEFAULT_RADIUS_M = 500;

/** Largest accepted proximity search radius, in metres. */
export const V1_MAX_RADIUS_M = 50_000;

/** The counter namespaces the fixed windows use. */
export const V1_ANONYMOUS_BUCKET = 'v1:anonymous:minute';
export const V1_KEY_BUCKET = 'v1:key:minute';

/**
 * The documented development fallback for `API_KEY_PEPPER`.
 *
 * Only used when a key is presented, `ENVIRONMENT=development` and no pepper is
 * configured (local Miniflare tests). Staging/production refuse to validate keys
 * without a real pepper rather than hashing with a public constant.
 */
export const DEV_API_KEY_PEPPER = 'biyahey-development-api-key-pepper-not-for-production';

const APPLICATION_JSON = 'application/json; charset=utf-8';

/** Every path `registerV1Routes` registers, for the OpenAPI coverage test. */
export const V1_IMPLEMENTED_ROUTES = [
  { method: 'GET', path: '/api/v1/meta' },
  { method: 'GET', path: '/api/v1/sources' },
  { method: 'GET', path: '/api/v1/routes' },
  { method: 'GET', path: '/api/v1/routes/:routeId' },
  { method: 'GET', path: '/api/v1/stops' },
  { method: 'GET', path: '/api/v1/fares' },
  { method: 'GET', path: '/api/v1/exports/gtfs.zip' },
  { method: 'GET', path: '/api/v1/exports/routes.json' },
  { method: 'GET', path: '/api/v1/exports/stops.json' },
  { method: 'GET', path: '/api/v1/exports/manifest.json' },
  { method: 'GET', path: '/api/v1/openapi.json' },
] as const;

// ---------------------------------------------------------------------------
// artifacts
// ---------------------------------------------------------------------------

/** A published JSON artifact after validation, keeping its original bytes. */
interface JsonArtifact {
  value: unknown;
  text: string;
}

/** A published route-catalogue row (`api/routes.json`). */
export interface RouteArtifactEntry {
  routeId: string;
  code: string;
  name: string;
  mode: string;
  endpoints: [string, string] | null;
}

/** A published stop row (`api/stops.json`). */
export interface StopArtifactEntry {
  id: string;
  name: string;
  lat: number;
  lon: number;
  modes: string[];
}

/** A stop row as returned by a proximity query. */
interface StopWithDistance extends StopArtifactEntry {
  distance_m: number;
}

function serviceNotReady(message: string): ApiError {
  return new ApiError(503, 'SERVICE_NOT_READY', message);
}

/** Read one `EXPORTS` object, mapping "not published yet" to 503. */
async function loadArtifactObject(
  c: Context<AppEnv>,
  key: string,
  label: string,
): Promise<R2ObjectBody> {
  const bucket = c.env.EXPORTS;
  if (bucket === undefined) {
    throw serviceNotReady(
      `${label} is not available on this deployment: the EXPORTS archive is not configured.`,
    );
  }
  let object: R2ObjectBody | null;
  try {
    object = await bucket.get(key);
  } catch {
    object = null;
  }
  if (object === null) {
    throw serviceNotReady(
      `${label} is not published yet. Expected artifact key "${key}" in the EXPORTS archive.`,
    );
  }
  return object;
}

/** Read and parse one JSON artifact, mapping a missing/malformed one to 503. */
async function loadJsonArtifact(
  c: Context<AppEnv>,
  key: string,
  label: string,
): Promise<JsonArtifact> {
  const object = await loadArtifactObject(c, key, label);
  const text = await object.text();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw serviceNotReady(`${label} is not valid JSON (artifact key "${key}").`);
  }
  return { value, text };
}

/** The weak validator for a verbatim R2 object (content-addressed by its ETag). */
function objectEtag(r2Etag: string): string {
  return `W/"${r2Etag.replace(/^W\//i, '').replace(/"/g, '')}"`;
}

/** A prepared JSON body and its validator. */
interface PreparedBody {
  text: string;
  etag: string;
}

/** Serve a prepared JSON body with the API cache/validator policy. */
async function servePreparedJson(
  c: Context<AppEnv>,
  body: Promise<PreparedBody> | PreparedBody,
): Promise<Response> {
  const { text, etag } = await body;
  // A 304 still carries the freshness policy so the cache can extend its life.
  c.header('Cache-Control', V1_CACHE_CONTROL);
  c.header('ETag', etag);
  if (ifNoneMatchHits(c.req.header('if-none-match'), etag)) {
    return c.body(null, 304);
  }
  return c.body(text, 200, { 'Content-Type': APPLICATION_JSON });
}

/** Prepare a JSON body: serialize once, weak-hash once. */
async function prepareJson(value: unknown): Promise<PreparedBody> {
  const text = JSON.stringify(value);
  return { text, etag: await weakEtag(text) };
}

/** Serialize a value and serve it (for small, per-request bodies). */
async function serveJsonValue(c: Context<AppEnv>, value: unknown): Promise<Response> {
  return servePreparedJson(c, prepareJson(value));
}

/** Serve one published artifact verbatim (JSON or binary). */
async function serveExport(
  c: Context<AppEnv>,
  key: string,
  label: string,
  contentType: string,
): Promise<Response> {
  const object = await loadArtifactObject(c, key, label);
  const etag = objectEtag(object.etag);
  c.header('Cache-Control', V1_CACHE_CONTROL);
  c.header('ETag', etag);
  if (ifNoneMatchHits(c.req.header('if-none-match'), etag)) {
    return c.body(null, 304);
  }
  c.header('Content-Type', contentType);
  c.header('Content-Length', String(object.size));
  return c.body(object.body, 200);
}

// ---------------------------------------------------------------------------
// artifact rows
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate one catalogue row; anything the picker could not address is invalid. */
function asRouteEntry(value: unknown): RouteArtifactEntry | null {
  if (!isRecord(value)) return null;
  const { routeId, code, name, mode, endpoints } = value;
  if (typeof routeId !== 'string' || routeId.length === 0) return null;
  if (typeof code !== 'string' || typeof name !== 'string' || typeof mode !== 'string') return null;
  const pair =
    Array.isArray(endpoints) &&
    endpoints.length === 2 &&
    typeof endpoints[0] === 'string' &&
    typeof endpoints[1] === 'string'
      ? ([endpoints[0], endpoints[1]] as [string, string])
      : null;
  // A non-null value that is not a pair is a malformed artifact row, not a row
  // whose endpoints happen to be unpublished: reject it rather than dropping.
  if (endpoints !== null && pair === null) return null;
  return { routeId, code, name, mode, endpoints: pair };
}

/** The route catalogue from `api/routes.json`, sorted by route id. */
function parseRoutesArtifact(value: unknown): RouteArtifactEntry[] {
  if (!Array.isArray(value)) {
    throw serviceNotReady('The routes export is malformed: expected a JSON array of route rows.');
  }
  const entries: RouteArtifactEntry[] = [];
  for (const row of value) {
    const entry = asRouteEntry(row);
    if (entry === null) {
      throw serviceNotReady('The routes export is malformed: a route row does not match the schema.');
    }
    entries.push(entry);
  }
  entries.sort((left, right) => left.routeId.localeCompare(right.routeId));
  return entries;
}

/** Validate one stop row. */
function asStopEntry(value: unknown): StopArtifactEntry | null {
  if (!isRecord(value)) return null;
  const { id, name, lat, lon, modes } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (typeof name !== 'string') return null;
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180) return null;
  if (!Array.isArray(modes) || !modes.every((mode) => typeof mode === 'string')) return null;
  return { id, name, lat, lon, modes: [...modes] as string[] };
}

/** The stop list from `api/stops.json`, sorted by stop id. */
function parseStopsArtifact(value: unknown): StopArtifactEntry[] {
  if (!Array.isArray(value)) {
    throw serviceNotReady('The stops export is malformed: expected a JSON array of stop rows.');
  }
  const entries: StopArtifactEntry[] = [];
  for (const row of value) {
    const entry = asStopEntry(row);
    if (entry === null) {
      throw serviceNotReady('The stops export is malformed: a stop row does not match the schema.');
    }
    entries.push(entry);
  }
  entries.sort((left, right) => left.id.localeCompare(right.id));
  return entries;
}

// ---------------------------------------------------------------------------
// query parsing and pagination
// ---------------------------------------------------------------------------

interface Page<T> {
  data: T[];
  pagination: { limit: number; next_cursor: string | null; total: number };
}

function encodeCursor(offset: number): string {
  return btoa(String(offset)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeCursor(value: string): number {
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const text = atob(padded);
    if (!/^\d+$/.test(text)) throw new Error('not an offset');
    return Number(text);
  } catch {
    throw ApiError.invalidBody('Invalid cursor: use the `next_cursor` value from a previous page.');
  }
}

/** Parse and validate `limit` + `cursor`, then slice a page out of `items`. */
function paginate<T>(c: Context<AppEnv>, items: readonly T[]): Page<T> {
  const rawLimit = c.req.query('limit');
  let limit = V1_DEFAULT_LIMIT;
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit)) {
      throw ApiError.invalidBody('Invalid query parameter limit: expected a positive integer.');
    }
    limit = Number(rawLimit);
    if (limit < 1 || limit > V1_MAX_LIMIT) {
      throw ApiError.invalidBody(
        `Invalid query parameter limit: expected an integer between 1 and ${V1_MAX_LIMIT}.`,
      );
    }
  }

  const rawCursor = c.req.query('cursor');
  const offset = rawCursor === undefined ? 0 : decodeCursor(rawCursor);
  const start = Math.min(offset, items.length);
  const data = items.slice(start, start + limit);
  const next = start + data.length < items.length ? encodeCursor(start + data.length) : null;
  return { data, pagination: { limit, next_cursor: next, total: items.length } };
}

function parseCoordinate(
  raw: string,
  kind: 'lat' | 'lon',
  min: number,
  max: number,
): number {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value) || value < min || value > max) {
    throw ApiError.invalidBody(
      `Invalid query parameter ${kind}: expected a number between ${min} and ${max}.`,
    );
  }
  return value;
}

function parseRadius(raw: string): number {
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < 1 || value > V1_MAX_RADIUS_M) {
    throw ApiError.invalidBody(
      `Invalid query parameter radius: expected an integer between 1 and ${V1_MAX_RADIUS_M}.`,
    );
  }
  return value;
}

/** Great-circle distance in metres between two WGS84 points. */
function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const earthRadius = 6_371_000;
  const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
  const deltaLat = toRadians(lat2 - lat1);
  const deltaLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(deltaLon / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(a)));
}

// ---------------------------------------------------------------------------
// auth and rate limits
// ---------------------------------------------------------------------------

interface ApiIdentity {
  /** Present for keyed requests; absent for anonymous ones. */
  keyId?: string;
  tier?: 'developer' | 'partner';
  limit: number;
}

/** Resolve `Authorization: Bearer bk_live_...`, or anonymous when absent. */
async function resolveIdentity(
  c: Context<AppEnv>,
  db: D1Database,
): Promise<ApiIdentity> {
  const header = c.req.header('authorization');
  if (header === undefined) {
    return { limit: V1_ANONYMOUS_LIMIT };
  }

  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const rawKey = match?.[1]?.trim();
  if (rawKey === undefined || !rawKey.startsWith('bk_live_')) {
    throw ApiError.unauthorized(
      'Invalid API key: expected `Authorization: Bearer bk_live_...`.',
    );
  }

  const pepper = apiKeyPepper(c.env);
  const keyHash = await sha256Hex(`${rawKey}${pepper}`);
  const row = await firstRow<{ id: string; tier: string; revoked_at: string | null }>(
    db,
    'SELECT id, tier, revoked_at FROM api_keys WHERE key_hash = ?',
    [keyHash],
  );
  if (row === null || row.revoked_at !== null) {
    // One message for both: a revoked key must not be distinguishable from a
    // guessed one by its response.
    throw ApiError.unauthorized('Invalid or revoked API key.');
  }
  const tier = row.tier === 'partner' ? 'partner' : 'developer';
  return {
    keyId: row.id,
    tier,
    limit: tier === 'partner' ? V1_PARTNER_LIMIT : V1_DEVELOPER_LIMIT,
  };
}

/** The key pepper, or the documented development fallback. */
function apiKeyPepper(env: Env): string {
  const configured = env.API_KEY_PEPPER?.trim();
  if (configured) return configured;
  if ((env.ENVIRONMENT ?? 'development') === 'development') {
    return DEV_API_KEY_PEPPER;
  }
  throw new ApiError(500, 'INTERNAL_ERROR', 'Server misconfigured: API key pepper is not set');
}

/**
 * Authenticate (when a key is presented), consume one rate-limit unit and
 * expose the `X-RateLimit-*` headers.
 *
 * The counter is consumed before the response is produced, so a rejected request
 * still counts (fixed-window backstop, matching the submission quotas).
 */
const v1RateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const db = requireDb(c.env);
  const identity = await resolveIdentity(c, db);
  const { ipHash } = await ensureRequestContext(c);

  const bucket = identity.keyId === undefined ? V1_ANONYMOUS_BUCKET : V1_KEY_BUCKET;
  const subject = identity.keyId ?? ipHash;
  const window = fixedWindow(new Date(), 'minute');
  const count = await bumpRateCounter(db, bucket, subject, window.windowKey);

  c.header('X-RateLimit-Limit', String(identity.limit));
  c.header('X-RateLimit-Remaining', String(Math.max(0, identity.limit - count)));
  c.header('X-RateLimit-Reset', String(window.retryAfterSeconds));
  if (count > identity.limit) {
    throw ApiError.rateLimited(
      window.retryAfterSeconds,
      'Too many requests; wait for the rate-limit window to reset',
    );
  }

  await next();
};

/** Public read-only data: readable from any origin (GET/HEAD only). */
const v1Cors: MiddlewareHandler<AppEnv> = async (c, next) => {
  try {
    await next();
  } finally {
    if (c.req.method === 'GET' || c.req.method === 'HEAD') {
      c.header('Access-Control-Allow-Origin', '*');
      c.header(
        'Access-Control-Expose-Headers',
        'ETag, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After, Content-Length',
      );
    }
  }
};

// ---------------------------------------------------------------------------
// cached static bodies
// ---------------------------------------------------------------------------

let metaBody: Promise<PreparedBody> | undefined;
let sourcesBody: Promise<PreparedBody> | undefined;
let openApiBody: Promise<PreparedBody> | undefined;

/** `GET /v1/meta`: API + licence + rate-limit metadata, deterministic per build. */
function buildMeta(): Record<string, unknown> {
  const osm = getProvenanceRegistry().get('osm');
  return {
    api: 'biyahey',
    version: '1',
    openapi: '/v1/openapi.json',
    data: { build_id: getBuildId() },
    licences: {
      feed: {
        spdx: 'ODbL-1.0',
        url: 'https://opendatacommons.org/licenses/odbl/1-0/',
      },
      community_submissions: {
        spdx: 'CC0-1.0',
        url: 'https://creativecommons.org/publicdomain/zero/1.0/',
      },
      attribution:
        osm?.attribution ??
        '© OpenStreetMap contributors — data available under the Open Database License (ODbL) 1.0',
    },
    rate_limits: {
      window: 'minute',
      anonymous: V1_ANONYMOUS_LIMIT,
      developer: V1_DEVELOPER_LIMIT,
      partner: V1_PARTNER_LIMIT,
      authentication: 'Optional: Authorization: Bearer bk_live_... (developer/partner tier).',
    },
    endpoints: V1_IMPLEMENTED_ROUTES.map((route) => route.path.replace('/api', '')),
  };
}

function loadMetaBody(): Promise<PreparedBody> {
  metaBody ??= prepareJson(buildMeta());
  return metaBody;
}

function loadSourcesBody(): Promise<PreparedBody> {
  sourcesBody ??= (async () => {
    const rows: DataSource[] = [...getProvenanceRegistry().values()];
    return prepareJson(rows);
  })();
  return sourcesBody;
}

function loadOpenApiBody(): Promise<PreparedBody> {
  openApiBody ??= (async () => ({ text: OPENAPI_JSON, etag: await weakEtag(OPENAPI_JSON) }))();
  return openApiBody;
}

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

/** Register the developer API under `/api/v1/*`. */
export function registerV1Routes(app: Hono<AppEnv>): void {
  app.use('/api/v1/*', v1Cors);
  app.use('/api/v1/*', v1RateLimit);

  app.get('/api/v1/meta', async (c) => servePreparedJson(c, loadMetaBody()));

  app.get('/api/v1/sources', async (c) => servePreparedJson(c, loadSourcesBody()));

  app.get('/api/v1/routes', async (c) => {
    const { value } = await loadJsonArtifact(c, 'api/routes.json', 'The routes export');
    const entries = parseRoutesArtifact(value);

    const mode = c.req.query('mode');
    const rawQuery = c.req.query('q');
    const query = rawQuery?.trim().toLocaleLowerCase() ?? '';
    let filtered = entries;
    if (mode !== undefined && mode !== '') {
      filtered = filtered.filter((entry) => entry.mode === mode);
    }
    if (query !== '') {
      filtered = filtered.filter(
        (entry) =>
          entry.name.toLocaleLowerCase().includes(query) ||
          entry.code.toLocaleLowerCase().includes(query),
      );
    }
    return serveJsonValue(c, paginate(c, filtered));
  });

  app.get('/api/v1/routes/:routeId', async (c) => {
    const { value } = await loadJsonArtifact(c, 'api/routes.json', 'The routes export');
    const entries = parseRoutesArtifact(value);
    const routeId = c.req.param('routeId');
    const entry = entries.find((candidate) => candidate.routeId === routeId);
    if (entry === undefined) {
      throw ApiError.notFound(`Unknown route id: ${routeId}`);
    }
    return serveJsonValue(c, entry);
  });

  app.get('/api/v1/stops', async (c) => {
    const { value } = await loadJsonArtifact(c, 'api/stops.json', 'The stops export');
    const entries = parseStopsArtifact(value);

    const rawQuery = c.req.query('q');
    const query = rawQuery?.trim().toLocaleLowerCase() ?? '';
    const rawLat = c.req.query('lat');
    const rawLon = c.req.query('lon');
    const rawRadius = c.req.query('radius');
    const hasCoordinates = rawLat !== undefined || rawLon !== undefined;

    if (rawRadius !== undefined && !hasCoordinates) {
      throw ApiError.invalidBody('Invalid query parameter radius: lat and lon are required.');
    }
    if (!hasCoordinates) {
      const filtered =
        query === ''
          ? entries
          : entries.filter((entry) => entry.name.toLocaleLowerCase().includes(query));
      return serveJsonValue(c, paginate(c, filtered));
    }
    if (rawLat === undefined || rawLon === undefined) {
      throw ApiError.invalidBody('Invalid query: lat and lon must be provided together.');
    }
    if (query !== '') {
      throw ApiError.invalidBody(
        'Invalid query: use either q or lat/lon/radius, not both.',
      );
    }

    const lat = parseCoordinate(rawLat, 'lat', -90, 90);
    const lon = parseCoordinate(rawLon, 'lon', -180, 180);
    const radius = rawRadius === undefined ? V1_DEFAULT_RADIUS_M : parseRadius(rawRadius);
    const nearby: StopWithDistance[] = [];
    for (const entry of entries) {
      const distance = haversineMeters(lat, lon, entry.lat, entry.lon);
      if (distance <= radius) {
        nearby.push({ ...entry, distance_m: Math.round(distance) });
      }
    }
    nearby.sort(
      (left, right) =>
        left.distance_m - right.distance_m || left.id.localeCompare(right.id),
    );
    return serveJsonValue(c, paginate(c, nearby));
  });

  app.get('/api/v1/fares', async (c) => {
    const { text } = await loadJsonArtifact(c, 'api/fares.json', 'The fares export');
    // Served verbatim (already validated as JSON) so the artifact's own field
    // order and numbers reach developers unchanged.
    return servePreparedJson(c, { text, etag: await weakEtag(text) });
  });

  app.get('/api/v1/exports/gtfs.zip', async (c) =>
    serveExport(c, 'gtfs.zip', 'The GTFS export', 'application/zip'),
  );
  app.get('/api/v1/exports/routes.json', async (c) =>
    serveExport(c, 'api/routes.json', 'The routes export', APPLICATION_JSON),
  );
  app.get('/api/v1/exports/stops.json', async (c) =>
    serveExport(c, 'api/stops.json', 'The stops export', APPLICATION_JSON),
  );
  app.get('/api/v1/exports/manifest.json', async (c) =>
    serveExport(c, 'api/manifest.json', 'The manifest export', APPLICATION_JSON),
  );

  app.get('/api/v1/openapi.json', async (c) => servePreparedJson(c, loadOpenApiBody()));
}
