/**
 * D1 fixed-window rate counters (UTC).
 *
 * The Worker increments one row per (bucket, subject, window) and treats the
 * returned count as authoritative. This is the hard backstop under Cloudflare
 * WAF rate rules: it cannot be bypassed by rotating origins because the subject
 * is the peppered IP hash, and it costs one upsert per request rather than a
 * scan over a log.
 *
 * Windows are aligned to UTC boundaries so the Retry-After reported to a client
 * is the exact time the window rolls over:
 *
 *   minute  YYYYMMDDTHHMM   60 s
 *   hour    YYYYMMDDTHH     1 h
 *   day     YYYYMMDD        24 h
 */
import type { D1Database } from '@cloudflare/workers-types';
import { firstRow } from './client.js';

/** The three window sizes the plan's quotas use. */
export type RateWindow = 'minute' | 'hour' | 'day';

/** A window key plus how long a rejected request should wait for the next one. */
export interface FixedWindow {
  /** Deterministic key for the window that `now` falls in. */
  windowKey: string;
  /** Whole seconds until that window rolls over (always >= 1). */
  retryAfterSeconds: number;
}

function pad(value: number, width = 2): string {
  return value.toString().padStart(width, '0');
}

function utcStamp(date: Date, granularity: 'day' | 'hour' | 'minute'): string {
  const year = pad(date.getUTCFullYear(), 4);
  const month = pad(date.getUTCMonth() + 1);
  const day = pad(date.getUTCDate());
  const base = `${year}${month}${day}`;
  if (granularity === 'day') return base;
  const hour = pad(date.getUTCHours());
  if (granularity === 'hour') return `${base}T${hour}`;
  return `${base}T${hour}${pad(date.getUTCMinutes())}`;
}

/** The UTC window containing `now`, and the seconds until it ends. */
export function fixedWindow(now: Date, window: RateWindow): FixedWindow {
  const ms = now.getTime();
  let endMs: number;
  switch (window) {
    case 'minute': {
      const start = Math.floor(ms / 60_000) * 60_000;
      endMs = start + 60_000;
      break;
    }
    case 'hour': {
      const start = Math.floor(ms / 3_600_000) * 3_600_000;
      endMs = start + 3_600_000;
      break;
    }
    case 'day': {
      const start = Math.floor(ms / 86_400_000) * 86_400_000;
      endMs = start + 86_400_000;
      break;
    }
  }
  return {
    windowKey: utcStamp(now, window),
    retryAfterSeconds: Math.max(1, Math.ceil((endMs - ms) / 1000)),
  };
}

/**
 * Increment a counter and return its new value.
 *
 * `INSERT .. ON CONFLICT .. DO UPDATE .. RETURNING count` is a single atomic
 * D1 statement, so two requests in the same window cannot both read "limit - 1".
 */
export async function bumpRateCounter(
  db: D1Database,
  bucket: string,
  subject: string,
  windowKey: string,
): Promise<number> {
  const row = await firstRow<{ count: number }>(
    db,
    `INSERT INTO rate_counters (bucket, subject, window_key, count)
     VALUES (?, ?, ?, 1)
     ON CONFLICT (bucket, subject, window_key)
     DO UPDATE SET count = rate_counters.count + 1
     RETURNING count`,
    [bucket, subject, windowKey],
  );
  return row?.count ?? 1;
}
