/**
 * Cloudflare Access authentication for the moderation API.
 *
 * Moderators never have accounts in this app: they sign in through Cloudflare
 * Access in front of `/moderate*` and `/api/admin/*`, and Access forwards a
 * signed JWT in `Cf-Access-Jwt-Assertion`. This module verifies that JWT against
 * the team's JWKS (cached by `jose`), checks the application audience, and maps
 * the verified email to a role from `ADMIN_EMAILS` / `MODERATOR_EMAILS`. A bare
 * email header is never trusted outside `ENVIRONMENT=development`.
 *
 * Roles are hierarchical: `admin` can do everything `moderator` can, plus API
 * key issuance and the registry export.
 */
import type { Context } from 'hono';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import type { AppEnv, Env } from '../env.js';
import { ApiError } from '../errors.js';

/** The two platform roles. There are no rider roles. */
export type AccessRole = 'admin' | 'moderator';

/** A verified moderator identity. */
export interface AccessIdentity {
  email: string;
  role: AccessRole;
}

/** Development-only header that stands in for an Access session. */
export const DEV_EMAIL_HEADER = 'x-biyahey-dev-email';

function isDevelopment(env: Env): boolean {
  return (env.ENVIRONMENT ?? 'development') === 'development';
}

function parseEmailList(value: string | undefined): Set<string> {
  return new Set(
    (value ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email.length > 0),
  );
}

/** The role for an email address, or null when the address is not a moderator. */
export function roleForEmail(env: Env, email: string): AccessRole | null {
  const normalized = email.trim().toLowerCase();
  if (normalized === '') return null;
  if (parseEmailList(env.ADMIN_EMAILS).has(normalized)) return 'admin';
  if (parseEmailList(env.MODERATOR_EMAILS).has(normalized)) return 'moderator';
  return null;
}

/** The team domain without a scheme or trailing slash. */
function accessTeamUrl(env: Env): string {
  const configured = env.CF_ACCESS_TEAM_DOMAIN?.trim();
  if (configured === undefined || configured === '') {
    throw new ApiError(
      503,
      'SERVICE_NOT_READY',
      'Cloudflare Access is not configured on this deployment',
    );
  }
  const host = configured.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return `https://${host}`;
}

/**
 * Remote JWKS per team domain.
 *
 * `jose` caches the fetched keys internally (with cooldown/refresh), so this map
 * only avoids rebuilding the resolver per request. It is keyed by URL so a test
 * can use a distinct team domain to get a fresh resolver.
 */
const jwksResolvers = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function jwksResolver(url: string, fetchImpl: typeof fetch): ReturnType<typeof createRemoteJWKSet> {
  let resolver = jwksResolvers.get(url);
  if (resolver === undefined) {
    resolver = createRemoteJWKSet(new URL(url), { [customFetch]: fetchImpl });
    jwksResolvers.set(url, resolver);
  }
  return resolver;
}

/** Resolve the role for a verified email, or reject with 403. */
function identityForEmail(env: Env, email: string): AccessIdentity {
  const role = roleForEmail(env, email);
  if (role === null) {
    throw ApiError.forbidden('This account is not a BiyaHey moderator');
  }
  return { email: email.trim().toLowerCase(), role };
}

/**
 * Verify a `Cf-Access-Jwt-Assertion` value.
 *
 * `fetchImpl` is injectable so the unit tests can serve a locally generated JWKS
 * without network access; routes use the default.
 *
 * @throws {ApiError} 503 when Access is not configured, 401 when the token is
 *   missing/invalid/expired/wrong-audience, 403 when the email has no role.
 */
export async function verifyAccessJwt(
  env: Env,
  assertion: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<AccessIdentity> {
  if (assertion === undefined || assertion.trim() === '') {
    throw new ApiError(401, 'UNAUTHORIZED', 'A Cloudflare Access session is required');
  }

  const teamUrl = accessTeamUrl(env);
  const audience = env.CF_ACCESS_AUD?.trim();
  if (audience === undefined || audience === '') {
    throw new ApiError(
      503,
      'SERVICE_NOT_READY',
      'Cloudflare Access audience is not configured on this deployment',
    );
  }

  let email: string | undefined;
  try {
    const { payload } = await jwtVerify(
      assertion,
      jwksResolver(`${teamUrl}/cdn-cgi/access/certs`, fetchImpl),
      { issuer: teamUrl, audience, clockTolerance: 0 },
    );
    email = typeof payload.email === 'string' ? payload.email : undefined;
  } catch {
    throw new ApiError(401, 'UNAUTHORIZED', 'Invalid Cloudflare Access token');
  }

  if (email === undefined || email.trim() === '') {
    throw new ApiError(401, 'UNAUTHORIZED', 'The Cloudflare Access token has no email claim');
  }
  return identityForEmail(env, email);
}

/**
 * The identity for a request: a verified Access JWT in staging/production, or
 * the documented development bypass header.
 */
export async function accessIdentity(c: Context<AppEnv>): Promise<AccessIdentity> {
  const devEmail = c.req.header(DEV_EMAIL_HEADER);
  if (isDevelopment(c.env) && devEmail !== undefined && devEmail.trim() !== '') {
    return identityForEmail(c.env, devEmail);
  }
  return verifyAccessJwt(c.env, c.req.header('cf-access-jwt-assertion'));
}

/**
 * Require a role on a route (call it first in every `/api/admin/*` handler).
 *
 * `admin` satisfies a `moderator` requirement; `moderator` does not satisfy an
 * `admin` requirement.
 *
 * @throws {ApiError} 401 when unauthenticated, 403 when the role is insufficient.
 */
export async function requireRole(
  c: Context<AppEnv>,
  minimum: AccessRole,
): Promise<AccessIdentity> {
  const identity = await accessIdentity(c);
  if (minimum === 'admin' && identity.role !== 'admin') {
    throw ApiError.forbidden('Administrator role required');
  }
  return identity;
}
