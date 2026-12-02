/**
 * Turnstile (bot check) for anonymous writes.
 *
 * The browser solves a Turnstile challenge and sends the token with the write.
 * The Worker verifies it with `siteverify`; a failed or missing token is
 * `403 TURNSTILE_FAILED`, never a silent pass.
 *
 * Local development is the one exception the plan allows: when
 * `ENVIRONMENT=development` and no `TURNSTILE_SECRET` is configured, verification
 * is skipped so the PWA works offline. Cloudflare's documented test secrets also
 * behave as documented (no network needed, which keeps the Miniflare suite
 * offline): the always-pass secret is accepted, the always-fail secrets are
 * rejected.
 */
import type { Env } from '../env.js';
import { ApiError } from '../errors.js';

/** Cloudflare's `siteverify` endpoint. */
export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** The documented Turnstile test secrets (https://developers.cloudflare.com/turnstile/troubleshooting/testing/). */
export const TURNSTILE_TEST_SECRETS = {
  /** Always passes. Used by `.dev.vars.example` and the local Miniflare tests. */
  alwaysPass: '1x0000000000000000000000000000000AA',
  /** Always fails. Useful for testing the rejection path without a network call. */
  alwaysFail: '2x0000000000000000000000000000000AA',
  /** Always fails as "already redeemed". */
  alreadyRedeemed: '3x0000000000000000000000000000000AA',
} as const;

/** The subset of bindings the bot check needs. */
export type TurnstileEnv = Pick<Env, 'TURNSTILE_SECRET' | 'ENVIRONMENT'>;

function isDevelopment(env: TurnstileEnv): boolean {
  return (env.ENVIRONMENT ?? 'development') === 'development';
}

/**
 * Whether this deployment enforces the bot check.
 *
 * Development without a secret does not; staging and production always do (a
 * missing secret there fails closed rather than accepting unchecked writes).
 */
export function isTurnstileEnforced(env: TurnstileEnv): boolean {
  return Boolean(env.TURNSTILE_SECRET?.trim()) || !isDevelopment(env);
}

function rejected(): ApiError {
  return new ApiError(403, 'TURNSTILE_FAILED', 'Turnstile verification failed');
}

/** The documented test secrets are public values and must stay dev-only. */
const TEST_SECRET_VALUES: ReadonlySet<string> = new Set(Object.values(TURNSTILE_TEST_SECRETS));

/**
 * Verify a Turnstile token for one request.
 *
 * `fetchImpl` is injectable so the unit tests can assert the `siteverify` form
 * without a network call; routes use the default.
 *
 * @throws {ApiError} 403 `TURNSTILE_FAILED` when the token is missing, the
 *   verification fails, or the deployment is misconfigured outside development.
 */
export async function verifyTurnstile(
  env: TurnstileEnv,
  token: string | undefined,
  remoteIp?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const secret = env.TURNSTILE_SECRET?.trim();

  if (secret === undefined || secret === '') {
    if (isDevelopment(env)) return;
    throw new ApiError(403, 'TURNSTILE_FAILED', 'The bot check is not configured');
  }

  const trimmedToken = token?.trim() ?? '';
  if (trimmedToken === '') {
    throw new ApiError(403, 'TURNSTILE_FAILED', 'A Turnstile token is required');
  }

  // The documented test secrets are public. Accepting one outside development
  // would silently disable the bot check, so a real deployment treats it as a
  // configuration error instead of turning it into a bypass.
  if (TEST_SECRET_VALUES.has(secret)) {
    if (!isDevelopment(env)) {
      throw new ApiError(
        503,
        'SERVICE_NOT_READY',
        'The documented Turnstile test secret must not be used outside development',
      );
    }
    if (secret === TURNSTILE_TEST_SECRETS.alwaysPass) return;
    throw rejected();
  }

  const form = new FormData();
  form.set('secret', secret);
  form.set('response', trimmedToken);
  if (remoteIp !== undefined && remoteIp !== '') form.set('remoteip', remoteIp);

  let response: Response;
  try {
    response = await fetchImpl(SITEVERIFY_URL, { method: 'POST', body: form });
  } catch {
    throw rejected();
  }
  if (!response.ok) throw rejected();

  let outcome: { success?: boolean };
  try {
    outcome = (await response.json()) as { success?: boolean };
  } catch {
    throw rejected();
  }
  if (outcome.success !== true) throw rejected();
}
