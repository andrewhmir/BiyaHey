import { defineConfig } from '@playwright/test';

/**
 * Browser coverage for the Cloudflare platform surfaces (`/developers`, the
 * rider status page and the Access-gated `/moderate` console).
 *
 * Deliberately separate from `playwright.config.ts`: those specs run against the
 * live BFF + MOTIS stack on :8787/:8080, while these run offline against a
 * Miniflare Worker on :8788 (`scripts/e2e-worker.mjs`, task-8) and the Vite dev
 * server on :5173. Only `platform.spec.ts` matches, so the map/plan suite can
 * never be pulled into this run.
 *
 * The browser is the machine's Chromium when `BIYAHEY_CHROME_PATH` is set (this
 * host has no Playwright browser cache; see apps/web/README.md).
 */
const CHROME = process.env.BIYAHEY_CHROME_PATH;
const WORKER_ORIGIN = 'http://localhost:8788';
const DEV_ORIGIN = 'http://localhost:5173';

export default defineConfig({
  testDir: './e2e',
  testMatch: /platform\.spec\.ts/,
  timeout: 45_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL: DEV_ORIGIN,
    // Development-only Access bypass; the Worker maps this email to a role.
    // Admin-only checks override it per describe block with admin@example.com.
    extraHTTPHeaders: { 'x-biyahey-dev-email': 'moderator@example.com' },
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    launchOptions: CHROME === undefined ? {} : { executablePath: CHROME },
  },
  webServer: [
    {
      // Miniflare HTTP server with D1 + both R2 buckets and the dev role maps
      // (see scripts/e2e-worker.mjs). Health-gated so the browser never races it.
      command: 'node ../../scripts/e2e-worker.mjs',
      url: `${WORKER_ORIGIN}/api/health`,
      timeout: 90_000,
      reuseExistingServer: true,
    },
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      url: DEV_ORIGIN,
      timeout: 120_000,
      reuseExistingServer: true,
      // The platform client and lib/api.ts both append their paths to this
      // base. Production uses the same-origin `/api`; here the base is the
      // Worker's `/api` root, so every call lands on the Worker's real routes.
      env: { ...(process.env as Record<string, string>), VITE_API_URL: `${WORKER_ORIGIN}/api` },
    },
  ],
});
