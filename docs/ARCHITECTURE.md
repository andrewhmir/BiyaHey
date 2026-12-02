# Architecture

BiyaHey! is an open-source, community-driven commute planner for the
Philippines: an installable React PWA, a Python data build, and a pinned MOTIS
routing engine. It ships in two deployment shapes that share the same data, fare
engine and PWA code:

- **Self-hosted** — a static PWA in front of a small Fastify BFF and MOTIS,
  both fed by the Python data build.
- **Hosted platform** — a single Cloudflare Worker serving the PWA and the
  platform API, with D1 for platform state, R2 for media and published
  artifacts, Cloudflare Access for moderation and Turnstile for anonymous
  writes; MOTIS and the BFF stay on a VPS behind a Cloudflare Tunnel.

This page explains how the pieces fit, where state lives, and which constraints
a contributor must not break. For the HTTP contract read [API.md](API.md); to
run a stack locally read [DEVELOPMENT.md](DEVELOPMENT.md); the Cloudflare
runbook is [CLOUDFLARE.md](CLOUDFLARE.md).

## At a glance

| Component | Directory | Stack | Responsibility |
|---|---|---|---|
| PWA | `apps/web/` | React 19, Vite, TypeScript, MapLibre GL, Tailwind v4, `vite-plugin-pwa` | Screens, URL state, map, local storage; calls the BFF or the Worker (one API in each deployment shape) |
| BFF | `services/api/` | Fastify 5, TypeScript, `zod`, `@fastify/cors` | Validates requests, fans out to MOTIS, ranks and de-duplicates itineraries, prices fares, assembles provenance, serves the registry |
| Worker | `services/worker/` | Hono on Cloudflare Workers, TypeScript | The hosted platform's single origin: serves the PWA assets and `/api/*`, including the native data, submission, media, moderation and `/v1` routes; proxies the planner paths to the VPS BFF |
| Platform state | Cloudflare D1 (hosted) | SQLite (D1) | Submissions, evidence-photo metadata, moderation audit events, developer API keys, rate counters and the blocklist |
| Media and exports | Cloudflare R2 (hosted) | Object storage | Sanitized evidence photos (private until approval) and the published build artifacts the developer API serves |
| Router | `services/routing/` | MOTIS 2.11.4 in a pinned Docker image | Journey planning, geocoding, timetable and walking-graph queries |
| Shared package | `packages/shared/` | TypeScript, source-only workspace package | DTOs, the fare engine, browser-safe attribution and polyline helpers, the Node-only provenance loader |
| Data pipeline | `pipelines/` | Python 3.10+ | Downloads OSM, clips a region, merges curated and community routes, builds the GTFS feed, manifest, licence text and coverage reports |
| Data | `data/` | YAML + JSON Schema | Provenance registry, fare matrices, curated route inventory, community submissions, licence notes |

The browser never talks to MOTIS and never prices a fare. The BFF is the only
component that calls the router and the only component that decides which
datasets a response cites. In the hosted platform the browser sees one origin
only — the Worker — which serves the data routes natively and forwards the four
planner routes to that same BFF.

## System diagram

```
                    ┌────────────────────────────────────┐
                    │ Browser: installable PWA           │
                    │ apps/web (React + MapLibre)        │
                    │  · screens and URL state           │
                    │  · saved trips, plan cache, SWR    │
                    └──────┬──────────────────────┬──────┘
        JSON over HTTP     │                      │ vector tiles and glyphs
        (VITE_API_URL)     │                      ▼
                           │              OpenFreeMap (basemap,
                           │              fetched by the browser,
                           │              not proxied by the BFF)
                           ▼
              ┌──────────────────────────────┐
              │ Fastify BFF :8787            │
              │ services/api                 │
              │  · /search /plan /sources    │
              │  · /fares/quote /fares/status│
              │  · CORS allow-list           │
              └──────┬───────────────────┬───┘
     HTTP/JSON       │                   │ read-only mount
     (MOTIS_URL)     ▼                   ▼
          ┌────────────────────┐   ┌─────────────────────────────────────┐
          │ MOTIS router :8080 │   │ data/                               │
          │ services/routing   │   │  provenance/sources.yaml            │
          │ imports the graph  │   │  fares/*.yaml   routes/*.yaml       │
          │ into a named volume│   │  community/route-submissions.yaml   │
          └─────────┬──────────┘   │  community/schema, */*/schema       │
                    │              └─────────────────────────────────────┘
                    ▼
          ┌──────────────────────────────────────────────────────┐
          │ data/build/ (generated, gitignored, mounted read-only)│
          │  osm/ncr.osm.pbf         gtfs/gtfs.zip               │
          │  tricycle-terminals.json manifest.json build-report  │
          └───────────────────────▲──────────────────────────────┘
                                  │ writes
                       ┌──────────┴────────────┐
                       │ Python data pipeline  │
                       │ pipelines/            │
                       └──────────▲────────────┘
                                  │ download (network)
                       OpenStreetMap PH extract (Geofabrik)
```

The BFF reads the repository `data/` directory; the router reads only
`data/build/`. Both are mounted read-only in the compose stack, so serving never
mutates the data that a build produced.

### Hosted platform shape

```
Browser ──► Cloudflare (one origin)
             ├── Worker "biyahey"
             │    ├── /*            PWA assets from apps/web/dist (SPA fallback)
             │    ├── /api/sources /api/fares/* /api/routes   native, bundled data
             │    ├── /api/submissions* /api/photos /api/media/*
             │    ├── /api/admin/*  Access-gated moderation, keys, export
             │    ├── /api/v1/*     developer data API + bulk exports
             │    └── /api/plan /api/search /api/route-sketch /api/reverse-geocode
             │                      proxied → ROUTER_URL (Tunnel)
             ├── D1 "biyahey"       submissions, photos, audit, keys, rate counters
             ├── R2 "biyahey-media" sanitized photos (pending private, approved public)
             ├── R2 "biyahey-exports" gtfs.zip + api/*.json build artifacts
             └── Access + Turnstile + WAF rate rules

VPS (behind cloudflared, not publicly routed)
   ├── MOTIS 2.11.4             :8080
   ├── Fastify BFF              :8787  (the planner endpoints, unchanged)
   └── Python data build        writes data/build/, synced to R2 exports
```

Submission state exists only in D1; photos only in R2. Nothing in the Worker
writes to the repository: the build artifacts are produced by the Python
pipeline and uploaded to R2, and the committed community registry is updated by
an operator from the moderation export, not by a request.

## Repository layout

| Path | What lives there |
|---|---|
| `apps/web/` | React PWA: `src/screens/`, `src/components/`, `src/lib/` (BFF and platform clients, saved trips, plan cache), `src/map/` (MapLibre store and styles), `public/`, Playwright specs in `e2e/` |
| `services/api/` | Fastify BFF: `src/routes/`, `src/domain/` (validation, curated data, community layer), `src/routing/` (MOTIS client, payload mapper, walking fallback), `test/` |
| `services/worker/` | Cloudflare Worker: `src/routes/` (submissions, photos, media, admin, export, `/v1`), `src/middleware/` (Access, Turnstile, rate limits, planner proxy), `src/media/` (probe, sanitize, R2 store), `src/db/` (D1 helpers), `migrations/`, Miniflare tests |
| `infra/` | Hosted-platform infrastructure: the VPS compose stack and planner gate, the `cloudflared` ingress and the systemd units |
| `services/routing/` | MOTIS Docker image, entrypoint, NCR and national configs |
| `packages/shared/` | DTOs, fare engine, browser-safe helpers and the Node-only provenance loader |
| `pipelines/` | Python package `pipeline/` (download, route merge, GTFS, fares, manifest, licence gate, coverage) and its pytest suite |
| `data/` | Committed datasets and JSON Schemas: provenance, fares, curated inventory, landmark aliases, community submissions |
| `scripts/` | Dev, data-build, validate-data, fare-check, serve-web, perf-audit, worker-data, r2-sync and docs-check entry points |
| `docs/` | This page, the API and data references, guides, performance notes and screenshots |
| `.github/workflows/` | `ci.yml` (offline checks), `licence-gate.yml` (data licence gate), and the manual, operator-gated `deploy.yml` and `data-refresh.yml` |
| `docker-compose.yml` | The two backend services and the named volume for the imported graph |

Generated output (`data/build/`, `data/snapshots/`, `apps/web/dist/`,
`node_modules/`, `dist/`) is gitignored and is never committed.

## Request lifecycle: `POST /plan`

`/plan` is the multi-step request at the core of the system; `/route-sketch`
is the other multi-call route (one direct request per waypoint pair, see
[API.md](API.md)). The path below is the order the BFF actually executes for
`/plan`, with the module that owns each stage.

1. **Validation.** [`parsePlanRequest`](../services/api/src/domain/itinerary.ts)
   checks the body with a `zod` schema: coordinates in range, at most two `via`
   stops, a parseable `departAt`, and bounded preferences. A malformed body is a
   `400 INVALID_BODY`, never a `500`.
2. **Boot-time context.** The app loaded two things when it started: the
   provenance registry (the same map `/sources` serves) and the curated data
   ([`loadCuratedData`](../services/api/src/domain/curated-data.ts)) — the
   free-ride override list, the curated jeepney/UV inventory, the verified
   community submissions and the tricycle terminal artifact. Loading these at
   boot means a bad data directory fails where an operator can see it, not on
   every plan.
3. **MOTIS fan-out.** [`collectItineraries`](../services/api/src/routes/plan.ts)
   makes up to three logical `/api/v6/plan` calls, stopping as soon as three
   usable itineraries exist: the requested departure, the same search ten
   minutes later, and a direct-only search (`maxTransfers: 0`) unless the caller
   already capped transfers at zero. Intermediate stops are forwarded as the
   router's comma-separated `via` stop-id list.
4. **Mapping.** [`mapPlanItinerariesDetailed`](../services/api/src/routing/map-itinerary.ts)
   turns the router payload into the wire DTOs: route-id family to leg mode,
   encoded polyline to distance, per-leg fare, landmark hint, served-stop list,
   informal-transfer flag, tricycle hint on walk legs, and the source ids each
   leg actually used. A mode family the fare engine cannot price is marked
   unsupported rather than mispriced.
5. **Plausibility guard.** Transit legs whose implied speed exceeds
   `120 km/h` are dropped; the published feed contains OSM route shapes that do
   not match their stop times, and the guard keeps that bad geometry out of the
   fare engine instead of turning it into a plausible-looking amount.
6. **De-duplication.** Alternatives requested in step 3 often repeat an option;
   [`dedupeItineraries`](../services/api/src/domain/itinerary.ts) keeps the
   first occurrence using a stable key (departure time plus the ordered chain of
   transit stops).
7. **Walk fallback.** If no attempt produced a usable transit itinerary, the
   BFF synthesises exactly one walking estimate
   ([`buildWalkFallback`](../services/api/src/routing/walk-fallback.ts)). It asks
   the router for a road-following walk shape when the pair is within the
   walking ceiling — that is one extra MOTIS call — and otherwise emits a
   straight-line estimate at 4.5 km/h marked `approximate: true`.
8. **Preferences and ranking.** [`applyPreferences`](../services/api/src/domain/itinerary.ts)
   filters by `maxTransfers`, adds the presentation-only `bufferMin` to transfer
   walk legs, and sorts by the requested preference. When ranking by fare, an
   itinerary whose fare is incomplete sorts behind complete ones so a partial
   sum is never presented as the cheapest option.
9. **Cap.** The ranked list is cut to at most five itineraries. The design
   target is three to five; the fan-out widens the search until three usable
   options exist, and the cap only trims a longer list.
10. **Provenance and response.** Every itinerary's source ids are validated
    against the active registry, the union is resolved to full `DataSource` rows
    in canonical registry order, and the response is
    `{ v: 1, itineraries, sources }`. Diagnostic headers report how many router
    calls were made and what was dropped; see [API.md](API.md).

Stage ownership, in one line each:

| Stage | Module |
|---|---|
| Request schema | `services/api/src/domain/itinerary.ts` |
| Router calls | `services/api/src/routing/motis-client.ts` |
| Payload mapping, fares, guard | `services/api/src/routing/map-itinerary.ts` |
| Walking fallback | `services/api/src/routing/walk-fallback.ts` |
| Ranking, dedupe, preferences | `services/api/src/domain/itinerary.ts` |
| Curated and community data | `services/api/src/domain/curated-data.ts`, `community.ts` |
| Route wiring and headers | `services/api/src/routes/plan.ts` |
| Registry loading | `packages/shared/src/provenance.ts` |

## Request lifecycle: an anonymous submission

The hosted platform adds a second multi-step flow: a rider reports a route, a
moderator decides it, and an operator turns the decision into published data.
There are no accounts at any point; the manage token is the only credential a
rider holds.

1. **Create (`POST /api/submissions`).** The Worker reads the JSON body, checks
   the hidden `website` honeypot, derives `sha256(ip + IP_HASH_PEPPER)`, and
   checks the blocklist by IP hash and (when supplied) contact-email hash.
2. **Bot check.** The Turnstile token is verified with Cloudflare's `siteverify`
   endpoint. A missing or failed token is `403 TURNSTILE_FAILED`; development
   without a Turnstile secret is the only bypass, and staging/production fail
   closed instead.
3. **Quotas and duplicates.** D1 fixed-window counters enforce 5 submissions per
   hour and 20 per day per IP hash. A normalized duplicate (kind, code, mode,
   endpoints) from the same IP hash within 24 hours is rejected with
   `429 RATE_LIMITED`, naming the existing submission id.
4. **Persist and return.** The row is inserted with the validated route or
   patch payload and a `sha256(manageToken)`; only the hash is stored. The `201`
   body is `{ id, manageToken, statusPath }`, and the token is shown exactly
   once. A `submitted` audit event is appended.
5. **Evidence photos (`POST /api/submissions/:id/photos`).** The manage token
   authorizes the upload. The Worker enforces per-file (8 MiB), per-submission
   (5 files, 40 MiB) and per-IP (30 per day) limits, probes magic bytes and
   dimensions, strips metadata, re-probes the sanitized output, then writes the
   bytes to R2 and the metadata row to D1. Failed batches write nothing.
6. **Review (`GET /api/admin/queue`, `POST …/decision`).** A moderator signs in
   through Cloudflare Access; the Worker verifies the Access JWT itself, maps
   the email to `admin` or `moderator`, and then reads the queue or records a
   decision. Approving requires a verification method and a note of at least ten
   characters, and the submission must have an evidence URL or at least one
   photo. Every decision appends to `moderation_events`.
7. **Export and publish.** An admin downloads
   `GET /api/admin/community/export`, which maps approved rows to the registry
   schema as `status: verified` with a verification block. The operator commits
   that YAML, runs the Python data build, and uploads the artifacts to R2. Only
   then do the routes reach the developer API and, after the next app build,
   riders.

The full state machine is `pending → approved | rejected | changes_requested`,
plus `withdrawn` while still pending. A `changes_requested` submission accepts
new photo evidence; an `approved` or `rejected` one is closed.

## Data flow: from OpenStreetMap to a rider

All routing data is generated; the repository commits inputs and source data,
never build artifacts.

1. **Download.** `pipeline.cli download` fetches the Geofabrik Philippines
   extract (about 612 MB). Network access is explicit, so no test or CI run
   downloads data.
2. **Region extract.** `pipeline.cli osm` clips the NCR bbox by default and
   writes `data/build/osm/ncr.osm.pbf` plus a coverage report. `--region ph`
   uses the national extract unchanged; `--region bbox:…` clips an explicit box.
3. **Publish.** `pipeline.cli publish` resolves curated route landmarks against
   OSM, merges OSM, curated and verified community routes, writes the GTFS feed,
   its fare tables and licence text, and emits `manifest.json`,
   `build-report.json`, `coverage-regional.json` and
   `data/build/tricycle-terminals.json`. It also writes the developer-API
   artifacts (`route-index.json` for the correction picker and
   `api/{routes,stops,fares,manifest}.json` for `/v1`). The licence gate runs
   here and refuses a blocked dataset, a missing ODbL notice or a lost CC BY-SA
   attribution.
4. **Router import.** MOTIS imports the OSM extract and the GTFS feed at
   container start into a named volume, re-running only the preprocessing tasks
   whose inputs changed.
5. **BFF and Worker.** The BFF serves provenance, fares and search, and maps
   router itineraries to the DTOs the PWA renders. In the hosted platform the
   Worker serves the same data routes natively from its bundled copy of the
   committed YAML, and the data build's artifacts are uploaded to the R2
   `EXPORTS` bucket, where the developer API reads them.
6. **PWA.** The app draws the returned legs on MapLibre, shows each fare with its
   effectivity date and source, and stores saved trips locally.

The full stage list, CLI flags and artifacts are in [PIPELINES.md](PIPELINES.md);
the committed data files and their schemas are in [DATA.md](DATA.md); the
rider-contribution path is in [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md).

## Storage and state boundaries

The self-hosted shape has no accounts and no server-side user state: everything
a rider creates lives in the browser, and everything the services serve is
read-only data. The hosted platform adds server-side state for anonymous
submissions, moderation, API keys and rate counters, but still no rider accounts
and no rider profile.

| State | Where it lives | Lifetime | Code |
|---|---|---|---|
| Saved trips and recents | `localStorage`, keys `biyahey.v3:saved` and `biyahey.v3:recents` | Up to 50 saved trips, 20 recents younger than 30 days; the rider can delete them | [`apps/web/src/lib/saved.ts`](../apps/web/src/lib/saved.ts) |
| Manage tokens and status links | `localStorage`, key `biyahey.v4:submissions` | Up to 20 remembered submissions; a re-submit updates the same id | [`apps/web/src/lib/platform.ts`](../apps/web/src/lib/platform.ts) |
| Deploy-static BFF snapshots | In-memory, mirrored to `sessionStorage` under `biyahey.v1:swr:` | A tab session; entries expire after 10 minutes and are trusted without a network read for 60 seconds | [`apps/web/src/lib/api.ts`](../apps/web/src/lib/api.ts) |
| Open plan | In-memory map only | Cleared on reload; a saved snapshot is the durable copy | [`apps/web/src/lib/planCache.ts`](../apps/web/src/lib/planCache.ts) |
| Submissions, photos, audit, API keys, rate counters, blocklist | Cloudflare D1 (hosted) | The submission row keeps its current state; `moderation_events` is an append-only audit trail; rate counters are per UTC window | [`services/worker/migrations/0001_init.sql`](../services/worker/migrations/0001_init.sql) |
| Evidence photos | R2 `biyahey-media` (hosted) | Private until the submission is approved; served publicly only for approved rows | [`services/worker/src/media/store.ts`](../services/worker/src/media/store.ts) |
| Published artifacts | R2 `biyahey-exports` (hosted) and `data/build/` (self-hosted) | Replaced by a new data build; the developer API answers `503 SERVICE_NOT_READY` until the first upload | [`scripts/r2-sync.mjs`](../scripts/r2-sync.mjs) |
| BFF state | None | Each request is independent; the provenance registry and curated data are loaded once at boot and never mutated | `services/api/src/app.ts` |
| Data | `data/` on disk, read-only in compose | Changes only on redeploy or rebuild | [`data/provenance/sources.yaml`](../data/provenance/sources.yaml) |
| Imported MOTIS graph | Named Docker volume `routing-data` | Rebuilt from the mounted inputs at container start | `docker-compose.yml` |

Saved trips carry the itinerary, the provenance rows it cited and a save
timestamp, so a trip reopens offline with the fare it was planned under and a
visible snapshot date. A saved snapshot is never silently refreshed into a
different fare. The manage token works the same way for a submission: the status
page needs the token in the URL or the copy remembered on the device that
submitted it, and no session cookie or account stands in for it.

## Provenance

Provenance is a product feature, not a debugging aid: no fare is shown without
its source and effectivity date, and every itinerary names the datasets it
actually used.

- **One registry.** [`data/provenance/sources.yaml`](../data/provenance/sources.yaml)
  is the committed registry, validated against
  [`sources.schema.json`](../data/provenance/schema/sources.schema.json) by
  `npm run validate:data`. Row order is canonical: attribution and the
  `sources[]` arrays are emitted in registry order regardless of the order a
  caller passes ids.
- **Eleven rows today.** The registry contains 11 entries: OSM, the OSM Wiki
  jeepney/UV inventory, the LTFRB fare matrix, rail fares, the MMDA ferry,
  PSGC, Photon, OpenFreeMap, MOTIS, community submissions and the derived
  walking estimate. `/sources` serves them all.
- **Dataset vs derived.** A `kind: dataset` row is an external dataset or
  service and carries a licence URL. A `kind: derived` row (`walk-estimate`) is
  computed by BiyaHey!; it states its `method`, claims no dataset licence
  (`licence_spdx: NOASSERTION`) and deliberately omits `licence_url`. The
  schema's derived branch enforces that shape.
- **Per response.** `/plan` `sources[]` is the union of the itineraries' leg
  sources, de-duplicated and resolved to full rows. The router itself is never
  cited as a data source — MOTIS is software. A fare source appears only when a
  leg was actually priced from it.
- **In the app.** About data lists every row; a leg that used a verified
  community route also shows the community-verified badge. The browser-safe
  [`joinAttributions`](../packages/shared/src/domain.ts) joins the rows the BFF
  sent instead of loading the registry in the browser.

The licence decisions behind the registry — what is never shipped and how the
generated feed derives from its sources — are in
[`data/provenance/PROVENANCE_NOTES.md`](../data/provenance/PROVENANCE_NOTES.md)
and the licence table in [`data/LICENSE-DATA.md`](../data/LICENSE-DATA.md).

The developer API states the same licences in machine-readable form:
`GET /api/v1/meta` carries the ODbL-1.0 feed licence, the CC0-1.0 community
submission dedication and the required attribution string, and
`api/manifest.json` records the sources and licences of each published
artifact. Rider submissions are dedicated to the public domain under CC0-1.0;
the derived feed remains ODbL-1.0.

## Degradation paths

The system is designed to degrade into an honest partial answer rather than an
error or a fabricated one.

| Situation | Behaviour |
|---|---|
| The router has no usable transit chain for a pair | One `fallback: 'walk'` itinerary, `x-biyahey-fallback: walk`; routed road shape when available, otherwise a straight line marked `approximate: true`. No fare, route name or schedule is invented. |
| A leg's mode has no published fare (tricycle legs, P2P services) | The leg stays in the itinerary with `fareNotPublished: true`; the itinerary is marked `fareIncomplete: true` and its total excludes that leg. The gap is labelled, never guessed. |
| A mode family cannot be priced (PNR rail, non-PRFS ferry) | The whole itinerary is dropped and counted in `x-biyahey-unsupported-dropped`, so a feed gap is visible instead of looking like an empty corridor. |
| Route geometry contradicts the timetable | The itinerary is dropped by the plausibility guard and counted in `x-biyahey-implausible-dropped`. |
| The typeahead query is too short, unknown or fuzzy | `200` with `partial: true` and whatever groups could be filled; the PWA invites more typing instead of claiming there are no results. |
| The router is down or times out | `/plan` answers `502 ROUTER_UNAVAILABLE`; `/search` still answers `200 partial`. `/health` remains a liveness probe only. |
| A sketch waypoint pair cannot be routed | `/route-sketch` joins that pair with a straight line and still answers `200`; the map keeps the dashed sketch instead of blocking the wizard. |
| The fare matrix is older than 183 days | `/fares/status` reports `stale: true`, and each `/fares/quote` response carries the same verdict for its own `effective_from`; the UI can label the amount instead of pretending it is current. |
| The tricycle terminal artifact is absent | Walk legs carry no hint; no error is raised, because a hint is optional data. |
| The community registry is empty or has only unverified rows | Nothing is applied; `crowd-reports` appears only after a moderator approves a submission and the export is committed and built. |
| A submission has an evidence URL or a photo missing | It is queued normally, but approving it is refused with `400 INVALID_BODY`; a registry row must cite evidence. |
| Turnstile rejects a write | `403 TURNSTILE_FAILED`; nothing is written. Development without a Turnstile secret skips the check, but staging and production fail closed. |
| A D1 quota is exhausted | `429 RATE_LIMITED` with a `Retry-After`; a duplicate report is pointed at the existing submission instead of creating a second. |
| A public media request names a pending photo | `404`; the photo's existence is not disclosed until its submission is approved. |
| The developer API artifacts are not in R2 yet | `503 SERVICE_NOT_READY` with the expected artifact key; the deployment is healthy, the data build simply has not been uploaded. |
| The planner Tunnel or VPS is down | The four proxied planner paths answer `502 ROUTER_UNAVAILABLE`; the Worker-native data, submission and `/v1` routes keep working. |
| Cloudflare Access is not configured | `/api/admin/*` answers `503 SERVICE_NOT_READY`; with Access configured, a missing or invalid JWT is `401 UNAUTHORIZED` and a signed-in account without a role is `403 FORBIDDEN`. |

## Deployment topology

The compose stack runs the two backend services; the PWA is static files served
separately.

| Piece | Default | Notes |
|---|---|---|
| `routing` | `:8080` | MOTIS 2.11.4, pinned release and SHA-256 check. Imports the graph at start into the `routing-data` volume; healthcheck is a geocode call; `start_period` 1800 s so a first national import is not mistaken for a failure. NCR config by default; `BIYAHEY_ROUTING_CONFIG` selects the national config. |
| `api` | `:8787` | Fastify BFF, built from the repository root because it consumes `packages/shared` source. Waits for the router to be healthy. `BIYAHEY_DATA_DIR` points at the mounted `data/`; `MOTIS_URL` at the router; `CORS_ORIGINS` at the deployed web origin. |
| `web` | static | `npm run build` emits `apps/web/dist`. Serve it over HTTPS with SPA history fallback. The bundled `scripts/serve-web.mjs` server (`:8099`) also proxies `/api` to the BFF on the same origin, which removes CORS from that deployment shape. |
| Data | mounted read-only | `./data:/data:ro` for the BFF and `./data/build:/data:ro` for the router. Nothing in the stack writes to the repository data directory. |

The routing image contains a `linux-amd64` MOTIS build, so an ARM host needs an
amd64 Docker platform (emulation) to run it. The deployment contract, required
environment variables and PWA install notes are in [INTEGRATION.md](INTEGRATION.md).

### Hosted platform topology

The Cloudflare shape keeps only the planner on a server: everything a rider
writes or reads on the platform side is served by the Worker.

| Piece | Where | Notes |
|---|---|---|
| Worker `biyahey` | Cloudflare | One origin for the PWA and `/api/*`; `run_worker_first` on `/api/*` with the SPA fallback for everything else. Proxies only the four planner paths |
| D1 `biyahey` | Cloudflare | Applied with `wrangler d1 migrations apply`; the migration file is also what the Miniflare tests apply verbatim |
| R2 `biyahey-media` | Cloudflare | Written by the Worker at upload time; private until approval |
| R2 `biyahey-exports` | Cloudflare | Written by `scripts/r2-sync.mjs` after a data build; read by `/api/v1` |
| Cloudflare Access | Cloudflare | Sign-in in front of `/moderate*` and `/api/admin/*`; the Worker verifies the JWT and maps the email to a role |
| Turnstile | Cloudflare | Site key in the PWA build, secret in the Worker; siteverify on create |
| VPS stack | Your server | MOTIS, the Fastify BFF, the Python build and `cloudflared`, behind a planner gate that checks the shared secret. See [`infra/vps/README.md`](../infra/vps/README.md) |

No account is required to run the local platform: the Miniflare test harness and
`scripts/e2e-worker.mjs` supply local D1 and R2 bindings in-process, development
skips Turnstile verification when no secret is configured, and `wrangler dev`
needs only the bindings in its config enabled. The full setup sequence, including
the account, DNS, secrets and rollback, is [CLOUDFLARE.md](CLOUDFLARE.md).

## Key design decisions and constraints

- **The BFF is the only pricing and provenance authority.** The PWA renders the
  fare it receives and never recomputes it. The fare engine lives in
  `packages/shared` so the BFF and its tests share one implementation, not so
  the browser can price a trip.
- **CORS is an explicit allow-list.** The BFF allows the origins in
  `CORS_ORIGINS` (defaults to the two `localhost:5173` spellings), `GET`,
  `POST` and `OPTIONS`, and the `Content-Type` header; there is no wildcard and
  no credentials. An unlisted origin gets no `Access-Control-Allow-Origin`
  header, so a random page cannot read `/plan` responses.
- **No accounts and no rider profiles.** In both shapes a rider has no password
  or session. The hosted platform's server-side state is about moderation, not
  identity: submissions are anonymous and the rider keeps a manage token whose
  hash alone is stored. Contact emails are optional, private and never exported.
- **Anonymous submissions go through human review.** A submission is a claim,
  not published data. Turnstile, the honeypot, per-IP quotas and duplicate
  rejection reduce abuse; a moderator still reads the evidence before anything
  is approved, and a decision is recorded with its method, note and auditor.
- **Approval is not publication.** Approved rows are exported as registry YAML
  and only reach riders after an operator commits them and the data build (and,
  on Cloudflare, the R2 upload) runs. The UI says this explicitly instead of
  implying an instant map update.
- **Evidence photos are private until approval.** The public media route serves
  only photos of approved submissions; the moderation stream is Access-gated.
  Uploads are magic-byte checked, dimension-limited, metadata-stripped and
  re-probed before they are stored, and served with `nosniff` and a locked-down
  CSP.
- **Cloudflare Access is the login; the Worker is the authorisation check.**
  The Worker verifies the Access JWT against the team JWKS and the application
  audience, then maps the verified email to `admin` or `moderator`. It never
  trusts a bare email header, and the development bypass header is ignored
  outside `ENVIRONMENT=development`.
- **D1 quotas and WAF rules are two layers, not one.** Cloudflare WAF rate
  rules stop obvious floods before they reach the Worker; the D1 fixed-window
  counters are the hard per-bucket backstop and the source of `Retry-After`.
- **The developer API is read-only and versioned.** `/v1` exposes published
  data and exports, never the planner, never writes. Every response is public
  read-only JSON with `Access-Control-Allow-Origin: *`, a weak ETag and a
  5-minute cache policy; missing artifacts are an expected `503`, not a `500`.
- **One origin in production.** The Worker serves the PWA and the API on the
  same hostname, so the deployed app needs no CORS. The self-hosted shape keeps
  the BFF's explicit origin allow-list.
- **No realtime data.** Schedules and fare matrices only; there are no vehicle
  positions and no live ETAs, and the live walkthrough says so. "Live" in the UI
  means a leg-by-leg walkthrough, not a feed.
- **The wire contract evolves additively.** `POST /plan` keeps `v: 1`; optional
  fields (`fallback`, `fareIncomplete`, `geometry`, `approximate`,
  `fareNotPublished`, `tricycleHint`, `informalTransfer`, `stops`) are present
  only when true or available. Absence means "not applicable", never `false`,
  so older payloads and cached trips stay valid.
- **OSM wins a collision.** The community layer complements the OSM and curated
  layers; a verified submission never overwrites measured OSM geometry or
  invents coordinates, fares or headways.
- **Only verified community rows reach production.** `pending` and `rejected`
  submissions are an audit trail. A verified row must carry its verification
  block, and the affected legs are attributed to `crowd-reports` with a CC0
  licence record.
- **Bad data fails loudly.** A malformed provenance registry, curated inventory
  or community registry stops the BFF at boot; the licence gate fails a build
  instead of publishing an unattributed feed; the router refuses to serve a
  stale graph. Runtime degradation (the table above) is reserved for situations
  where a correct partial answer exists.
- **The router is pinned.** MOTIS 2.11.4 is downloaded from its release and the
  Docker build fails unless the tarball matches the published SHA-256. The
  config is baked into the image; the graph is re-imported from the mounted
  inputs on start.
- **Generated data is never committed.** `data/build/` is produced by the
  pipeline on a build machine and mounted, not baked into the repository.

## Failure modes

| Symptom | Meaning | Where to look |
|---|---|---|
| `/plan` returns `502 ROUTER_UNAVAILABLE` | The router could not be reached, timed out, answered `5xx`, or returned an empty/non-JSON body | `docker compose ps routing`, `docker compose logs routing`, `MOTIS_URL` |
| `/plan` returns `502 ROUTER_ERROR` | The router answered a `4xx`; the upstream status and detail are in the error message | The plan request body and the router log |
| `/plan` returns `400 INVALID_BODY` | The request shape is wrong; the message names the offending field | Request body against [API.md](API.md) |
| `/plan` returns `422 UNKNOWN_SOURCE` | An itinerary cited a source id that is not in the active registry. This is a contract guard: either the registry and the server disagree or a mapper bug produced an id no row defines | The mounted data directory and the itinerary mapping |
| The BFF fails at boot | The provenance registry is missing or malformed; the BFF refuses to start rather than serve a registry it cannot validate | `BIYAHEY_DATA_DIR`, `data/provenance/sources.yaml` |
| The BFF exits during start-up | A malformed hand-curated YAML file (inventory, free-ride list) or community registry; the error names the file and row | `data/routes/`, `data/fares/`, `data/community/` |
| The router container restarts with an import failure | `data/build/` inputs are missing or invalid; the entrypoint refuses to serve a stale or incomplete graph | `data/build/osm/`, `data/build/gtfs/`, `docker compose logs routing` |
| A plan returns a walking estimate unexpectedly | No usable transit itinerary survived mapping, the guard or the unsupported-mode gate; the diagnostic headers say how much was dropped | `x-biyahey-implausible-dropped`, `x-biyahey-unsupported-dropped` |
| Fares show a stale badge | `effective_from` is more than 183 days before the check date; the matrix needs a reviewed update | `data/fares/`, `npm run check:fares` |
| The browser shows a network error | The BFF is unreachable, CORS rejected the origin, or the 8-second client timeout expired | `CORS_ORIGINS`, `VITE_API_URL`, the browser network panel |
| `/api/*` answers `500` with "DB is not defined" | The Worker's D1 binding is missing or commented out, or its `database_id` is wrong | `services/worker/wrangler.toml`, the deploy workflow's binding preflight |
| `/api/admin/*` answers `503 SERVICE_NOT_READY` | Cloudflare Access is not configured: the team domain or audience is unset | `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` |
| `/api/admin/*` answers `401 UNAUTHORIZED` after sign-in | The Access JWT failed verification: wrong audience, wrong team domain, or an expired token | The Access application's audience tag, `CF_ACCESS_TEAM_DOMAIN` |
| A signed-in moderator gets `403 FORBIDDEN` | The verified email is not in `ADMIN_EMAILS` or `MODERATOR_EMAILS` | The Worker variables and the GitHub Environment values |
| Writes fail with `403 TURNSTILE_FAILED` | The Turnstile secret and the site key are from different widgets, or the PWA was built without a site key outside development | `TURNSTILE_SECRET`, `VITE_TURNSTILE_SITE_KEY` |
| `/api/v1/*` answers `503 SERVICE_NOT_READY` | The data build has not been uploaded to the `EXPORTS` bucket, or the binding is missing | `node scripts/r2-sync.mjs`, `[[r2_buckets]]` |
| An approved photo answers `404` | The D1 photo row exists but the R2 object is missing, or the media URL is stale | `biyahey-media`, the photo row in D1 |
| Approving a submission is refused | It has neither an evidence URL nor a photo; the registry export requires evidence | The submission's evidence, `POST …/decision` |
| The community export answers `500` | A decided row has no usable evidence URL and no photo, or a legacy decision note is missing | The approved rows and `PUBLIC_ORIGIN` (it must be an https origin) |
| Planner paths answer `502` while data routes work | The VPS, `cloudflared` or the planner gate is down, or `ROUTER_URL` is wrong | `ROUTER_URL`, `infra/vps/README.md` |

## Where to go next

| If you want to… | Read |
|---|---|
| Call or change the HTTP contract | [API.md](API.md) |
| Set up the stack and data build | [DEVELOPMENT.md](DEVELOPMENT.md) |
| Understand the PWA | [WEB-APP.md](WEB-APP.md) |
| Change a dataset or add a source | [DATA.md](DATA.md), [CONTRIBUTING-DATA.md](CONTRIBUTING-DATA.md) |
| Work on the Python build | [PIPELINES.md](PIPELINES.md) |
| Understand the router image | [`services/routing/README.md`](../services/routing/README.md) |
| Change shared types or fare rules | [`packages/shared/README.md`](../packages/shared/README.md) |
| Work on the BFF | [`services/api/README.md`](../services/api/README.md) |
| Work on the Cloudflare Worker | [`services/worker/README.md`](../services/worker/README.md) |
| Run tests and understand CI gates | [TESTING.md](TESTING.md) |
| Deploy it | [INTEGRATION.md](INTEGRATION.md) |
| Deploy the hosted platform | [CLOUDFLARE.md](CLOUDFLARE.md) |
| Submit a route | [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md) |
