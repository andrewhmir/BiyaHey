# Development

How to run, build and test BiyaHey! locally. Integration story:
[INTEGRATION.md](INTEGRATION.md); contribution rules: [../CONTRIBUTING.md](../CONTRIBUTING.md);
documentation map: [README.md](README.md). The system-level guides are
[ARCHITECTURE.md](ARCHITECTURE.md), [API.md](API.md), [DATA.md](DATA.md),
[PIPELINES.md](PIPELINES.md), [WEB-APP.md](WEB-APP.md) and
[TESTING.md](TESTING.md).

## Repository layout

```
apps/web/          React 19 + Vite PWA (map shell, screens, theme, PWA manifest)
services/api/      Fastify BFF (TypeScript): fares, provenance, MOTIS adapter
services/worker/   Cloudflare Worker: platform API, media, moderation, /v1, proxy
services/routing/  pinned MOTIS 2.11.4 Docker image + NCR/national configs
packages/shared/   browser-safe DTOs, fare engine, attribution helpers
pipelines/         Python data build: download → osm clip → publish
data/              provenance registry, fare matrices, curated routes, community
                   route submissions (no build output)
infra/             hosted-platform infra: VPS stack, planner gate, tunnel, units
scripts/           dev, data-build, validate-data, check-fares, serve-web, perf-audit,
                   worker-data, r2-sync
docs/              documentation index, architecture/API/data/pipeline/web/testing
                   guides, this page, integration/performance, screenshots
```

`data/build/` and `data/snapshots/` are generated and gitignored — never commit
them. The Worker's bundled data (`services/worker/src/generated/data.json`) and
the gitignored `services/worker/.dev.vars` are generated too.

## Local stack

| Piece | Process | URL | Started by |
|---|---|---|---|
| `routing` (MOTIS 2.11.4) | Docker Compose | <http://localhost:8080> | `docker compose up -d --wait` or `npm run dev` |
| `api` (Fastify BFF) | Docker Compose | <http://localhost:8787> | same |
| `web` (Vite dev server) | host Node | <http://localhost:5173> | `npm run dev --workspace @biyahey/web` |
| `web` (production preview) | host Node | <http://localhost:8099> | `npm run preview:web` (build once) or `npm run preview:web:watch` |
| `worker` (Cloudflare platform) | host Node (`wrangler dev`) | <http://localhost:8788> | `npm run worker:dev` (after `npm run build`) |

The app is **not** a compose service. The browser origin `http://localhost:5173`
is in the BFF's CORS allow-list by default (both `localhost` and `127.0.0.1`
spellings); a deployment must set `CORS_ORIGINS` to its real web origin.
Health checks: `curl http://localhost:8787/health` and
`curl 'http://localhost:8080/api/v1/geocode?text=Cubao'`.

The BFF image copies `services/api/src` and `packages/shared/src` at build
time, so after changing either run
`docker compose build api && docker compose up -d --force-recreate --wait api`
(the running container does not hot-reload). The routing container only needs a
recreate after a data rebuild.

The Vite dev server is for HMR, tests and e2e. **Anything a phone or another machine
opens should use the production preview server** (`scripts/serve-web.mjs`, port
8099): it serves the built PWA with brotli, immutable caching, a same-origin
`/api` proxy and `--watch` rebuilds. On the dev VM the tailnet entrypoints
already point there. Why that matters, the measured numbers and the cache policy
are in [PERFORMANCE.md](PERFORMANCE.md).

## Worker development

The Cloudflare Worker in `services/worker/` is the platform API (submissions,
photos, moderation, developer API) and, in the hosted deployment, the whole app
origin. It runs locally in Miniflare, so no Cloudflare account is needed:

```bash
npm run worker:data     # regenerate src/generated/data.json from data/**/*.yaml
npm run build           # the PWA bundle the Worker's assets binding serves
npm run worker:dev      # wrangler dev on :8788 (reads services/worker/.dev.vars)
npm run worker:dry-run  # bundle and validate the config without deploying
```

- Copy [`services/worker/.dev.vars.example`](../services/worker/.dev.vars.example)
  to `.dev.vars` (gitignored). It carries the development values —
  `ENVIRONMENT=development`, `PUBLIC_ORIGIN=http://localhost:8788`,
  `ROUTER_URL=http://localhost:8787`, the documented always-pass Turnstile test
  secret, and empty Access/pepper values.
- D1 and R2 bindings come from
  [`services/worker/wrangler.toml`](../services/worker/wrangler.toml); the file
  ships with the `[[d1_databases]]` and `[[r2_buckets]]` blocks commented out so
  the scaffold runs without an account. Enable them for local platform work and
  apply the schema with `npx wrangler d1 migrations apply DB --local`; the
  schema itself is
  [`services/worker/migrations/0001_init.sql`](../services/worker/migrations/0001_init.sql).
  The remote command is `npx wrangler d1 migrations apply DB --remote` (see
  [CLOUDFLARE.md](CLOUDFLARE.md)). For a one-command offline platform server
  with D1/R2 already bound and migrated, run `node scripts/e2e-worker.mjs`; the
  Miniflare test harness binds the same resources in-process.
- Development skips the Turnstile check only when `TURNSTILE_SECRET` is unset;
  staging and production fail closed. `/api/admin/*` accepts
  `x-biyahey-dev-email: admin@example.com` (or `moderator@example.com`) locally;
  the header is ignored outside `ENVIRONMENT=development`.
- The four planner paths proxy to `ROUTER_URL` (default the compose BFF on
  `:8787`), so `/plan` still needs the stack. Data, submissions, photos,
  moderation and `/v1` run without Docker when the local bindings are enabled.
  `/api/v1` answers `503 SERVICE_NOT_READY` until the `EXPORTS` R2 bucket has
  artifacts; upload a build with `node scripts/r2-sync.mjs` or seed the bucket
  in a test.
- To point the PWA at the Worker while working on the platform screens, start
  Vite with `VITE_API_URL=http://localhost:8788/api` (the platform e2e config
  does exactly this). The Worker's own suite runs with
  `npm test --workspace @biyahey/worker`.

## Data build

The pipeline is Python 3.10+ and needs a virtualenv (once). `scripts/data-build.mjs`
resolves it itself (`pipelines/.venv/bin/python`; on Windows
`pipelines\.venv\Scripts\python.exe`):

```bash
python -m venv pipelines/.venv
pipelines/.venv/bin/pip install -r pipelines/requirements.txt
```

Then, from the repository root:

```bash
npm run data:build                     # download → NCR clip → publish
npm run data:build -- --skip-download  # reuse the PH extract, re-clip + publish
npm run data:build -- --publish-only   # reuse the NCR clip, rebuild the feed
npm run data:build -- --region ph      # national feed into data/build/gtfs/ph
```

Measured timings on the dev machine (also in `scripts/data-build.mjs`): the
Geofabrik PH download is ~612 MB and network-bound; the NCR clip takes
**~72 minutes**; publish takes **~6 minutes**. The first build is therefore
about 90 minutes — not a per-request cost. MOTIS imports the graph once per
container start; after a rebuild, recreate the router so it re-imports:

```bash
docker compose up -d --force-recreate --wait routing
```

Publish also writes the developer-API artifacts: `data/build/route-index.json`
(for the correction picker) and `data/build/api/{routes,stops,fares,manifest}.json`
(for `/v1`). In the hosted platform, upload them to the R2 `EXPORTS` bucket with
`node scripts/r2-sync.mjs` (`--dry-run` lists the uploads without writing).

## Environment variables

| Variable | Used by | Default | Meaning |
|---|---|---|---|
| `VITE_API_URL` | web (build/dev) | `http://localhost:8787` | API origin, inlined at build time. Use `http://localhost:8788/api` to exercise the Worker locally, or `/api` when the same origin serves both (the preview server and the Cloudflare deployment) |
| `VITE_TURNSTILE_SITE_KEY` | web (build/dev) | unset | Optional Cloudflare Turnstile site key; when set, `/contribute` renders the widget and sends its token with a submission |
| `CORS_ORIGINS` | api | `http://localhost:5173,http://127.0.0.1:5173` | comma-separated browser origins allowed to call the BFF |
| `MOTIS_URL` | api | `http://localhost:8080` | router base URL (compose sets `http://routing:8080`) |
| `BIYAHEY_DATA_DIR` | api | repository `data/` | provenance registry, fares, curated inventory (compose mounts it at `/data`) |
| `PORT` | api | `8787` | BFF listen port |
| `BIYAHEY_ROUTING_CONFIG` | routing (compose) | `/etc/motis/config.yml` | set `/etc/motis/config.ph.yml` to serve the national graph |
| `VITE_COMMUNITY_REPO_URL` | web (build/dev) | `https://github.com/andrewhmir/BiyaHey` | repository whose GitHub issue tracker receives the `/contribute` fallback; set it to your fork on a self-hosted deployment |

### Worker variables and bindings

Non-secret values are vars in [`services/worker/wrangler.toml`](../services/worker/wrangler.toml)
and locally in `services/worker/.dev.vars`; secrets are set with
`wrangler secret put` in a deployed environment. [`CLOUDFLARE.md`](CLOUDFLARE.md)
is the operator runbook for all of them.

| Variable/binding | Type | Development value | Meaning |
|---|---|---|---|
| `ENVIRONMENT` | string | `development` | `development` enables the local Access bypass and the Turnstile skip; staging/production fail closed |
| `PUBLIC_ORIGIN` | string | `http://localhost:8788` | build status links and CORS allow-list |
| `ROUTER_URL` | string | `http://localhost:8787` | VPS planner origin reached through the Tunnel |
| `ROUTER_SHARED_SECRET` | secret | unset | `x-biyahey-router-secret` header value the VPS planner gate checks |
| `TURNSTILE_SECRET` | secret | always-pass test secret | Turnstile `siteverify` secret; unset in development skips the check |
| `CF_ACCESS_TEAM_DOMAIN` | string | unset | Access team domain, JWKS host |
| `CF_ACCESS_AUD` | string | unset | Access application audience |
| `ADMIN_EMAILS` / `MODERATOR_EMAILS` | string | `admin@example.com` / unset | comma-separated role maps (admin can issue keys and export) |
| `API_KEY_PEPPER` | secret | `dev-only-change-me` | pepper for hashing developer API keys |
| `IP_HASH_PEPPER` | secret | `dev-only-change-me` | pepper for hashing client IPs |
| `DB` | D1 binding | local Miniflare D1 | submissions, photos, audit, keys, rate counters, blocklist |
| `MEDIA` / `EXPORTS` | R2 bindings | local Miniflare R2 | evidence photos / published build artifacts |
| `ASSETS` | Fetcher binding | `apps/web/dist` | the PWA bundle (run `npm run build` first) |

Never commit `.dev.vars` or a real secret. The export/`manifest.json` licence
block and the Access roles are configuration, not code.

## Checks

| Command | Needs the stack? | What it covers |
|---|---|---|
| `npm run lint` | no | ESLint |
| `npm run typecheck` | no | shared + API (`tsc -b`), web (`tsc -p apps/web --noEmit`) and the Worker (`tsc -p services/worker --noEmit`) |
| `npm test` | no | offline unit tests, including the Worker Miniflare suite; `integration`-tagged suites filtered out. `pretest` regenerates the Worker's bundled data |
| `npm test --workspace @biyahey/worker` | no | the Worker suite only |
| `npm run test:integration` | yes (`API_URL`, `MOTIS_URL`) | live API/router golden and MOTIS suites |
| `npm run worker:data` | no | regenerate `services/worker/src/generated/data.json` from the committed YAML |
| `npm run worker:dev` | no (needs `npm run build`) | `wrangler dev` on `:8788` with local D1/R2 |
| `npm run worker:dry-run` | no | bundle and validate the Worker config; lists its bindings without uploading |
| `npm run validate:data` | no | JSON-Schema validation of every `data/**` file |
| `npm run check:fares` | no | fare-matrix staleness (183-day rule) |
| `npm run check:docs` | no | docs gate: relative links/anchors, `docs/README.md` index coverage, required root files, no internal planning references |
| `npm run ci` | no | all of the above in CI order, including the docs gate |
| `npm run build` | no | production PWA in `apps/web/dist` |
| `npm run preview:web` | no (needs BFF for data) | build + serve the production PWA on `:8099` |
| `npm run preview:web:watch` | no (needs BFF for data) | same, rebuilding on source changes |
| `npm run perf:audit -- --throttle tailnet <url>` | target server | Playwright load audit (FCP, bytes, map canvas); see [PERFORMANCE.md](PERFORMANCE.md) |

The Vite dev server has no service worker, so installability and offline
behaviour are tested against the production build. `scripts/serve-web.mjs`
serves one on `:8099` with a same-origin `/api` proxy (its build inlines
`VITE_API_URL=/api`), which is also what the tailnet serves. `apps/web/vite.config.ts`
pins `vite preview` to port 5173 for parity with dev, and the BFF only allows the
origins in `CORS_ORIGINS`, so a `vite preview` on another port needs both sides
moved together, e.g.:

```bash
cd apps/web
VITE_API_URL=http://localhost:8788 npx vite build
npx vite preview --port 4173 --strictPort        # or override preview.port
CORS_ORIGINS=http://localhost:4173 PORT=8788 npm run start --workspace @biyahey/api
```

`apps/web/e2e/pwa.spec.ts` runs exactly this pattern (build, preview child
process, CORS-configured BFF child) and proves the offline reload plus the
offline `/saved` snapshot. Playwright browser flows live in `apps/web/e2e/` and
need the live stack (`npx playwright test` from `apps/web`).

## How screens route

The app shell renders one persistent map plus a panel; screens only fill the
panel. Routes are declared in `apps/web/src/app.tsx`:

| Path | Screen | File |
|---|---|---|
| `/` | Home / map | `apps/web/src/screens/Home.tsx` |
| `/search` | Directions form + typeahead | `apps/web/src/screens/Search.tsx` |
| `/plan` | Route options | `apps/web/src/screens/Results.tsx` |
| `/trip/:id` | Trip detail | `apps/web/src/screens/Trip.tsx` |
| `/trip/:id/live` | Leg-by-leg walkthrough | `apps/web/src/screens/Live.tsx` |
| `/saved` | Saved trips + recents | `apps/web/src/screens/Saved.tsx` |
| `/sources` | About data / provenance | `apps/web/src/screens/AboutData.tsx` |
| `/contribute` | Community route submission (new route or correction) | `apps/web/src/screens/Contribute.tsx` |
| `/s/:id` | Submission status (manage token in `?token=`) | `apps/web/src/screens/SubmissionStatus.tsx` |
| `/developers` | Developer data API documentation | `apps/web/src/screens/Developers.tsx` |
| `/moderate` | Cloudflare Access-gated moderation console | `apps/web/src/screens/Moderate.tsx` |

Shared context: `src/i18n.tsx` (`t()`, Taglish default), `src/copy.ts` (all
copy), `src/lib/api.ts` (BFF client), `src/lib/platform.ts` (platform client),
`src/map/store.ts` (`mapActions`, `useMapState`).

## Documentation

The docs are part of the build: `npm run check:docs` (inside `npm run ci`)
verifies relative links and anchors, requires every `docs/` page to be linked
from [docs/README.md](README.md), and rejects internal planning references in
reader-facing Markdown. When you add a page:

1. put it under `docs/` (or beside the workspace it documents, e.g.
   `pipelines/README.md`);
2. add it to the [documentation index](README.md) with a one-line description;
3. use relative links so the page works on a branch, in a fork and on GitHub;
4. run `npm run check:docs`.

The reference guides are [ARCHITECTURE.md](ARCHITECTURE.md), [API.md](API.md),
[DATA.md](DATA.md), [PIPELINES.md](PIPELINES.md), [WEB-APP.md](WEB-APP.md) and
[TESTING.md](TESTING.md); data contributions start at
[CONTRIBUTING-DATA.md](CONTRIBUTING-DATA.md).
