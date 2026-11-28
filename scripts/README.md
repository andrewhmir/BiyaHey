# Scripts

Node entry points used by the root `package.json` scripts. Run them from the
repository root with Node 22+. Generated output goes to `data/build/`,
`apps/web/dist/` or `apps/web/public/map/` and is gitignored or committed
deliberately (the map style), never both.

| Script | Run with | What it does | Needs the stack / network |
|---|---|---|---|
| [`check-docs.mjs`](check-docs.mjs) | `npm run check:docs` | Offline docs gate: relative links and anchors resolve, every `docs/` page is linked from `docs/README.md`, required root files exist, and reader-facing docs contain no internal planning references. Runs in `npm run ci`. | no |
| [`validate-data.mjs`](validate-data.mjs) | `npm run validate:data` | Validates every `data/**` YAML/JSON file against the JSON Schema in the matching `data/<area>/schema/` directory. Fails on a data file without a schema. Runs in `npm run ci`. | no |
| [`check-fares.mjs`](check-fares.mjs) | `npm run check:fares` | Fails when the LTFRB PUV fare matrix's `effective_from` is more than 183 days old. Runs in `npm run ci`. | no |
| [`build-map-style.mjs`](build-map-style.mjs) | `npm run map:style` | Fetches the OpenFreeMap Liberty style once, trims it to the layers the app renders, rewrites asset URLs to the CDN, and writes the self-hosted style into `apps/web/public/map/`. Re-run only when the basemap configuration changes. | network (OpenFreeMap) |
| [`dev.mjs`](dev.mjs) | `npm run dev` | Starts MOTIS (`:8080`) and the BFF (`:8787`) through Docker Compose and waits for both healthchecks; checks that `data/build/gtfs/gtfs.zip` exists first. The web app runs separately with `npm run dev --workspace @biyahey/web`. | Docker |
| [`data-build.mjs`](data-build.mjs) | `npm run data:build -- [--region ncr\|ph] [--skip-download] [--publish-only]` | Runs the Python data build: download → OSM stage → publish. See [docs/PIPELINES.md](../docs/PIPELINES.md) for stages, timings and troubleshooting. | network for the first download; Python venv |
| [`serve-web.mjs`](serve-web.mjs) | `npm run preview:web` / `npm run preview:web:watch` | Builds and serves the production PWA on `:8099` with brotli/gzip, immutable caching, SPA history fallback and a same-origin `/api` proxy to the BFF. `--watch` rebuilds on source changes; `--port` and `--no-build` are also accepted. | BFF for live data |
| [`perf-audit.mjs`](perf-audit.mjs) | `npm run perf:audit -- [options] <url...>` | Drives Chromium through Playwright, optionally throttled (`none`, `tailnet`, `fast3g`, `slow3g`), and reports bytes, requests, paint timings and map timing; exits non-zero on a load failure or app-origin console error. See [docs/PERFORMANCE.md](../docs/PERFORMANCE.md). | a running web target; Playwright browser |

The data pipeline itself lives in [`pipelines/`](../pipelines) and is invoked
through `scripts/data-build.mjs`; its CLI is documented in
[docs/PIPELINES.md](../docs/PIPELINES.md).
