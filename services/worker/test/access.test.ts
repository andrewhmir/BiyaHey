/**
 * Unit tests for Cloudflare Access JWT verification and role mapping.
 *
 * No network: each test generates an RSA key pair, serves it as the team's JWKS
 * through an injected fetch, and signs tokens locally with `jose`. A distinct
 * team domain per test keeps the module's JWKS-resolver cache isolated.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { Env } from '../src/env.js';
import { ApiError } from '../src/errors.js';
import { roleForEmail, verifyAccessJwt } from '../src/middleware/access.js';

const AUDIENCE = 'biyahey-test-audience';
const TEAM_BASE = 'team';

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let publicJwk: Record<string, unknown>;
let domainSeed = 0;

beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  publicJwk = {
    ...(await exportJWK(keys.publicKey)),
    kid: 'test-key',
    alg: 'RS256',
    use: 'sig',
  };
});

/** A unique team domain per test so the JWKS resolver cache never collides. */
function nextTeamDomain(): string {
  domainSeed += 1;
  return `${TEAM_BASE}-${domainSeed}.cloudflareaccess.com`;
}

function testEnv(overrides: Partial<Env> = {}, teamDomain = nextTeamDomain()): Env {
  return {
    ENVIRONMENT: 'production',
    CF_ACCESS_TEAM_DOMAIN: teamDomain,
    CF_ACCESS_AUD: AUDIENCE,
    ADMIN_EMAILS: 'Admin@Example.com',
    MODERATOR_EMAILS: 'mod@example.com',
    ...overrides,
  } as Env;
}

/** A fetch that serves the generated JWKS for any URL. */
function jwksFetch(): ReturnType<typeof vi.fn> {
  return vi.fn(
    async (_input: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
}

function asFetch(mock: ReturnType<typeof vi.fn>): typeof fetch {
  return mock as unknown as typeof fetch;
}

/** Sign an Access-shaped JWT with the test key. */
async function signToken(
  env: Env,
  claims: Record<string, unknown>,
  options: {
    audience?: string;
    issuer?: string;
    expirationTime?: number | string;
    issuedAt?: number;
  } = {},
): Promise<string> {
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuedAt(options.issuedAt ?? Math.floor(Date.now() / 1000))
    .setIssuer(options.issuer ?? `https://${env.CF_ACCESS_TEAM_DOMAIN}`)
    .setAudience(options.audience ?? AUDIENCE)
    .setExpirationTime(options.expirationTime ?? '5m');
  return jwt.sign(keys.privateKey);
}

async function captureApiError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected an ApiError, but the promise resolved');
}

describe('roleForEmail', () => {
  const env = testEnv();

  it('maps admin and moderator lists case-insensitively', () => {
    expect(roleForEmail(env, 'admin@example.com')).toBe('admin');
    expect(roleForEmail(env, 'ADMIN@EXAMPLE.COM')).toBe('admin');
    expect(roleForEmail(env, 'mod@example.com')).toBe('moderator');
  });

  it('returns null for an unlisted, blank or malformed address', () => {
    expect(roleForEmail(env, 'stranger@example.com')).toBeNull();
    expect(roleForEmail(env, '')).toBeNull();
    expect(roleForEmail(env, '   ')).toBeNull();
  });

  it('treats admin as a superset of moderator', () => {
    const adminOnly = testEnv({ ADMIN_EMAILS: 'boss@example.com', MODERATOR_EMAILS: '' });
    expect(roleForEmail(adminOnly, 'boss@example.com')).toBe('admin');
    expect(roleForEmail(adminOnly, 'mod@example.com')).toBeNull();
  });
});

describe('verifyAccessJwt', () => {
  it('resolves an admin identity from a valid token', async () => {
    const env = testEnv();
    const token = await signToken(env, { email: 'admin@example.com' });
    const identity = await verifyAccessJwt(env, token, asFetch(jwksFetch()));
    expect(identity).toEqual({ email: 'admin@example.com', role: 'admin' });
  });

  it('resolves a moderator identity and lowercases the email', async () => {
    const env = testEnv();
    const token = await signToken(env, { email: 'MOD@Example.com' });
    const identity = await verifyAccessJwt(env, token, asFetch(jwksFetch()));
    expect(identity).toEqual({ email: 'mod@example.com', role: 'moderator' });
  });

  it('rejects a missing assertion with 401 UNAUTHORIZED', async () => {
    const env = testEnv();
    const error = await captureApiError(
      verifyAccessJwt(env, undefined, asFetch(jwksFetch())),
    );
    expect(error.status).toBe(401);
    expect(error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a malformed token with 401 UNAUTHORIZED', async () => {
    const env = testEnv();
    const error = await captureApiError(
      verifyAccessJwt(env, 'not-a-jwt', asFetch(jwksFetch())),
    );
    expect(error.status).toBe(401);
    expect(error.code).toBe('UNAUTHORIZED');
  });

  it('rejects an expired token', async () => {
    const env = testEnv();
    const nowSeconds = Math.floor(Date.now() / 1000);
    const token = await signToken(
      env,
      { email: 'admin@example.com' },
      { issuedAt: nowSeconds - 3600, expirationTime: nowSeconds - 60 },
    );
    const error = await captureApiError(
      verifyAccessJwt(env, token, asFetch(jwksFetch())),
    );
    expect(error.status).toBe(401);
    expect(error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a token for another Access application (wrong audience)', async () => {
    const env = testEnv();
    const token = await signToken(env, { email: 'admin@example.com' }, {
      audience: 'some-other-application',
    });
    const error = await captureApiError(
      verifyAccessJwt(env, token, asFetch(jwksFetch())),
    );
    expect(error.status).toBe(401);
    expect(error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a token from a different team domain (wrong issuer)', async () => {
    const env = testEnv();
    const token = await signToken(env, { email: 'admin@example.com' }, {
      issuer: 'https://someone-else.cloudflareaccess.com',
    });
    const error = await captureApiError(
      verifyAccessJwt(env, token, asFetch(jwksFetch())),
    );
    expect(error.status).toBe(401);
  });

  it('rejects an unknown email with 403 FORBIDDEN', async () => {
    const env = testEnv();
    const token = await signToken(env, { email: 'stranger@example.com' });
    const error = await captureApiError(
      verifyAccessJwt(env, token, asFetch(jwksFetch())),
    );
    expect(error.status).toBe(403);
    expect(error.code).toBe('FORBIDDEN');
  });

  it('rejects a token without an email claim', async () => {
    const env = testEnv();
    const token = await signToken(env, { sub: 'no-email-claim' });
    const error = await captureApiError(
      verifyAccessJwt(env, token, asFetch(jwksFetch())),
    );
    expect(error.status).toBe(401);
  });

  it('caches the JWKS between verifications', async () => {
    const env = testEnv();
    const fetchMock = jwksFetch();
    const token = await signToken(env, { email: 'admin@example.com' });

    await verifyAccessJwt(env, token, asFetch(fetchMock));
    await verifyAccessJwt(env, token, asFetch(fetchMock));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails closed with 503 when Access is not configured', async () => {
    const env = testEnv({ CF_ACCESS_AUD: '' });
    const token = await signToken(env, { email: 'admin@example.com' });
    const error = await captureApiError(
      verifyAccessJwt(env, token, asFetch(jwksFetch())),
    );
    expect(error.status).toBe(503);
    expect(error.code).toBe('SERVICE_NOT_READY');
  });
});
