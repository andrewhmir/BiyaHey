/**
 * Provenance registry route (`GET /api/sources`).
 *
 * A parity port of `services/api/src/routes/sources.ts`: the payload is the
 * provenance registry in canonical order, served byte-identically with a weak
 * `ETag` and the shared registry cache policy. The only change is the digest
 * implementation — Web Crypto instead of `node:crypto`, because the Worker has
 * no Node built-ins.
 *
 * The serialized body and its validator are computed once per isolate: the
 * bundled registry cannot change while the isolate lives, so recomputing them
 * per request would only waste CPU.
 */
import type { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { getProvenanceRegistry } from '../data/bundled.js';

/**
 * Shared HTTP-cache policy for the deploy-static registry GETs
 * (`/api/sources` here, `/api/fares/status` in fares.ts and `/api/routes` in
 * route-index.ts). Identical to the BFF's `REGISTRY_CACHE_CONTROL` so a client
 * cannot tell which service answered.
 */
export const REGISTRY_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';

/**
 * Base64url without padding, per RFC 4648 §5 — the encoding the BFF's
 * `sha256(...).digest('base64url')` produces in Node.
 */
function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * One weak validator for a byte-identical JSON body.
 *
 * Weak (`W/`) because a shared cache or reverse proxy in front of the Worker
 * may compress the same representation; hashing the serialized body keeps the
 * validator stable across requests regardless of framing. Async because the
 * only digest the Worker has is Web Crypto's.
 */
export async function weakEtag(payload: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return `W/"${base64Url(new Uint8Array(digest))}"`;
}

/**
 * RFC 9110 `If-None-Match` check with weak comparison, so an intermediary that
 * forwards `"<hash>"` (or a browser re-sending a list / `*`) still revalidates.
 */
export function ifNoneMatchHits(header: string | string[] | undefined, etag: string): boolean {
  if (header === undefined) return false;
  const candidates = Array.isArray(header) ? header.join(',') : header;
  const opaque = (tag: string): string => tag.trim().replace(/^W\//, '');
  const ours = opaque(etag);
  return candidates.split(',').some((candidate) => {
    const value = candidate.trim();
    return value === '*' || opaque(value) === ours;
  });
}

/** A serialized deploy-static body and the validator that describes it. */
export interface CachedJsonBody {
  payload: string;
  etag: string;
}

let sourcesBody: Promise<CachedJsonBody> | undefined;

/**
 * The registry payload, computed once per isolate.
 *
 * The registry is immutable for the isolate's lifetime, so a single promise is
 * the cache; concurrent first requests share the same digest computation.
 */
function loadSourcesBody(): Promise<CachedJsonBody> {
  sourcesBody ??= (async () => {
    const payload = JSON.stringify([...getProvenanceRegistry().values()]);
    return { payload, etag: await weakEtag(payload) };
  })();
  return sourcesBody;
}

/** Serve the provenance registry in canonical registry order (spec §8.5). */
export function registerSourcesRoutes(app: Hono<AppEnv>): void {
  app.get('/api/sources', async (c) => {
    const { payload, etag } = await loadSourcesBody();
    // A 304 still carries the freshness policy so the cache can extend its life.
    c.header('Cache-Control', REGISTRY_CACHE_CONTROL);
    c.header('ETag', etag);
    if (ifNoneMatchHits(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }
    // A pre-serialized JSON string is sent byte-identically, which is what the
    // ETag above promises.
    return c.body(payload, 200, { 'Content-Type': 'application/json; charset=utf-8' });
  });
}
