# Deployment & integration

BiyaHey! is an independent, open-source commute planner PWA — a static React app
plus a small BFF and a routing engine that you host yourself. There is no portal
wrapper, no account system and no affiliation with any other service or
organisation: a deployment is just this repository's services on your own
domains. This page is the contract for deploying and integrating it.

## See also

The system design is in [ARCHITECTURE.md](ARCHITECTURE.md), the endpoint
reference in [API.md](API.md), the data build and artifacts in
[PIPELINES.md](PIPELINES.md), and the docs map in [README.md](README.md).

This page covers the self-hosted shape: a static PWA, the Fastify BFF and
MOTIS on your own servers. The Cloudflare-native deployment — PWA and platform
API on a Worker, D1, R2, Cloudflare Access and Turnstile, with MOTIS and the
data build on a small VPS behind a Cloudflare Tunnel — is documented separately
in [CLOUDFLARE.md](CLOUDFLARE.md).

## What the app calls

This section describes the self-hosted shape. All data comes from the BiyaHey!
BFF (Fastify, default `:8787`); the app never talks to MOTIS directly and never
computes a fare client-side.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | liveness probe (used by the compose healthcheck) |
| `GET` | `/search?q=&near=` | grouped typeahead (stops, landmarks, routes, saved); `near=lat,lon` adds distances |
| `POST` | `/plan` | ranked itineraries with fares, `sources[]` and a labelled walk fallback |
| `POST` | `/route-sketch` | display-only street path through the /contribute stop sketch; driving graph first, walking fallback, straight joints for unroutable pairs |
| `GET` | `/sources` | provenance registry rows: dataset, publisher, SPDX licence, URL, coverage, last-checked date, attribution |
| `GET` | `/fares/status` | fare matrix `effective_from` + staleness verdict |

Responses are JSON. `/plan` and `/search` requests can fail fast; the app shows
honest error/empty states, so a deployment must keep the BFF reachable.

In the **hosted platform** the browser talks to the Cloudflare Worker instead,
on the app's own origin under `/api`: `/api/plan`, `/api/search`,
`/api/route-sketch` and `/api/reverse-geocode` are proxied to the same BFF;
`/api/sources`, `/api/fares/*` and `/api/routes` are served natively by the
Worker; and the platform adds `/api/submissions*`, `/api/media/*`,
`/api/admin/*` and `/api/v1/*`. The full contract is in [API.md](API.md) and the
setup sequence in [CLOUDFLARE.md](CLOUDFLARE.md).

## Required configuration

- **`CORS_ORIGINS`** must include the deployed web origin, e.g.
  `CORS_ORIGINS=https://biyahey.example.org`. The BFF allows only that list (no
  wildcard, no credentials) for `GET`, `POST`, `OPTIONS` and `Content-Type`.
- **`VITE_API_URL`** is inlined into the PWA at build time and must point at the
  public BFF origin (e.g. `https://api.biyahey.example.org`), or at `/api` when
  the same origin proxies it (the bundled preview server does this).
- **`MOTIS_URL`** points the BFF at the routing service (`http://routing:8080`
  in compose); `BIYAHEY_DATA_DIR` points it at the mounted data directory.
- The BFF should be behind TLS/HTTPS at its public origin. The self-hosted shape
  has no auth and no rider accounts, and it stores no server-side rider data
  (saved trips live in the browser); the hosted platform's D1/R2 state is
  documented in [CLOUDFLARE.md](CLOUDFLARE.md).

## Deployment shape

1. **Data**: build the routing inputs (`npm run data:build`, see
   [DEVELOPMENT.md](DEVELOPMENT.md)) and mount them into the BFF and MOTIS
   containers. Generated data is gitignored and never baked into the repo.
2. **Routing**: the pinned MOTIS 2.11.4 container from
   `services/routing/Dockerfile` (compose service `routing`, port 8080).
3. **BFF**: the Fastify container from `services/api/Dockerfile` (compose
   service `api`, port 8787) with `CORS_ORIGINS`, `MOTIS_URL` and
   `BIYAHEY_DATA_DIR` set for the environment.
4. **Web**: `npm run build` emits the static PWA in `apps/web/dist`. Serve it as
   static files over HTTPS on your app domain (any static host/CDN). The build
   also emits the service worker and `manifest.webmanifest`.

Alternatively, run the **hosted platform** shape: one Cloudflare Worker serves
the PWA and the API from one origin, D1 stores submissions/moderation/API keys,
R2 stores evidence media and published artifacts, Cloudflare Access gates
moderation and Turnstile guards writes, and only MOTIS plus the BFF stay on a
VPS behind a Cloudflare Tunnel. It is a different deployment, not a replacement
for steps 1–4; the runbook is [CLOUDFLARE.md](CLOUDFLARE.md).

Health-gate a deployment on `GET /health` (BFF) and the MOTIS geocode endpoint
used by its compose healthcheck.

## Deep links and hosting

The app must keep working as its own URL: deep links to `/search`, `/plan?...`,
`/trip/:id` and `/saved` all resolve through the SPA history fallback, so the
static host has to serve `index.html` for unknown paths (the bundled
`scripts/serve-web.mjs` does this, plus compression and a same-origin `/api`
proxy).

## Design tokens

The UI uses Tailwind v4 tokens from `apps/web/src/theme.css` (`brand` `#0066eb`,
`ink`, `line`, `canvas`, `success`, `warning`, `danger`, …); components use the
tokens, not raw colours. Figtree is the typeface.

## Standalone PWA / manifest

The app is built with `vite-plugin-pwa`: it ships a web app manifest (`id` and
`start_url` `/`, `display: standalone`, `lang: tl`, `theme_color: #0066eb`,
background `#f8f9fa`, 192/512/maskable icons) and a service worker that
precaches the app shell and runtime-caches map tiles and fonts. Install it from
the browser; saved trips are stored locally and reopen offline with their fare
snapshot and dataset version. There is no embedded/iframe mode and no realtime
data source — the UI states both.
