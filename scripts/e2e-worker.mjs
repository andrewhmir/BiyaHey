#!/usr/bin/env node
/**
 * A real HTTP server for platform e2e tests (Playwright, curl, manual review).
 *
 * The Worker normally runs on Cloudflare; this script runs the *actual* Worker
 * bundle (`services/worker/src/index.ts`, esbuild-bundled with the same options
 * as the vitest Miniflare harness) inside Miniflare with local D1/R2 storage,
 * applies the committed migrations, and serves it over HTTP so a browser can
 * exercise submissions → photos → moderation → export end to end.
 *
 * Usage (from the repository root):
 *
 *   node scripts/e2e-worker.mjs            # serves http://127.0.0.1:8788
 *   E2E_WORKER_PORT=8789 node scripts/e2e-worker.mjs
 *
 * Then `curl -s http://localhost:8788/api/health` should answer
 * `{"ok":true,"service":"biyahey-worker","environment":"development"}`.
 *
 * Access is the development bypass: send `x-biyahey-dev-email: admin@example.com`
 * (or `moderator@example.com`) on `/api/admin/*` requests. There is no
 * Cloudflare Access, Turnstile or real D1/R2 account involved — submissions skip
 * the bot check because ENVIRONMENT=development has no TURNSTILE_SECRET.
 *
 * Why a Node HTTP bridge instead of a workerd socket: Miniflare v4 removed the
 * old `startServer()` helper, and its `unsafeDirectSockets` option starts
 * accepting requests as soon as workerd boots — *before* this script has applied
 * the migrations, so an early request can see a database without tables (and a
 * Playwright `webServer` health check would pass too soon). The bridge binds the
 * TCP port only after `mf.ready` and the migrations, so the health check is a
 * real readiness signal, and it forwards each request through `mf.dispatchFetch`
 * exactly as the Miniflare test helper does.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { Miniflare } from 'miniflare';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workerRoot = join(repoRoot, 'services', 'worker');
const host = '127.0.0.1';
const port = Number(process.env.E2E_WORKER_PORT ?? 8788);

/** Headers that belong to the TCP hop, not to the Worker request. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/**
 * Split a SQL migration file into single statements.
 *
 * D1's `exec()` is line-based (it treats each line as a statement), so a real
 * migration with header comments or multi-line DDL fails through it. This is the
 * same splitter as `services/worker/test/helpers/worker.ts#splitSqlStatements`;
 * keep the two in step. It handles `--` line comments, block comments,
 * semicolons inside single-quoted strings, and unterminated trailing statements.
 */
function splitSqlStatements(sql) {
  const statements = [];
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

/** The committed migrations, in filename order. */
function migrationFiles() {
  return readdirSync(join(workerRoot, 'migrations'))
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => join(workerRoot, 'migrations', name));
}

/** Bundle the Worker entrypoint exactly like the vitest harness does. */
async function bundleWorker() {
  const result = await esbuild.build({
    entryPoints: [join(workerRoot, 'src', 'index.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    conditions: ['workerd', 'browser'],
    mainFields: ['module', 'main'],
    absWorkingDir: workerRoot,
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

/** Buffer a Node request body (e2e payloads are small; streaming buys nothing). */
async function readRequestBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return chunks.length === 0 ? undefined : Buffer.concat(chunks);
}

/**
 * Build the Worker-facing URL + init for one Node request.
 *
 * Miniflare's `dispatchFetch(input, init)` builds the request with its own
 * bundled `Request`, so `input` must be a URL string and `init` a plain object:
 * passing a Node-global `Request` object fails its `instanceof` check (the two
 * undici realms are different classes).
 */
async function toWorkerRequest(request) {
  const headers = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || HOP_BY_HOP.has(name.toLowerCase())) continue;
    headers[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  // Cloudflare sets this in production; locally it keeps rate-limit keys stable
  // and matches the Miniflare test harness (`127.0.0.1` for every caller).
  if (headers['cf-connecting-ip'] === undefined) {
    headers['cf-connecting-ip'] = request.socket.remoteAddress ?? host;
  }

  const method = request.method ?? 'GET';
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readRequestBody(request);
  return {
    url: `http://${host}:${port}${request.url ?? '/'}`,
    init: { method, headers, body },
  };
}

/** Forward one request through Miniflare and write the response back. */
async function handleRequest(mf, request, response) {
  try {
    const { url, init } = await toWorkerRequest(request);
    const workerResponse = await mf.dispatchFetch(url, init);

    const responseHeaders = {};
    for (const [name, value] of workerResponse.headers) responseHeaders[name] = value;
    response.writeHead(workerResponse.status, responseHeaders);
    const body = Buffer.from(await workerResponse.arrayBuffer());
    response.end(body);
  } catch (error) {
    // A thrown dispatch means the Worker itself crashed (Miniflare turns an
    // uncaught exception into a rejection). Answer with the documented envelope.
    console.error('[e2e-worker] request failed:', error);
    if (!response.headersSent) {
      response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
    }
    response.end(
      JSON.stringify({
        error: { code: 'INTERNAL_ERROR', message: 'The local Worker threw an exception' },
      }),
    );
  }
}

/** Start the local platform server. */
async function main() {
  const script = await bundleWorker();
  const mf = new Miniflare({
    // Absolute module path + modulesRoot: Miniflare names modules relative to
    // modulesRoot, and a relative `path` escapes it (workerd rejects "..").
    modules: [{ type: 'ESModule', path: join(workerRoot, 'index.js'), contents: script }],
    modulesRoot: workerRoot,
    compatibilityDate: '2026-08-06',
    bindings: {
      ENVIRONMENT: 'development',
      PUBLIC_ORIGIN: 'http://localhost:5173',
      ROUTER_URL: 'http://localhost:8787',
      ADMIN_EMAILS: 'admin@example.com',
      MODERATOR_EMAILS: 'moderator@example.com',
    },
    d1Databases: ['DB'],
    r2Buckets: ['MEDIA', 'EXPORTS'],
  });

  // Fresh local databases every run: apply every committed migration *before*
  // the HTTP port is bound, so a readiness probe can never see an empty schema.
  const db = await mf.getD1Database('DB');
  let statements = 0;
  for (const file of migrationFiles()) {
    for (const statement of splitSqlStatements(readFileSync(file, 'utf8'))) {
      await db.prepare(statement).run();
      statements += 1;
    }
  }
  await mf.ready;

  const server = createServer((request, response) => {
    void handleRequest(mf, request, response);
  });
  server.on('error', (error) => {
    console.error(
      `[e2e-worker] could not listen on ${host}:${port}: ${error.message}. ` +
        'Is another server already running? Set E2E_WORKER_PORT to a free port.',
    );
    process.exit(1);
  });
  await new Promise((resolveListen) => server.listen(port, host, resolveListen));

  // Prove the bridge end to end before printing the ready line.
  const health = await fetch(`http://${host}:${port}/api/health`);
  if (!health.ok) throw new Error(`/api/health answered ${health.status}`);
  const body = await health.json();
  console.log(
    `[e2e-worker] ready at http://${host}:${port} ` +
      `(environment=${body.environment}, ${statements} migration statements applied)`,
  );
  console.log(
    '[e2e-worker] admin bypass: x-biyahey-dev-email: admin@example.com | moderator@example.com',
  );

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log('[e2e-worker] shutting down');
    try {
      await new Promise((resolveClose) => server.close(resolveClose));
      await mf.dispose();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

main().catch((error) => {
  console.error('[e2e-worker] failed to start:', error);
  process.exit(1);
});
