# services/worker

The Cloudflare Worker that serves the PWA and the platform API from one origin.
It is a Hono application, not the Fastify BFF in `services/api`: the BFF keeps
the MOTIS-backed planner on the VPS, and this Worker answers the data,
community, media and developer-API routes natively on Cloudflare.

## What it serves

| Path | Source |
|---|---|
| everything except `/api/*` | the built PWA in `apps/web/dist` (assets binding, SPA fallback) |
| `/api/health` | liveness |
| `/api/sources`, `/api/fares/*`, `/api/routes` | committed data bundled at build time |
| `/api/submissions*`, `/api/media/*` | D1 + R2 (anonymous rider submissions and photo evidence) |
| `/api/admin/*` | Cloudflare Access-gated moderation, keys and registry export |
| `/api/v1/*` | public developer data API and bulk exports |
| `/api/plan`, `/api/search`, `/api/route-sketch`, `/api/reverse-geocode` | proxied to the VPS BFF through a Cloudflare Tunnel |

The API error contract matches the BFF: `{ "error": { "code", "message" } }`.

## Commands

Run from the repository root:

| Command | What it does |
|---|---|
| `npm run worker:data` | regenerate `src/generated/data.json` from `data/**/*.yaml` |
| `npm run worker:dev` | `wrangler dev` on port 8788 (needs `npm run build` first) |
| `npm run worker:dry-run` | bundle and validate without deploying |
| `npm test --workspace @biyahey/worker` | Worker unit and Miniflare integration tests |

`npm run typecheck` includes this workspace. The Worker tests use Miniflare
directly (see `test/helpers/worker.ts`) because the Cloudflare vitest pool
requires a different vitest major than the repository uses.

## Local development

The platform routes run entirely in Miniflare, so no Cloudflare account is
needed. `wrangler dev` reads `.dev.vars` (copy `.dev.vars.example`); the
documented Turnstile test secret always passes. The planner routes proxy to
`ROUTER_URL` (default `http://localhost:8787`), which is the docker-compose
Fastify BFF, so run the stack from `docker-compose.yml` for planning.

## Configuration

All bindings and environment variables are declared in `src/env.ts` and
wrangler.toml. Nothing in this workspace deploys automatically; the Cloudflare
and VPS setup steps are in the deployment runbook added by the platform work.
