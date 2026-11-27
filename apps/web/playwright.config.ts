import { defineConfig } from '@playwright/test';

/**
 * Browser-driven verification for the BiyaHey! rehaul.
 *
 * The stack must already be up (this config deliberately has no `webServer`):
 *   - Vite dev server  http://localhost:5173  (the `mobile`/`desktop` projects)
 *   - BFF              http://localhost:8787  (live MOTIS on :8080)
 *   - `pwa.spec.ts` builds `dist/` and boots its own `vite preview` (:4173) and
 *     a CORS-configured BFF child (:8788), so it never depends on :5173.
 *
 * By default Playwright uses the browser its own version installed
 * (`npx playwright install chromium`). A machine with a pre-installed browser
 * can point `BIYAHEY_CHROME_PATH` at it; there is no hardcoded dev-image path
 * (issue #18), so a stale cache cannot break the suite on another host.
 */
const CHROME = process.env.BIYAHEY_CHROME_PATH;

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  // External basemap style/tiles come from a CDN; retry a transient CDN blip.
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    launchOptions: CHROME === undefined ? {} : { executablePath: CHROME },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'mobile',
      testMatch: /(plan|a11y|pwa|contribute)\.spec\.ts/,
      use: {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'desktop',
      testMatch: /desktop\.spec\.ts/,
      use: {
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
      },
    },
  ],
});
