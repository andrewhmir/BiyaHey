/**
 * Bindings and per-request variables for the BiyaHey! Worker.
 *
 * Everything but `ASSETS` is optional at the type level so the scaffold (and
 * the local Miniflare tests) can run without a Cloudflare account. A route that
 * needs a binding explains its absence instead of crashing at import time.
 */
export interface Env {
  /** Static PWA bundle (`apps/web/dist`). */
  ASSETS?: Fetcher;

  /** D1 database: submissions, photos, moderation, API keys, rate counters. */
  DB?: D1Database;

  /** R2 bucket for rider photo evidence (private until approved). */
  MEDIA?: R2Bucket;

  /** R2 bucket for published build artifacts (GTFS, route index, exports). */
  EXPORTS?: R2Bucket;

  /** Origin of the VPS planner stack, reached through a Cloudflare Tunnel. */
  ROUTER_URL?: string;

  /**
   * Shared secret sent as `x-biyahey-router-secret` on proxied planner calls so
   * the Tunnel hostname rejects callers that did not come through this Worker.
   * Optional: unset in local development.
   */
  ROUTER_SHARED_SECRET?: string;

  /** Public origin used to build status links and CORS allow-lists. */
  PUBLIC_ORIGIN?: string;

  /** Deployment environment; `development` enables local-only auth bypasses. */
  ENVIRONMENT?: 'development' | 'staging' | 'production';

  /** Turnstile secret key (`siteverify`). */
  TURNSTILE_SECRET?: string;

  /** Cloudflare Access team domain, e.g. `biyahey.cloudflareaccess.com`. */
  CF_ACCESS_TEAM_DOMAIN?: string;

  /** Access application audience tag (`aud` claim). */
  CF_ACCESS_AUD?: string;

  /** Comma-separated emails with the `admin` role. */
  ADMIN_EMAILS?: string;

  /** Comma-separated emails with the `moderator` role. */
  MODERATOR_EMAILS?: string;

  /** Pepper for hashing developer API keys. */
  API_KEY_PEPPER?: string;

  /** Pepper for hashing client IPs before they are stored. */
  IP_HASH_PEPPER?: string;
}

/** Hono context shared by every route in this Worker. */
export interface AppEnv {
  Bindings: Env;
  Variables: {
    requestId: string;
    /** `sha256(ip + pepper)`, set by the request-context middleware. */
    ipHash?: string;
  };
}
