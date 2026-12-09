# Documentation

BiyaHey! is documented for the people who use it, the people who contribute
code, and the people who contribute the data it runs on. This page is the map:
start with the reading path for your role, then jump to the reference you need.

The documentation is offered under **CC BY 4.0** (see
[data/LICENSE-DATA.md](../data/LICENSE-DATA.md) for the full licence table).
Every relative link, heading anchor and page in this directory is checked by
`npm run check:docs`, which also runs in `npm run ci`.

## Reading paths

| If you are… | Start here | Then read |
|---|---|---|
| Evaluating or running the app | [README](../README.md) | [INTEGRATION](INTEGRATION.md), [FAQ](FAQ.md) |
| Contributing code | [CONTRIBUTING](../CONTRIBUTING.md) | [ARCHITECTURE](ARCHITECTURE.md), [DEVELOPMENT](DEVELOPMENT.md), [TESTING](TESTING.md) |
| Working on the PWA | [WEB-APP](WEB-APP.md) | [API](API.md), [TESTING](TESTING.md) |
| Contributing data | [CONTRIBUTING-DATA](CONTRIBUTING-DATA.md) | [DATA](DATA.md), [COMMUNITY-ROUTES](COMMUNITY-ROUTES.md) |
| Building or operating a deployment | [INTEGRATION](INTEGRATION.md) | [CLOUDFLARE](CLOUDFLARE.md), [PIPELINES](PIPELINES.md), [API](API.md), [PERFORMANCE](PERFORMANCE.md) |
| Reviewing data or licensing | [DATA](DATA.md) | [COMMUNITY-ROUTES](COMMUNITY-ROUTES.md), [data/LICENSE-DATA.md](../data/LICENSE-DATA.md), [data/provenance/PROVENANCE_NOTES.md](../data/provenance/PROVENANCE_NOTES.md) |

## Understanding the system

| Document | What it covers |
|---|---|
| [ARCHITECTURE](ARCHITECTURE.md) | Components, the self-hosted and Cloudflare shapes, request lifecycles (including a submission), data flow, storage boundaries, design constraints, failure modes |
| [WEB-APP](WEB-APP.md) | The React PWA: screens (including submit, status, developers and moderation), routing and URL state, data layers, map, i18n, offline behaviour |
| [API](API.md) | The HTTP contract of both shapes: BFF planner/data routes, the Worker's anonymous submission/media/moderation API, the versioned developer `/v1` API, errors, caching, quotas |
| [DATA](DATA.md) | Every committed dataset, its schema, fields, provenance, licences and generated artifacts |
| [PIPELINES](PIPELINES.md) | The Python data build: stages, CLI, artifacts, licence gates, runbook and troubleshooting |
| [PERFORMANCE](PERFORMANCE.md) | Measured load performance and the cache/serving strategy |
| [INTEGRATION](INTEGRATION.md) | Self-hosting: services, configuration, deployment shape, PWA install |
| [CLOUDFLARE](CLOUDFLARE.md) | Hosted platform deployment: Cloudflare account, D1, R2, Access, Turnstile, the VPS tunnel and planner gate, deploy, rollback and backups |

## Working on the project

| Document | What it covers |
|---|---|
| [DEVELOPMENT](DEVELOPMENT.md) | Local stack (BFF and Worker), commands, environment variables, data build, routes and screens |
| [TESTING](TESTING.md) | Unit, Worker/Miniflare, integration, browser e2e, platform e2e, pipeline and data checks, CI gates, writing tests |
| [CONTRIBUTING-DATA](CONTRIBUTING-DATA.md) | How to contribute routes, fare corrections, landmarks and provenance, and what evidence is required |
| [COMMUNITY-ROUTES](COMMUNITY-ROUTES.md) | The rider route-submission layer: registry, verification ladder, guards, reviewer checklist |
| [FAQ](FAQ.md) | Short answers about realtime data, coverage gaps, privacy, licences and contribution paths |

## Project and community

| Document | What it covers |
|---|---|
| [README](../README.md) | Product overview, features, screenshots, quick start, licence table |
| [CONTRIBUTING](../CONTRIBUTING.md) | Setup, commands, conventions, PR and disclosure expectations |
| [CODE_OF_CONDUCT](../CODE_OF_CONDUCT.md) | Community standards |
| [SECURITY](../SECURITY.md) | Reporting vulnerabilities, threat model, supported versions |
| [AI_DISCLOSURE](../AI_DISCLOSURE.md) | How AI assistance is disclosed and verified |
| [CHANGELOG](../CHANGELOG.md) | Notable changes to the project |

## Component and workspace READMEs

| README | Component |
|---|---|
| [apps/web/README.md](../apps/web/README.md) | The Vite/React PWA workspace |
| [services/api/README.md](../services/api/README.md) | The Fastify BFF |
| [services/worker/README.md](../services/worker/README.md) | The Cloudflare Worker: platform API, media, moderation, `/v1` and the planner proxy |
| [services/routing/README.md](../services/routing/README.md) | The pinned MOTIS routing service |
| [infra/vps/README.md](../infra/vps/README.md) | The VPS side of the Cloudflare deployment: MOTIS, BFF, planner gate, tunnel and systemd units |
| [packages/shared/README.md](../packages/shared/README.md) | Shared DTOs, fare engine and provenance helpers |
| [pipelines/README.md](../pipelines/README.md) | The Python data pipeline |
| [data/README.md](../data/README.md) | Orientation to the data tree and schemas |
| [scripts/README.md](../scripts/README.md) | Dev, build, validation and performance scripts |

## Licences of the documentation

`docs/`, `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
`AI_DISCLOSURE.md`, `SECURITY.md` and `CHANGELOG.md` are offered under
**CC BY 4.0**, including the screenshots in `docs/screenshots/`. Code is MIT;
data licences are in [data/LICENSE-DATA.md](../data/LICENSE-DATA.md).
