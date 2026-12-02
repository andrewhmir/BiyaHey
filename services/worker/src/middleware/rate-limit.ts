/**
 * D1 fixed-window quotas, expressed as route rules.
 *
 * The plan's table is encoded here so the limits have one home:
 *
 *   submission create  5/hour and 20/day per IP hash
 *   photo upload       30/day per IP hash
 *   status lookup      60/hour per IP hash
 *
 * `/v1` tiers are the developer API workstream's rules; it can reuse
 * {@link consumeRateLimits} with its own list.
 */
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { requireDb } from '../db/client.js';
import { bumpRateCounter, fixedWindow, type RateWindow } from '../db/rate-limit.js';

/** One quota row: a counter bucket, its limit, and the window it resets on. */
export interface RateLimitRule {
  /** Counter namespace, e.g. `submission:create:hourly`. */
  bucket: string;
  /** Maximum allowed in the window. */
  limit: number;
  /** Window granularity (UTC-aligned). */
  window: RateWindow;
}

/** `POST /api/submissions`. */
export const SUBMISSION_CREATE_LIMITS: readonly RateLimitRule[] = [
  { bucket: 'submission:create:hourly', limit: 5, window: 'hour' },
  { bucket: 'submission:create:daily', limit: 20, window: 'day' },
];

/** `GET /api/submissions/:id` (manage-token status lookup). */
export const STATUS_LOOKUP_LIMITS: readonly RateLimitRule[] = [
  { bucket: 'submission:status:hourly', limit: 60, window: 'hour' },
];

/** `POST /api/submissions/:id/photos`. */
export const PHOTO_UPLOAD_LIMITS: readonly RateLimitRule[] = [
  { bucket: 'photo:upload:daily', limit: 30, window: 'day' },
];

/** The optional per-request fields a caller may limit while testing. */
export interface ConsumeOptions {
  /** The bucket subject, normally the peppered IP hash. */
  subject: string;
  /** Clock override (tests only; routes use the real clock). */
  now?: Date;
}

/** A quota decision. */
export type RateLimitOutcome =
  | { allowed: true; count: number }
  | { allowed: false; count: number; retryAfterSeconds: number };

/**
 * Consume one unit from each rule and report the first exhausted one.
 *
 * Rules are checked in order (shortest window first), which gives a client the
 * most useful Retry-After: "wait until the hour rolls over" before "wait until
 * the day rolls over". A rejected attempt still counts against the earlier
 * windows it passed; that matches a fixed-window backstop and never lets a
 * caller probe for free.
 */
export async function consumeRateLimits(
  db: D1Database,
  rules: readonly RateLimitRule[],
  options: ConsumeOptions,
): Promise<RateLimitOutcome> {
  const now = options.now ?? new Date();
  let count = 0;
  for (const rule of rules) {
    const window = fixedWindow(now, rule.window);
    count = await bumpRateCounter(db, rule.bucket, options.subject, window.windowKey);
    if (count > rule.limit) {
      return { allowed: false, count, retryAfterSeconds: window.retryAfterSeconds };
    }
  }
  return { allowed: true, count };
}

/**
 * Enforce the quotas for a request, throwing the documented 429 on exhaustion.
 *
 * The route catches nothing: the shared error handler turns the {@link ApiError}
 * into `{ error: { code: 'RATE_LIMITED', message, retryAfterSeconds } }` plus a
 * `Retry-After` header.
 */
export async function enforceRateLimits(
  c: Context<AppEnv>,
  rules: readonly RateLimitRule[],
  subject: string,
): Promise<void> {
  const db = requireDb(c.env);
  const outcome = await consumeRateLimits(db, rules, { subject });
  if (!outcome.allowed) {
    throw ApiError.rateLimited(
      outcome.retryAfterSeconds,
      'Too many requests; wait for the quota window to reset',
    );
  }
}
