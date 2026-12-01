# `@biyahey/api` — the BiyaHey! BFF

Fastify 5 + TypeScript service that sits between the PWA and the MOTIS router.
It is the only component that prices fares and assembles provenance, so every
response can name the datasets it actually used. The complete HTTP contract —
request and response fields, error codes, caching and diagnostic headers — is
in [`docs/API.md`](../../docs/API.md); the system context is in
[`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md).

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | liveness probe used by the compose healthcheck |
| `GET` | `/sources` | the provenance registry, in canonical order (11 rows in the repository's `data/` directory) |
| `GET` | `/search?q=…&near=lat,lon` | grouped typeahead (`stops`, `landmarks`, `routes`, `saved`); optional `near` adds `distanceM` to every row |
| `POST` | `/plan` | MOTIS itineraries → ranked best 3–5 options with fares and `sources[]` |
| `POST` | `/route-sketch` | display-only street path through the /contribute stop sketch (2–20 waypoints; no fares, no registry) |
| `POST` | `/fares/quote` | price one leg (2026 matrix, rail bands, free-ride overrides); adds `stale` |
| `GET` | `/fares/status` | fare matrix `effective_from` + `stale` (183-day rule) |

`POST /plan` sets diagnostic headers: `x-biyahey-motis-calls` (every logical
MOTIS `/plan` call the request made — the fan-out, plus the fallback's
walk-route call when one was needed), `x-biyahey-implausible-dropped` (bad-geometry
guard), `x-biyahey-unsupported-dropped` (PNR / non-PRFS ferry / other unpriced
modes) and `x-biyahey-fallback` (`walk` only when the response is the labelled
walking estimate returned because the router had no usable itinerary). It
returns at most 5 itineraries, after ranking and dedupe; when there are none it
returns one `fallback: 'walk'` estimate instead of an empty list (see
`src/routing/walk-fallback.ts`).

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | listen port |
| `BIYAHEY_DATA_DIR` | repo `data/` resolved by the shared loader | provenance registry, fares and curated inventory |
| `MOTIS_URL` | `http://localhost:8080` | router base URL (compose sets `http://routing:8080`) |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | comma-separated browser origins allowed to call the API |

## CORS

The PWA is served by Vite on **http://localhost:5173**, which is a different
origin from the API on **:8787**; without CORS a browser cannot POST `/plan`.
`@fastify/cors` is registered with an explicit allow-list:

- defaults: `http://localhost:5173` and `http://127.0.0.1:5173` (both spellings,
  because browsers treat them as distinct origins);
- `CORS_ORIGINS=https://app.example` overrides the list in a deployment;
- `GET`, `POST` and `OPTIONS`, plus the `Content-Type` request header, are
  allowed; there is no wildcard and no credentials, so an unrelated page cannot
  read responses;
- an origin outside the list gets **no** `Access-Control-Allow-Origin` header
  (the request may still be served, but the browser blocks the response).

`test/app.test.ts` pins the preflight (`OPTIONS /plan` from an allowed origin →
`204` with `Access-Control-Allow-Origin/Methods/Headers`; a disallowed origin
gets none) and a real `POST` with an `Origin` header.

## Run it

From the repository root, with the data build present:

```bash
# Router (:8080) plus BFF (:8787), waiting for both healthchecks:
npm run dev            # wraps: docker compose up -d --wait routing api

# Or run the BFF directly against a router already reachable at MOTIS_URL:
npm run dev --workspace @biyahey/api     # tsx watch
npm run start --workspace @biyahey/api   # one-shot
```

The image is built from the repository root (`services/api/Dockerfile`) because
the API consumes the `@biyahey/shared` sources directly; `tsx` is a
**dependency**, so `npm ci --omit=dev` still starts the server. The running
container does not hot-reload, so after changing `services/api/src` or
`packages/shared/src`:

```bash
docker compose build api
docker compose up -d --force-recreate --wait api
```

Smoke-test it with `curl -fsS http://localhost:8787/health` (expect
`{"status":"ok"}`) and `curl -fsS http://localhost:8787/sources`.

## Source layout

| Path | What lives there |
|---|---|
| `src/app.ts` | Fastify app builder: provenance load, CORS, route registration, injectable MOTIS transport |
| `src/server.ts` | Process entry point: `PORT`, `BIYAHEY_DATA_DIR`, `app.listen` |
| `src/errors.ts` | Error classes and the centralized status/code mapping |
| `src/routes/` | `health`, `sources`, `search`, `plan`, `fares` |
| `src/domain/` | Request validation, ranking/dedupe/preferences, curated data and the community layer |
| `src/routing/` | MOTIS client and HTTP transport, itinerary mapper, plausibility guard, walking fallback |
| `test/` | Offline unit and contract suites, golden fixtures, and the integration-tagged live suites |

## Tests

```bash
# Offline: unit and contract suites (integration-tagged suites are skipped)
npm test --workspace @biyahey/api

# Live golden acceptance against a running stack
API_URL=http://localhost:8787 npx vitest run services/api/test/golden.test.ts

# Every live suite that talks to the BFF and/or router
API_URL=http://localhost:8787 MOTIS_URL=http://localhost:8080 npm run test:integration
```

The golden suite is tagged `integration`, so `npm run ci` never depends on a
running stack. See [`docs/TESTING.md`](../../docs/TESTING.md) for the full test
strategy and [`docs/DEVELOPMENT.md`](../../docs/DEVELOPMENT.md) for the local
stack.
