# Changelog

All notable changes to BiyaHey! are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
the project intends to use [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
once it cuts tagged releases. Until then, the workspace packages stay at
`0.0.0` and everything below is the unreleased baseline on `main`.

## [Unreleased]

### Added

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
