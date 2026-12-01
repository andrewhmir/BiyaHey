# Architecture

BiyaHey! is an open-source, local-first commute planner for the Philippines: an
installable React PWA in front of a small Fastify BFF and a pinned MOTIS routing
engine, both fed by a Python data build. This page explains how the pieces fit,
where state lives, and which constraints a contributor must not break. For the
HTTP contract read [API.md](API.md); to run the stack locally read
[DEVELOPMENT.md](DEVELOPMENT.md).

## At a glance

| Component | Directory | Stack | Responsibility |
|---|---|---|---|
| PWA | `apps/web/` | React 19, Vite, TypeScript, MapLibre GL, Tailwind v4, `vite-plugin-pwa` | Screens, URL state, map, local storage, calls to the BFF only |
| BFF | `services/api/` | Fastify 5, TypeScript, `zod`, `@fastify/cors` | Validates requests, fans out to MOTIS, ranks and de-duplicates itineraries, prices fares, assembles provenance, serves the registry |
| Router | `services/routing/` | MOTIS 2.11.4 in a pinned Docker image | Journey planning, geocoding, timetable and walking-graph queries |
| Shared package | `packages/shared/` | TypeScript, source-only workspace package | DTOs, the fare engine, browser-safe attribution and polyline helpers, the Node-only provenance loader |
| Data pipeline | `pipelines/` | Python 3.10+ | Downloads OSM, clips a region, merges curated and community routes, builds the GTFS feed, manifest, licence text and coverage reports |
| Data | `data/` | YAML + JSON Schema | Provenance registry, fare matrices, curated route inventory, community submissions, licence notes |

The browser never talks to MOTIS and never prices a fare. The BFF is the only
component that calls the router and the only component that decides which
datasets a response cites.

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

## Repository layout

| Path | What lives there |
|---|---|
| `apps/web/` | React PWA: `src/screens/`, `src/components/`, `src/lib/` (BFF client, saved trips, plan cache), `src/map/` (MapLibre store and styles), `public/`, Playwright specs in `e2e/` |
| `services/api/` | Fastify BFF: `src/routes/`, `src/domain/` (validation, curated data, community layer), `src/routing/` (MOTIS client, payload mapper, walking fallback), `test/` |
| `services/routing/` | MOTIS Docker image, entrypoint, NCR and national configs |
| `packages/shared/` | DTOs, fare engine, browser-safe helpers and the Node-only provenance loader |
| `pipelines/` | Python package `pipeline/` (download, route merge, GTFS, fares, manifest, licence gate, coverage) and its pytest suite |
| `data/` | Committed datasets and JSON Schemas: provenance, fares, curated inventory, landmark aliases, community submissions |
| `scripts/` | Dev, data-build, validate-data, fare-check, serve-web, perf-audit and docs-check entry points |
| `docs/` | This page, the API and data references, guides, performance notes and screenshots |
| `.github/workflows/` | `ci.yml` (offline checks) and `licence-gate.yml` (data licence gate) |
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
   `data/build/tricycle-terminals.json`. The licence gate runs here and refuses a
   blocked dataset, a missing ODbL notice or a lost CC BY-SA attribution.
4. **Router import.** MOTIS imports the OSM extract and the GTFS feed at
   container start into a named volume, re-running only the preprocessing tasks
   whose inputs changed.
5. **BFF.** The BFF serves provenance, fares and search, and maps router
   itineraries to the DTOs the PWA renders.
6. **PWA.** The app draws the returned legs on MapLibre, shows each fare with its
   effectivity date and source, and stores saved trips locally.

The full stage list, CLI flags and artifacts are in [PIPELINES.md](PIPELINES.md);
the committed data files and their schemas are in [DATA.md](DATA.md); the
rider-contribution path is in [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md).

## Storage and state boundaries

There are no accounts and no server-side user state. Everything a rider creates
lives in the browser, and everything the services serve is read-only data.

| State | Where it lives | Lifetime | Code |
|---|---|---|---|
| Saved trips and recents | `localStorage`, keys `biyahey.v3:saved` and `biyahey.v3:recents` | Up to 50 saved trips, 20 recents younger than 30 days; the rider can delete them | [`apps/web/src/lib/saved.ts`](../apps/web/src/lib/saved.ts) |
| Deploy-static BFF snapshots | In-memory, mirrored to `sessionStorage` under `biyahey.v1:swr:` | A tab session; entries expire after 10 minutes and are trusted without a network read for 60 seconds | [`apps/web/src/lib/api.ts`](../apps/web/src/lib/api.ts) |
| Open plan | In-memory map only | Cleared on reload; a saved snapshot is the durable copy | [`apps/web/src/lib/planCache.ts`](../apps/web/src/lib/planCache.ts) |
| BFF state | None | Each request is independent; the provenance registry and curated data are loaded once at boot and never mutated | `services/api/src/app.ts` |
| Data | `data/` on disk, read-only in compose | Changes only on redeploy or rebuild | [`data/provenance/sources.yaml`](../data/provenance/sources.yaml) |
| Imported MOTIS graph | Named Docker volume `routing-data` | Rebuilt from the mounted inputs at container start | `docker-compose.yml` |

Saved trips carry the itinerary, the provenance rows it cited and a save
timestamp, so a trip reopens offline with the fare it was planned under and a
visible snapshot date. A saved snapshot is never silently refreshed into a
different fare.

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
| The community registry is empty or has only unverified rows | Nothing is applied; `crowd-reports` appears only after a maintainer verifies a submission. |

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
- **No accounts and no server-side user state.** Saved trips, recents and the
  plan cache are browser storage. This keeps the deployment a static app plus
  two stateless services, and it keeps rider data on the rider's device.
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
| Run tests and understand CI gates | [TESTING.md](TESTING.md) |
| Deploy it | [INTEGRATION.md](INTEGRATION.md) |
| Submit a route | [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md) |
