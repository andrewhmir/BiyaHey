/**
 * Thin D1 helpers.
 *
 * There is no ORM: every query is explicit SQL with bound parameters. These
 * wrappers exist so route modules read as `firstRow<T>(db, sql, params)` instead
 * of repeating `db.prepare(sql).bind(...params).first<T>()` and so a missing
 * binding fails with the documented error envelope instead of a runtime 500.
 */
import type { Env } from '../env.js';
import { ApiError } from '../errors.js';

/** A value D1 can bind without ambiguity. */
export type DbValue = string | number | boolean | null;

/** The platform database, or the documented 503 when the binding is absent. */
export function requireDb(env: Env): D1Database {
  if (!env.DB) {
    throw new ApiError(
      503,
      'SERVICE_NOT_READY',
      'The submissions database is not configured on this deployment',
    );
  }
  return env.DB;
}

/** Run a query expected to return at most one row. */
export async function firstRow<T>(
  db: D1Database,
  sql: string,
  params: readonly DbValue[] = [],
): Promise<T | null> {
  return db
    .prepare(sql)
    .bind(...params)
    .first<T>();
}

/** Run a query and return every row. */
export async function allRows<T>(
  db: D1Database,
  sql: string,
  params: readonly DbValue[] = [],
): Promise<T[]> {
  const result = await db
    .prepare(sql)
    .bind(...params)
    .all<T>();
  return result.results ?? [];
}

/** Run a write and return the D1 result (`meta.changes` says how many rows moved). */
export async function runStatement(
  db: D1Database,
  sql: string,
  params: readonly DbValue[] = [],
): Promise<D1Result> {
  return db
    .prepare(sql)
    .bind(...params)
    .run();
}

/** The canonical timestamp format this Worker stores: ISO 8601 UTC. */
export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}
