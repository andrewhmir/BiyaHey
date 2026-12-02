# Testing

How BiyaHey! is verified: the offline unit layers that run on every change, the
live suites that need the compose stack, the Playwright browser flows, the
pipeline's offline pytest suite, and the data gates in CI. The commands below are
the repository's real scripts; run them from the repository root unless a step
says otherwise.

For local setup (ports, env vars, the data build) see
[DEVELOPMENT.md](DEVELOPMENT.md). The app architecture under test is in
[WEB-APP.md](WEB-APP.md).

## Test layers at a glance

| Layer | Tool | Runs in `npm run ci`? | Needs a stack? |
|---|---|---|---|
| Unit / offline | Vitest (node environment) | yes | no |
| Worker (Miniflare) | Vitest + Miniflare + esbuild | yes | no |
| Live integration | Vitest, `integration` tag | no | yes — BFF + MOTIS |
| Browser e2e | Playwright | no | yes — Vite + BFF + MOTIS |
| Platform e2e | Playwright + a Miniflare Worker server | no | no — local Worker |
| Data pipeline | pytest (Python 3.10) | separate licence-gate job | no (committed fixtures) |
| Data validation | `node scripts/validate-data.mjs` | yes | no |
| Fare staleness | `node scripts/check-fares.mjs` | yes | no |
| Docs gate | `node scripts/check-docs.mjs` | yes | no |
| Load audit | `node scripts/perf-audit.mjs` | no | a served build |

`npm run ci` is the offline gate: lint → regenerate the Worker's bundled data →
typecheck → unit tests → data validation → fare staleness → docs. Everything
that needs a server is deliberately manual or belongs to a live-stack job.

## Unit / offline tests

[`vitest.config.ts`](../vitest.config.ts) runs one Node project:

- `environment: 'node'` — there are no DOM tests; the app's browser flows live
  in Playwright.
- Included files: `packages/**/*.test.ts`, `services/**/*.test.ts`,
  `apps/web/src/**/*.test.ts`.
- The `integration` tag marks suites that talk to a running stack over HTTP.
  `npm test` filters them out (`vitest run --tagsFilter=!integration`); run them
  deliberately with `npm run test:integration` once the stack is up.

```bash
npm test                 # offline unit suites
npm run test:integration # integration-tagged suites only (see below)
```

### What the offline suites cover

| Area | Files | Coverage |
|---|---|---|
| Shared package | [`packages/shared/src/fares.test.ts`](../packages/shared/src/fares.test.ts), [`provenance.test.ts`](../packages/shared/src/provenance.test.ts), [`browser-barrel.test.ts`](../packages/shared/src/browser-barrel.test.ts), [`toolchain.test.ts`](../packages/shared/src/toolchain.test.ts) | fare engine and matrix invariants, staleness boundary, provenance loading/attribution, browser-safe barrel boundaries, toolchain sanity |
| BFF | [`services/api/test/app.test.ts`](../services/api/test/app.test.ts) | `/health`, `/sources`, CORS allow-list, fare staleness, HTTP caching of the two registry GETs |
| BFF routes | [`plan.test.ts`](../services/api/test/plan.test.ts), [`search.test.ts`](../services/api/test/search.test.ts), [`route-sketch.test.ts`](../services/api/test/route-sketch.test.ts) | `/plan`, `/search` and `/route-sketch` against recorded MOTIS fixtures, validation, error cases, walk fallback headers, driving→walking→straight sketch degradation |
| BFF mapping | [`map-itinerary.test.ts`](../services/api/test/map-itinerary.test.ts), [`itinerary.test.ts`](../services/api/test/itinerary.test.ts) | MOTIS → DTO mapping, plausibility guard, polyline decoding, stops, fares, preferences, community provenance |
| BFF fallbacks | [`walk-fallback.test.ts`](../services/api/test/walk-fallback.test.ts) | labelled walk synthesis, distance/time limits, headers |
| BFF data | [`community.test.ts`](../services/api/test/community.test.ts), [`curated-data.test.ts`](../services/api/test/curated-data.test.ts), [`contract.test.ts`](../services/api/test/contract.test.ts) | community registry application, curated inventory loading, provenance contract and derived rows |
| BFF plumbing | [`http-json.test.ts`](../services/api/test/http-json.test.ts), [`fare-check.test.ts`](../services/api/test/fare-check.test.ts) | JSON fetch/abort/timeout behaviour over a loopback server; the fare-staleness CLI gate (including its 183/184-day boundary) |
| BFF regression | [`ncr-bulacan-feed-defect.test.ts`](../services/api/test/ncr-bulacan-feed-defect.test.ts) | the recorded NCR → Bulacan corridor case and its feed-defect guards |
| Web library | [`apps/web/src/lib/community.test.ts`](../apps/web/src/lib/community.test.ts), [`apps/web/src/lib/communityStops.test.ts`](../apps/web/src/lib/communityStops.test.ts) | draft validation, YAML generation validated against the real registry schema, GitHub issue URL construction, community-leg detection; the contribute stop list, endpoint autofill, sketch pins and per-step error mapping |

The BFF route tests build the Fastify app with `buildApp()` and call it through
`app.inject()`, so no socket is opened. When MOTIS would be called, the tests
pass a `motisFetch` slot that returns a recorded fixture.

### Fixtures policy

- [`services/api/test/fixtures/`](../services/api/test/fixtures/README.md) holds
  **verbatim** MOTIS response bodies captured from the live NCR build. Do not
  hand-edit a fixture to make a test pass: record a new one with the documented
  request, or change the test to match real behaviour.
- [`services/api/test/golden/routes.json`](../services/api/test/golden/routes.json)
  defines the ten golden acceptance trips. The offline test asserts the fixture
  is complete; the live suite replays it against the running API.
- Tests that need storage or a data directory create a temporary directory
  (`mkdtempSync`) and clean up afterwards, so they never write into the repo.
- The web community test reads the committed registry schema, so a schema change
  fails the builder test instead of drifting.

## Worker tests (Miniflare)

The Cloudflare Worker (`services/worker/`) has its own suite, included in the
root `npm test` run and kept as an explicit CI step so a Miniflare failure is
visible on its own. It is fully offline: no Cloudflare account, no network and
no browser.

```bash
npm test --workspace @biyahey/worker     # the Worker suite only
npx vitest run services/worker/test      # the same files by path
npx tsc -p services/worker --noEmit      # typecheck (also in root typecheck)
```

The harness ([`test/helpers/worker.ts`](../services/worker/test/helpers/worker.ts))
bundles `src/index.ts` with esbuild (same conditions as the deployed Worker),
runs it inside Miniflare with real local D1 and R2 bindings, and applies the
committed migration SQL by splitting it into statements, because D1's `exec()` is
line-based. Two details matter when changing it: the bundle module path must be
absolute (workerd rejects a relative `index.js`), and the compatibility date is
pinned to `2026-08-06` in both `wrangler.toml` and the helper — raise both
together when the toolchain moves.

| Area | Files | Coverage |
|---|---|---|
| App and bindings | `app.test.ts`, `helpers/worker.test.ts` | asset fallback, a D1/R2 round-trip, and the SQL splitter the migrations rely on |
| Data parity | `sources.test.ts`, `fares.test.ts`, `route-index.test.ts` | the same payloads, cache headers and weak ETags as the BFF; `{routes: []}` when R2 has no catalogue |
| Planner proxy | `proxy.test.ts` | forwarded path/query/body/headers, the 9-second timeout, and the `502 ROUTER_UNAVAILABLE` envelope |
| Submissions | `submissions.test.ts`, `submission-schema.test.ts` | stored token hash only, status read and withdraw, quota exhaustion + `Retry-After`, the 24-hour duplicate window, Turnstile and honeypot rejection, blocklist, and schema drift against the committed JSON Schema |
| Photos and media | `photos.test.ts`, `sanitize.test.ts`, `media.test.ts` | magic-byte/dimension checks, extension spoof rejection, EXIF/GPS and PNG/WebP metadata stripping, per-IP and per-submission quotas, `404` for pending media, range/HEAD and `304` |
| Moderation | `access.test.ts`, `admin.test.ts`, `export.test.ts` | missing/expired/wrong-audience JWT, role gates (a moderator cannot issue keys), decision + audit row, export validated as registry YAML with only approved rows |
| Developer API | `v1.test.ts`, `openapi.test.ts` | filters and cursor pagination, neighbour ordering, ETag/`304`, key tiers and revoked keys, rate-limit headers and `429`, `503` when an artifact is absent, OpenAPI 3.1 document coverage |
| Cross-boundary | `platform-flow.test.ts` | one Miniflare instance runs submit → photo → moderate → approve → export → API key → `/v1`, plus the missing-artifact `503` |

Image fixtures are generated in code (tiny valid PNG/JPEG/WebP bytes), so the
suite commits no binary assets.

## Live integration suites

These are Vitest suites tagged `integration`. They are skipped unless the
environment variable they need is set, so a stray local server cannot make CI
depend on it.

```bash
# Start the stack first (data build + compose), then:
API_URL=http://localhost:8787 MOTIS_URL=http://localhost:8080 npm run test:integration
```

| File | Needs | What it asserts |
|---|---|---|
| [`services/api/test/golden.test.ts`](../services/api/test/golden.test.ts) | `API_URL` | the ten golden NCR trips: itineraries exist, fares and sources are present, no implausible transit legs, search queries resolve |
| [`services/api/test/motis-live.test.ts`](../services/api/test/motis-live.test.ts) | `MOTIS_URL` | live router planning and geocoding responses map through the BFF |
| [`services/api/test/ncr-bulacan-live.test.ts`](../services/api/test/ncr-bulacan-live.test.ts) | `MOTIS_URL` | the NCR → Bulacan corridor against the live feed, including the fallback/dropped-leg headers |

The golden suite retargets its departure to the next 08:00 Asia/Manila when the
recorded date would fall outside MOTIS's loaded timetable, so it stays meaningful
on any day. Run a single file with
`npx vitest run services/api/test/golden.test.ts` once `API_URL` is set.

## Browser e2e (Playwright)

The config is [`apps/web/playwright.config.ts`](../apps/web/playwright.config.ts).
It deliberately has **no `webServer` block**: the stack must already be running.

Prerequisites:

- Vite dev server on <http://localhost:5173>;
- BFF on <http://localhost:8787> (and MOTIS on :8080 behind it);
- a completed data build, or `/plan` returns nothing;
- a Playwright browser: `npx playwright install chromium`.

```bash
npx playwright install chromium
npm run e2e --workspace @biyahey/web       # all projects
cd apps/web && npx playwright test e2e/plan.spec.ts   # one spec
cd apps/web && npx playwright test --project=desktop   # one project
```

A machine with a pre-installed browser can point `BIYAHEY_CHROME_PATH` at it;
there is no hardcoded browser path.

Config summary: 45 s per test, 15 s per assertion, one worker
(`fullyParallel: false`), one retry (a transient CDN tile/glyph failure should
not fail the run), list reporter, `trace: 'retain-on-failure'`,
`screenshot: 'only-on-failure'`, video off, base URL `http://localhost:5173`.

| Project | Viewport | Specs |
|---|---|---|
| `mobile` | 390 × 844, DPR 2, touch | `plan.spec.ts`, `a11y.spec.ts`, `pwa.spec.ts`, `contribute.spec.ts` |
| `desktop` | 1440 × 900, DPR 1 | `desktop.spec.ts` |

### What the specs prove

| Spec | Covers |
|---|---|
| [`e2e/plan.spec.ts`](../apps/web/e2e/plan.spec.ts) | the core mobile loop against live data: plan → select a card → trip detail (timeline, fares, real names) → save → saved list → reopen the snapshot → live walkthrough (honest no-live-data banner); plus the `/search` typeahead round-trip to `/plan` |
| [`e2e/a11y.spec.ts`](../apps/web/e2e/a11y.spec.ts) | axe-core scan of `/`, `/search`, `/plan`, `/trip/:id`, `/saved` and `/trip/:id/live` with the `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22a` and `wcag22aa` tags. Critical findings fail the run; all findings are written to a JSON report (default `/tmp/verify/a11y-report.json`, override with `BIYAHEY_A11Y_REPORT`) |
| [`e2e/pwa.spec.ts`](../apps/web/e2e/pwa.spec.ts) | a real production build: manifest link, service-worker registration/activation, precache, saving a trip online, then an offline reload that still renders the shell and the saved snapshot, and `/saved` offline with its badge. Builds `dist/` itself and boots `vite preview` on :4173 plus a CORS-configured BFF on :8788, so both ports must be free |
| [`e2e/desktop.spec.ts`](../apps/web/e2e/desktop.spec.ts) | the 1440 px shell: 400 px sidebar beside the map, header/nav, no horizontal overflow, theme token, and route lines actually painted on the WebGL canvas (selected route colours and endpoint pins are counted in a screenshot before/after selecting another option) |
| [`e2e/contribute.spec.ts`](../apps/web/e2e/contribute.spec.ts) | `/contribute` map-first wizard: live stop typeahead fills the sketch, start/end order is shown, step navigation, live YAML preview, YAML download filename, the correction patch shape (blank fields omitted), that the second stop triggers a `/route-sketch` request whose path is more than a straight joint, and an axe scan. The GitHub navigation itself is not exercised; the URL builder is unit-tested |

The console guard in [`e2e/helpers/app.ts`](../apps/web/e2e/helpers/app.ts)
fails a spec on uncaught page errors and on console errors coming from the app or
BFF origin, while ignoring third-party map-tile and font-host failures.

To regenerate the README screenshots from a running app (dev stack on :5173):

```bash
node apps/web/e2e/screenshots.mjs
```

It writes real captures into `docs/screenshots/`; `BIYAHEY_BASE_URL` changes the
target and `BIYAHEY_CHROMIUM` selects a browser executable.

## Platform e2e (Playwright + Miniflare)

The platform screens are verified offline by a second Playwright config,
[`apps/web/playwright.platform.config.ts`](../apps/web/playwright.platform.config.ts).
It is deliberately separate from the live-stack config: only
`platform.spec.ts` matches, and it starts its own servers so the map/plan specs
can never be pulled in.

- [`scripts/e2e-worker.mjs`](../scripts/e2e-worker.mjs) bundles the real Worker,
  runs it in Miniflare with D1 and both R2 buckets, applies the committed
  migrations, and serves it on `http://127.0.0.1:8788` (`E2E_WORKER_PORT`
  overrides the port). The TCP port is bound only after the migrations, so the
  health check is a real readiness signal.
- Playwright also starts Vite on `:5173` with
  `VITE_API_URL=http://localhost:8788/api`, so the platform client reaches the
  Worker. The Worker's development Access bypass
  (`x-biyahey-dev-email: moderator@example.com`) supplies the moderator identity;
  admin-only checks use `admin@example.com`.

```bash
npx playwright test --config apps/web/playwright.platform.config.ts
```

[`apps/web/e2e/platform.spec.ts`](../apps/web/e2e/platform.spec.ts) proves the
`/developers` documentation, a seeded submission's status page moving from
pending to approved with the data-build note, the moderation queue/detail and the
method-plus-note approval rule, admin API-key listing and revocation, the
unauthorized moderation state, and axe scans of the platform pages. Like the
live-stack suite it is not a CI job — it needs two servers and browsers — so run
it by hand before a release.

## Data pipeline tests (pytest)

The pipeline is Python 3.10+ and is tested offline against committed fixtures.
Its pytest configuration lives in [`pipelines/pyproject.toml`](../pipelines/pyproject.toml)
(`pythonpath = ["."]`, `testpaths = ["tests"]`), so run it from `pipelines/`:

```bash
cd pipelines
python -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m pytest -q
```

The suite never downloads OSM data and never queries a network service: the
inputs are the miniature `.osm` fixtures and the real committed data files under
`pipelines/tests/fixtures/`, `data/routes/`, `data/fares/`, `data/provenance/`
and `data/community/`. [`.github/workflows/licence-gate.yml`](../.github/workflows/licence-gate.yml)
runs the same suite on Python 3.10.

| File | Stage / contract |
|---|---|
| [`test_community.py`](../pipelines/tests/test_community.py) | community submissions: pending/verified/rejected handling, correction application, duplicate and missing-target rejection |
| [`test_api_export.py`](../pipelines/tests/test_api_export.py) | the developer-API artifacts: `api/{routes,stops,fares,manifest}.json` shapes and deterministic order, licence block and feed attribution |
| [`test_coverage.py`](../pipelines/tests/test_coverage.py) | coverage report: inventory routes present in the built feed, missing ids listed for follow-up |
| [`test_fares_gtfs.py`](../pipelines/tests/test_fares_gtfs.py) | fare matrix → GTFS `fare_*` tables; unrepresentable fares reported, never invented |
| [`test_gtfs.py`](../pipelines/tests/test_gtfs.py) | OSM route relations → GTFS core, trip-count arithmetic, dangling members |
| [`test_inventory.py`](../pipelines/tests/test_inventory.py) | curated jeepney/UV inventory honesty: no invented headways or stops |
| [`test_landmarks.py`](../pipelines/tests/test_landmarks.py) | landmark resolver: normalised exact matching, ambiguity reported, unresolved landmarks kept |
| [`test_manifest.py`](../pipelines/tests/test_manifest.py) | provenance manifest and the licence gate: blocked datasets, ODbL notice, inventory attribution |
| [`test_osm.py`](../pipelines/tests/test_osm.py) | bbox extraction and taginfo coverage against committed fixtures |
| [`test_osm_routes.py`](../pipelines/tests/test_osm_routes.py) | national route ingestion: deterministic ids, collisions, stop identity, shape trimming |
| [`test_osm_routes_geometry.py`](../pipelines/tests/test_osm_routes_geometry.py) | route-relation shape stitching regression tests |
| [`test_publish.py`](../pipelines/tests/test_publish.py) | publish stage end-to-end: fixtures → GTFS + build report, conflicts and unresolved landmarks |
| [`test_regions.py`](../pipelines/tests/test_regions.py) | regional split assignment and its honesty properties |

The licence gate is also runnable on its own:

```bash
cd pipelines
.venv/bin/python -m pipeline.cli licence-gate
```

It reads the committed provenance registry and fails if a blocked dataset
appears or a published feed would lose its ODbL/inventory attribution. See
[DATA.md](DATA.md) for the registry and [PIPELINES.md](PIPELINES.md) for the
stage reference.

## Data validation and fare staleness

Two cheap offline gates run in `npm run ci`:

```bash
npm run validate:data   # JSON-Schema validation of every data/** file
npm run check:fares     # LTFRB PUV matrix staleness (183-day rule)
```

- [`scripts/validate-data.mjs`](../scripts/validate-data.mjs) matches each
  `data/**` file to the schema in the sibling `schema/` directory, reports files
  with no schema, and never validates generated `data/build/` or
  `data/snapshots/` output. An empty run is an error, not a pass.
- [`scripts/check-fares.mjs`](../scripts/check-fares.mjs) fails when the fare
  matrix's `effective_from` is more than 183 days before today; pass
  `--today=YYYY-MM-DD` for a deterministic probe (the CLI test uses this to pin
  the 183/184-day boundary).

## CI jobs

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs on every push and
pull request on Node 22:

1. `npm ci`
2. `npm run lint`
3. `npm run worker:data` — regenerate the Worker's bundled data from the
   committed YAML (typecheck and the bundle import it)
4. `npm run typecheck` — shared, BFF, web and Worker
5. `npm test` — offline suites, including the Worker's Miniflare tests
6. `npm test --workspace @biyahey/worker` — the Worker suite as its own step for
   a readable failure
7. `npm run validate:data`
8. `npm run check:fares`
9. `npm run check:docs`
10. `npm run build` — the PWA bundle the Worker's assets binding needs
11. `npm run worker:dry-run` — bundles and validates the Worker config without
    uploading, and lists its bindings

[`.github/workflows/licence-gate.yml`](../.github/workflows/licence-gate.yml)
runs only when `data/**`, `pipelines/**` or the workflow itself changes, on
Python 3.10, from `pipelines/`:

1. install the pinned requirements
2. `python -m pytest -q`
3. `python -m pipeline.cli licence-gate`

The two deployment workflows are manual-only and never part of CI:
[`deploy.yml`](../.github/workflows/deploy.yml) is a `workflow_dispatch` job in a
GitHub Environment with required reviewers, and
[`data-refresh.yml`](../.github/workflows/data-refresh.yml) runs the long data
build on a self-hosted runner and optionally syncs artifacts to R2.

**Not in CI:** the Playwright e2e suites (live stack and platform), the live
Vitest integration suites and the load audit. They need servers or browsers and
are run by hand before a release or on a machine with the stack available. Keep
them green locally; do not make a CI job depend on the network.

## How to write a test

- **Name and place**: unit tests are `*.test.ts` next to the module they cover
  (`packages/shared/src/*.test.ts`, `services/api/test/*.test.ts`,
  `services/worker/test/*.test.ts`, `apps/web/src/**/*.test.ts`). Browser flows
  are `*.spec.ts` under [`apps/web/e2e/`](../apps/web/e2e). Worker tests start a
  Miniflare instance through `createTestWorker()` from
  [`services/worker/test/helpers/worker.ts`](../services/worker/test/helpers/worker.ts)
  and apply the real migration file; they never reach the network.
- **No external network in `npm test`**: stub the seam instead. The BFF tests
  inject recorded MOTIS responses through `buildApp({ motisFetch })`; storage
  tests use temp directories; the loopback HTTP test only listens on localhost.
- **Live suites**: tag the suite `{ tags: ['integration'] }` and skip it unless
  its URL env var is set (`describe.skipIf(process.env.MOTIS_URL === undefined)`).
  Never make an offline test depend on a server being up.
- **Assert behaviour, not snapshots of prose**: derive expected values from the
  fixtures or the domain types. Do not copy numbers from a planning document or
  a screenshot; a test that encodes a stale expectation is worse than no test.
- **Prefer pure functions**: the app's community builder, fare engine and URL
  helpers are pure exports precisely so they can be tested without rendering.
  The map/store and API client are covered indirectly by the BFF tests and the
  browser flows.
- **Fixtures**: add a recorded MOTIS response only through the documented
  request and update
  [`services/api/test/fixtures/README.md`](../services/api/test/fixtures/README.md).
  Do not edit fixtures by hand to make an assertion pass.
- **Pipeline tests**: add an offline test file under `pipelines/tests/`, use the
  committed fixtures (or a `tmp_path` copy of a real data file), and avoid
  `osmium`-free shortcuts that would change the production path.
- **Worker tests**: use the Miniflare harness, generate tiny image fixtures in
  code rather than committing binaries, and assert the documented envelope
  (`code`, `message`, `Retry-After`) rather than prose. A missing artifact is
  `503 SERVICE_NOT_READY`, not a `500`; seed the `EXPORTS` bucket when a test
  needs published data.
- **Run the narrowest thing first**:
  `npx vitest run services/api/test/plan.test.ts`,
  `.venv/bin/python -m pytest tests/test_community.py -q`, or
  `npx playwright test e2e/plan.spec.ts`.

## Manual / acceptance checklist

Before calling a UI change done, walk through these with the stack running:

- **Both locales**: switch the header toggle and check every touched screen in
  Taglish and English — headings, buttons, `aria-label`s, empty/error/loading
  copy. No hardcoded sentence should appear.
- **Accessibility**: keyboard-only pass (skip link, nav, panel handle, tabs,
  dialog-like states); visible focus everywhere; 200 % text zoom at 320 px;
  `prefers-reduced-motion: reduce` respected; colour never the only signal.
- **Core flow**: plan from `/search` → `/plan` → `/trip/:id` → `/trip/:id/live`;
  back/edit links keep the trip; a shared `/plan?...` URL opens the same plan.
- **Saved and offline**: save a trip, reload, then reload again with the network
  cut; the shell and the saved snapshot must render with their honesty labels,
  and `/saved` must show its offline badge.
- **Honesty**: no invented live ETA, no fare without its source and effectivity
  date, walk estimates labelled as estimates, unverified community rows never
  reaching the UI.
- **Platform flow**: submit a route with a photo and an evidence URL, open the
  status link, withdraw or re-submit as the flow allows, then approve it as a
  moderator with a verification method and a note; check that the approved row is
  in the export, that pending/rejected rows are not, and that the status page
  says an approved route waits for the next data build. Also check `/developers`
  and the unauthorized `/moderate` state.
- **PWA**: production build shows the manifest, registers the worker, precaches
  its shell, and installs through the browser's UI.
- **Desktop**: 1440 px shell keeps the 400 px sidebar, the map beside it, and no
  horizontal overflow.

Run `npm run ci` and the relevant Playwright specs before opening a PR.

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `EADDRINUSE` on 5173, 8787, 4173 or 8788 | A stale dev/preview/BFF process. Stop it; the PWA spec insists on free :4173 and :8788 |
| `/plan` shows the error state, `/sources` still loads | MOTIS is down or has not imported the rebuilt feed. `docker compose up -d --force-recreate --wait routing` after a data rebuild |
| Browser console CORS error | The web origin is not in the BFF's `CORS_ORIGINS` (default allows `localhost:5173` and `127.0.0.1:5173`) |
| `npm test` tries to reach HTTP / hangs | An `integration`-tagged suite leaked past the filter; check the `tags` option and rerun `npm test` |
| `npm test` fails on a missing Worker data module | The Worker imports generated bundled data; `pretest` runs `npm run worker:data`, or run it yourself after changing `data/**/*.yaml` |
| Worker tests fail to boot or report a module-path error | Miniflare needs an absolute bundle path and the workerd compatibility date pinned in `wrangler.toml` and `test/helpers/worker.ts` must match |
| A Worker suite returns `503 SERVICE_NOT_READY` unexpectedly | The `EXPORTS`/`MEDIA` R2 binding is absent or the test did not seed the artifact; that status is correct for an unpublished deployment |
| Platform e2e times out on `:8788` | `scripts/e2e-worker.mjs` did not start (port in use or a bundle error); run it alone and set `E2E_WORKER_PORT` if needed |
| Platform e2e sees no moderator identity | The Worker must run with `ENVIRONMENT=development` and the request must carry `x-biyahey-dev-email`, which `scripts/e2e-worker.mjs` supports |
| Live suite silently skips | `API_URL` and/or `MOTIS_URL` are not exported for `npm run test:integration` |
| Golden test fails on a date | The recorded departure fell outside MOTIS's loaded timetable; the suite retargets to the next 08:00 Asia/Manila, so check the feed was actually rebuilt and reloaded |
| Playwright: "browser not found" | `npx playwright install chromium`, or set `BIYAHEY_CHROME_PATH` to an existing executable |
| e2e text assertion fails after a copy change | The specs assert Taglish strings; update the spec together with `copy.ts` (both locales), and prefer role/name selectors where possible |
| `/contribute` axe report has contrast findings but the test passes | The audit fails only on `critical` findings; open the JSON report and fix the `serious` ones as defects |
| A changed `VITE_*` value has no effect | Vite inlines env vars at build/dev-start; restart the dev server or rebuild, and restart the preview server |
| A cold `/trip/:id` link shows "Saved snapshot" | Expected: the plan cache is in memory only; open the trip from the plan or save it first |
| Old build keeps appearing after a rebuild | The service worker is serving its precache. Reload to pick up `autoUpdate`; the dev server itself has no worker |

## Where to read next

- [DEVELOPMENT.md](DEVELOPMENT.md): local stack, ports, env vars, data build and
  the full command table.
- [WEB-APP.md](WEB-APP.md): the app shell, screens, data/map layers and PWA
  behaviour these tests exercise.
- [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md): the community submission workflow
  the `/contribute` tests protect.
- [PERFORMANCE.md](PERFORMANCE.md): the measured load budget and the audit
  harness.
- [`CONTRIBUTING.md`](../CONTRIBUTING.md): commit, copy and accessibility
  conventions.
