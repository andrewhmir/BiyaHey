# Changelog

All notable changes to BiyaHey! are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
the project intends to use [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
once it cuts tagged releases. Until then, the workspace packages stay at
`0.0.0` and everything below is the unreleased baseline on `main`.

## [Unreleased]

### Added

- **Cloudflare platform** (`services/worker`): a Hono Worker that serves the PWA
  and the platform API from one origin. It serves the existing data routes
  natively, proxies the four MOTIS-backed planner paths to the VPS BFF through a
  Cloudflare Tunnel, and adds D1-backed submissions, R2-backed evidence media,
  Cloudflare Access moderation and the developer data API. Configuration ships
  with development placeholders and nothing deploys automatically.
- **Anonymous submissions and evidence**: `POST /api/submissions` creates a
  route-add or route-correction without an account, protected by Turnstile, a
  honeypot, per-IP quotas, a 24-hour duplicate window and a blocklist. The
  response's manage token (stored only as a SHA-256 hash) authorizes a status
  page (`/s/<id>?token=…`), an evidence-photo upload (magic-byte checked,
  sanitized, re-probed, 1–5 files, up to 8 MiB each) and withdrawal while the
  submission is still pending.
- **Moderation and review**: an Access-gated queue and detail view with the
  payload, evidence URL, photos and audit trail; approve/reject/request-changes
  decisions (approval requires a verification method, a note and evidence);
  append-only moderation audit events; blocklist entries stored as peppered
  hashes; and an admin-only YAML export of approved rows in the registry schema
  for commit and data build.
- **Developer data API**: a versioned read-only `/v1` surface (`meta`, `sources`,
  `routes`, `routes/:id`, `stops` by name/proximity, `fares`), bulk exports
  (`gtfs.zip`, `routes.json`, `stops.json`, `manifest.json`), an OpenAPI 3.1
  document, weak ETags with conditional requests, CORS-open public data,
  API-key tiers (developer/partner) and documented rate limits. Missing publish
  artifacts answer `503 SERVICE_NOT_READY` instead of failing as a server error.
- **Hosted-platform runbook, CI and data tooling**: a Cloudflare/VPS deployment
  runbook, a planner-gate VPS stack behind `cloudflared`, gated manual deploy and
  data-refresh workflows, `scripts/worker-data.mjs` for the Worker's bundled
  data, `scripts/r2-sync.mjs` for artifact upload, a Worker test suite on
  Miniflare, and an offline Playwright platform e2e run.
- **PWA platform screens**: `/s/:id` submission status with withdraw and the
  honest "approved after the next data build" message, `/developers` API
  documentation, and `/moderate` for the Access-gated queue, decisions, export
  and (admins) developer API keys; `/contribute` now submits directly and keeps
  the GitHub-issue/YAML path as a fallback.
- **PWA** (`apps/web`): map-first React 19 + Vite app with a persistent
  MapLibre map and responsive panel; place search with grouped typeahead;
  fare-first route options; step-by-step trip detail; a leg-by-leg walkthrough
  that states there is no realtime data; saved trips that reopen offline with
  their fare and dataset snapshot; and an About data screen driven by the BFF's
  provenance registry.
- **Community routes**: an in-app `/contribute` screen, a GitHub issue template
  and a `data/community/route-submissions.yaml` registry. Only maintainer-
  verified submissions are built into the feed; the API attributes affected legs
  to the `crowd-reports` provenance source.
- **BFF** (`services/api`): Fastify service exposing `/health`, `/sources`,
  `/search`, `/plan`, `/fares/quote` and `/fares/status`, with shared fare
  pricing, provenance on every itinerary and a clearly labelled walking fallback.
- **Routing** (`services/routing`): a pinned MOTIS 2.11.4 container with NCR and
  national configurations and a hash-aware import entrypoint.
- **Data pipeline** (`pipelines/`): download, OSM region selection, curated
  inventory and landmark resolution, GTFS/fare generation, publish, coverage
  reporting and a licence gate.
- **Data**: a provenance registry, LTFRB/rail fare matrices with effectivity and
  staleness rules, the curated jeepney/UV Express inventory, landmark aliases
  and the community submission registry, each validated against a JSON Schema.
- **Documentation**: a documentation index, architecture, API, data,
  pipeline, web-app and testing guides, per-workspace READMEs, a security policy
  and this changelog.
- **Quality gates**: `npm run check:docs` checks links, anchors, the docs index
  and reader-facing references; `npm run ci` runs lint, typecheck, offline tests,
  data validation, fare staleness and the documentation gate.

### Changed

- `/contribute` now submits anonymously to the platform API by default and shows
  a manage-token status link; the GitHub issue and YAML copy/download actions
  remain as the fallback for self-hosted or offline deployments.
- Community route review moved from a git-only registry edit to an Access-gated
  moderation queue whose approved rows are exported back into the committed
  registry; publication still requires committing the export, running the data
  build and uploading/indexing the artifacts.
- Documented the platform layer across the architecture, API, community, web-app,
  testing and development guides, and added a Cloudflare deployment runbook.
- Positioned the project as an independent, community-driven, open-source
  application with no institutional affiliation.
- Community routing is additive to OSM geometry: a collision is never silently
  overwritten, and no submission can invent coordinates, fares or dates.
- Updated web accessibility: AA contrast on the contribute status line and a
  keyboard-focusable submission preview.

### Fixed

- The Playwright suite now defaults to the browser its own version installed
  instead of a machine-specific path.

[Unreleased]: https://github.com/andrewhmir/BiyaHey/commits/main
