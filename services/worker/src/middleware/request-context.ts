/**
 * Per-request context: a request id and the peppered client-IP hash.
 *
 * Middleware registers this for the submission routes; other route modules may
 * call {@link ensureRequestContext} directly, which is idempotent. Nothing here
 * stores or logs the raw IP: the hash is `sha256(ip + IP_HASH_PEPPER)`, and the
 * pepper is mandatory outside development.
 */
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env.js';
import { hashIp } from '../db/hash.js';

/** The request context fields stored in Hono's `c.var`. */
export interface RequestContext {
  requestId: string;
  /** `sha256(ip + pepper)`; never the raw address. */
  ipHash: string;
  /** The raw address, kept only in memory for the current request. */
  ip: string | undefined;
}

/**
 * The client address.
 *
 * `CF-Connecting-IP` is authoritative on Cloudflare; the forwarded headers are
 * local-dev fallbacks only (`wrangler dev` sets them through Vite, and a test
 * can set any of the three).
 */
export function clientIp(c: Context<AppEnv>): string | undefined {
  const connecting = c.req.header('cf-connecting-ip');
  if (connecting !== undefined && connecting.trim() !== '') return connecting.trim();

  const forwarded = c.req.header('x-forwarded-for');
  const forwardedFirst = forwarded?.split(',')[0]?.trim();
  if (forwardedFirst !== undefined && forwardedFirst !== '') return forwardedFirst;

  const real = c.req.header('x-real-ip');
  if (real !== undefined && real.trim() !== '') return real.trim();

  return undefined;
}

/**
 * Fill in the request context, reusing anything the middleware already set.
 *
 * A request without any address header (health checks, a misconfigured proxy)
 * hashes the literal `unknown`, so it is still rate-limited as one client rather
 * than crashing the request.
 */
export async function ensureRequestContext(c: Context<AppEnv>): Promise<RequestContext> {
  const existingRequestId = c.get('requestId');
  const requestId = existingRequestId ?? crypto.randomUUID();
  if (existingRequestId === undefined) c.set('requestId', requestId);

  const existingIpHash = c.get('ipHash');
  if (existingIpHash !== undefined) {
    return { requestId, ipHash: existingIpHash, ip: clientIp(c) };
  }

  const ip = clientIp(c);
  const ipHash = await hashIp(c.env, ip ?? 'unknown');
  c.set('ipHash', ipHash);
  return { requestId, ipHash, ip };
}

/** Middleware form: sets the context and echoes the request id for support. */
export const requestContext: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { requestId } = await ensureRequestContext(c);
  c.header('X-Request-Id', requestId);
  await next();
};
