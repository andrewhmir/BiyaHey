/**
 * Planner proxy: the four MOTIS-backed routes stay on the VPS Fastify BFF and
 * are forwarded through the Cloudflare Tunnel so the PWA has one API origin.
 *
 * The forwarded surface is deliberately fixed: `/api/plan`, `/api/search`,
 * `/api/route-sketch` and `/api/reverse-geocode` and nothing else. On the VPS
 * the route lives at the same path without the `/api` prefix, which is exactly
 * the BFF's own routing. The response status and its content-type/cache/etag
 * headers are passed through unchanged, because caching and revalidation are
 * part of the BFF contract the PWA already relies on.
 *
 * Failure is always `502 ROUTER_UNAVAILABLE` in the documented envelope: the
 * planner is optional infrastructure, and a client should be able to tell that
 * apart from its own bad request.
 */
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { errorBody } from '../errors.js';

/** Paths this Worker forwards to the VPS planner stack, and no others. */
export const PLANNER_PROXY_PATHS = [
  '/api/plan',
  '/api/search',
  '/api/route-sketch',
  '/api/reverse-geocode',
] as const;

/** How long the planner may take before the Worker answers 502. */
export const PLANNER_PROXY_TIMEOUT_MS = 9_000;

/** Request headers the BFF's planner routes read and the PWA sends. */
const FORWARDED_REQUEST_HEADERS = ['content-type', 'accept', 'if-none-match'] as const;

/** Response headers the BFF sets and the PWA consumes. */
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'cache-control', 'etag'] as const;

/**
 * Shared-secret header the VPS edge checks before letting a request reach the
 * planner. Set only when `ROUTER_SHARED_SECRET` is configured.
 */
export const ROUTER_SECRET_HEADER = 'x-biyahey-router-secret';

const ROUTER_UNAVAILABLE_MESSAGE =
  'The route planner is temporarily unavailable. Please try again in a moment.';

/** Answer 502 in the documented envelope. */
function unavailable(c: Context<AppEnv>): Response {
  return c.json(errorBody('ROUTER_UNAVAILABLE', ROUTER_UNAVAILABLE_MESSAGE), 502);
}

/** Forward one planner request to `${ROUTER_URL}<path without /api>?<query>`. */
async function forwardToPlanner(c: Context<AppEnv>): Promise<Response> {
  const routerUrl = c.env.ROUTER_URL?.trim();
  if (routerUrl === undefined || routerUrl === '') {
    return c.json(
      errorBody(
        'ROUTER_UNAVAILABLE',
        'The route planner is not configured (ROUTER_URL is unset).',
      ),
      502,
    );
  }

  const incoming = new URL(c.req.url);
  // `/api/plan` → `${ROUTER_URL}/plan`; the query string is preserved verbatim.
  const target = `${routerUrl.replace(/\/+$/, '')}${incoming.pathname.replace(/^\/api/, '')}${incoming.search}`;

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = c.req.header(name);
    if (value !== undefined) headers.set(name, value);
  }

  // The Tunnel origin is a public hostname, so the VPS edge rejects any caller
  // that does not carry the Worker's shared secret. Local/dev leaves
  // `ROUTER_SHARED_SECRET` unset, which keeps the request unchanged.
  const routerSecret = c.env.ROUTER_SHARED_SECRET;
  if (routerSecret !== undefined && routerSecret !== '') {
    headers.set(ROUTER_SECRET_HEADER, routerSecret);
  }

  const method = c.req.method;
  const body = method === 'GET' || method === 'HEAD' ? undefined : await c.req.text();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PLANNER_PROXY_TIMEOUT_MS);
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers,
      body,
      signal: controller.signal,
    });
  } catch {
    // Network failure, DNS failure, TLS failure or the 9 s timeout all mean the
    // same thing to the caller: the planner is not reachable right now.
    return unavailable(c);
  } finally {
    clearTimeout(timer);
  }

  const responseHeaders = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) responseHeaders.set(name, value);
  }
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

/** Register the fixed planner proxy surface. Called last by `src/app.ts`. */
export function registerPlannerProxy(app: Hono<AppEnv>): void {
  for (const path of PLANNER_PROXY_PATHS) {
    app.all(path, forwardToPlanner);
  }
}
