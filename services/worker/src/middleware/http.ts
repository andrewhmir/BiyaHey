/**
 * Transport middleware shared by every `/api/*` route.
 *
 * The Worker is the only API origin in production, so CORS is a guard against
 * *other* origins reading platform responses, not something the PWA needs. The
 * allow-list is the public origin plus the Vite dev origin; an unlisted origin
 * gets no `Access-Control-Allow-Origin` header. The public developer API
 * (`/v1`) deliberately overrides this with a read-only wildcard later.
 */
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env.js';

const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/** Headers that make an API response safe to render, even if proxied. */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Frame-Options', 'DENY');
};

/** Compare origins case-insensitively after dropping a trailing slash. */
function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '').toLowerCase();
}

/** Browser origins allowed to read platform responses. */
export function allowedOrigins(publicOrigin: string | undefined): Set<string> {
  const origins = new Set(DEV_ORIGINS.map(normalizeOrigin));
  if (publicOrigin !== undefined && publicOrigin.trim() !== '') {
    origins.add(normalizeOrigin(publicOrigin));
  }
  return origins;
}

/** The read-only developer API is CORS-open; everything else is allow-listed. */
function isDeveloperApi(pathname: string): boolean {
  return pathname === '/api/v1' || pathname.startsWith('/api/v1/');
}

export const corsMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const pathname = new URL(c.req.url).pathname;
  const developerApi = isDeveloperApi(pathname);

  if (developerApi) {
    // `/v1` is a public data API: any origin may read it, and a browser needs
    // the validators and rate-limit headers exposed so it can revalidate with
    // If-None-Match and report the remaining quota.
    c.header('Access-Control-Allow-Origin', '*');
    c.header(
      'Access-Control-Expose-Headers',
      'ETag, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After',
    );
  }

  const origin = c.req.header('origin');
  const allowed = origin !== undefined && allowedOrigins(c.env.PUBLIC_ORIGIN).has(normalizeOrigin(origin));

  if (allowed && !developerApi) {
    c.header('Access-Control-Allow-Origin', origin as string);
    c.header('Vary', 'Origin');
  }

  if (c.req.method === 'OPTIONS') {
    if (developerApi) {
      c.header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'If-None-Match, Accept');
      c.header('Access-Control-Max-Age', '600');
    } else if (allowed) {
      const allowHeaders = ['Content-Type', 'If-None-Match', 'Authorization'];
      // The Access-bypass header exists only for local development and e2e; in
      // a real Access deployment the browser authenticates with the Access
      // cookie and never sends it. Keep production CORS unchanged.
      if ((c.env.ENVIRONMENT ?? 'development') === 'development') {
        allowHeaders.push('x-biyahey-dev-email');
      }
      c.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      c.header('Access-Control-Allow-Headers', allowHeaders.join(', '));
      c.header('Access-Control-Max-Age', '600');
    }
    return c.body(null, 204);
  }

  await next();
};
