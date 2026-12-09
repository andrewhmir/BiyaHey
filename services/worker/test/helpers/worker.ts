/**
 * Miniflare test harness.
 *
 * The repository runs one test runner (vitest 5) and the Cloudflare
 * vitest-pool-workers package currently requires vitest 4, so worker tests use
 * Miniflare directly: esbuild bundles `src/index.ts` into an ES module, and
 * Miniflare executes it with D1/R2 bindings. This also proves the Worker
 * bundles on the host that runs the tests (aarch64 here).
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

const workerRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Options for {@link createTestWorker}. */
export interface TestWorkerOptions {
  /** Extra plain bindings (vars/secrets) for the Worker. */
  vars?: Record<string, string>;
  /** Migration SQL applied to the local D1 database, in order. */
  migrations?: string[];
}

/** Bundled once per test process: esbuild is the expensive part. */
let bundled: Promise<string> | undefined;

/**
 * Split a SQL migration file into single statements.
 *
 * Miniflare's (and Cloudflare's) D1 `exec()` is line-based: it treats each line
 * as a statement, so a real migration file with a header comment or a
 * multi-line `CREATE TABLE` fails with `D1_EXEC_ERROR`. Prepare/run each
 * statement instead. Semicolons inside single-quoted strings, `--` line
 * comments and block comments are handled.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingle = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle) {
      current += ch;
      if (ch === "'") {
        if (next === "'") {
          current += next;
          i += 1;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (ch === '-' && next === '-') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      current += ch;
      continue;
    }
    if (ch === ';') {
      const statement = current.trim();
      if (statement !== '') statements.push(statement);
      current = '';
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail !== '') statements.push(tail);
  return statements;
}


function bundleWorker(): Promise<string> {
  bundled ??= build({
    entryPoints: [resolve(workerRoot, 'src/index.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    conditions: ['workerd', 'browser'],
    mainFields: ['module', 'main'],
    absWorkingDir: workerRoot,
    logLevel: 'silent',
  }).then((result) => result.outputFiles[0].text);
  return bundled;
}

/** Start an isolated Miniflare instance running the Worker. */
export async function createTestWorker(options: TestWorkerOptions = {}): Promise<{
  mf: Miniflare;
  dispose: () => Promise<void>;
}> {
  const script = await bundleWorker();
  const mf = new Miniflare({
    // An absolute module path is required: Miniflare resolves a relative `path`
    // against process.cwd(), so a test run from the repo root would produce
    // `../../index.js`, which workerd rejects as escaping `modulesRoot`.
    modules: [{ type: 'ESModule', path: resolve(workerRoot, 'index.js'), contents: script }],
    modulesRoot: workerRoot,
    compatibilityDate: '2026-08-06',
    bindings: {
      ENVIRONMENT: 'development',
      PUBLIC_ORIGIN: 'http://localhost:8788',
      ROUTER_URL: 'http://localhost:8787',
      ...options.vars,
    },
    d1Databases: ['DB'],
    r2Buckets: ['MEDIA', 'EXPORTS'],
  });

  for (const sql of options.migrations ?? []) {
    const db = await mf.getD1Database('DB');
    for (const statement of splitSqlStatements(sql)) {
      await db.prepare(statement).run();
    }
  }

  return { mf, dispose: () => mf.dispose() };
}
