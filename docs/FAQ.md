# FAQ

Short, honest answers. Each one links to the document that owns the detail.

## Is there realtime data?

No. There are no live vehicle positions and no live ETAs anywhere in the app.
Routes, schedules and fares are planned data, and the walkthrough screen says so
explicitly. See [ARCHITECTURE](ARCHITECTURE.md) and the README's
"Known limits" section.

## Why is a route or a fare missing?

The feed is built from OpenStreetMap and a hand-transcribed route inventory, and
coverage is uneven, especially outside Metro Manila. Some legs have no published
fare and show "fare not published"; the LRT-2 fare band is provisionally
transcribed. The app shows a labelled walking estimate when no transit chain
exists instead of inventing a ride. Details: [DATA](DATA.md) and
[INTEGRATION](INTEGRATION.md).

## How do I add a route or correct one?

Use the in-app **/contribute** screen. The default action submits anonymously to
the platform API, with optional photos as evidence, and gives you a private
status link to follow the review. A moderator checks the evidence in the
Cloudflare Access-gated queue before a route is built into the feed; only
approved rows are exported and only `verified` rows reach the map. The "Community
route submission" GitHub issue and the downloaded YAML remain as the fallback for
self-hosted or offline use. The full workflow, evidence rules and licence terms
are in [CONTRIBUTING-DATA](CONTRIBUTING-DATA.md) and
[COMMUNITY-ROUTES](COMMUNITY-ROUTES.md).

## How do I correct a fare?

Fares are transcribed from published LTFRB/LRTA/LRMC/MRT-3 material with an
effectivity date; they are never priced from a rider's memory. Open a
"Data correction" issue or follow [CONTRIBUTING-DATA](CONTRIBUTING-DATA.md)
with the published source. Provisional rows stay marked
`needs_verification: true` until a maintainer corroborates them.

## Does BiyaHey! track me or store my trips?

No account system, and your trips are not stored server-side. Saved trips and
the plan cache live in your browser's local/session storage, and location is only
requested when you tap the locate control. The map style and tiles come from
external services, as described in [WEB-APP](WEB-APP.md) and
[PERFORMANCE](PERFORMANCE.md).

The one thing you can choose to store server-side is a route submission: it is
anonymous (the manage token is the only credential, and only its hash is kept),
any evidence photos are private until a moderator approves them, and an optional
contact email is never published. The fallback GitHub-issue/YAML path stores
nothing server-side.

## Can I self-host it?

Yes. There are two deployment shapes. The self-hosted one is a static PWA plus
the Fastify BFF, the MOTIS router and a data build you run yourself; the
deployment contract, required configuration and health checks are in
[INTEGRATION](INTEGRATION.md), and the data build is in
[PIPELINES](PIPELINES.md). The hosted platform runs the PWA and API on one
Cloudflare Worker with D1, R2, Cloudflare Access and Turnstile, keeping only
MOTIS and the BFF on a VPS behind a Tunnel; the runbook is
[CLOUDFLARE](CLOUDFLARE.md).

## What licences apply?

Code is **MIT**. Documentation and screenshots are **CC BY 4.0**. The generated
GTFS feed is **ODbL 1.0** (derived from OpenStreetMap), the curated jeepney/UV
inventory is **CC BY-SA 2.0**, community route submissions are **CC0 1.0**, and
government fare information is reproduced with attribution and effectivity
dates. The authoritative table is [data/LICENSE-DATA.md](../data/LICENSE-DATA.md).

## How is the data verified?

Every dataset is registered in `data/provenance/sources.yaml` with its licence,
publisher, coverage and last-checked date; `npm run validate:data` validates the
files against JSON Schemas; the licence gate blocks non-redistributable
datasets; and rider contributions are verified by a maintainer before use.
See [DATA](DATA.md) and [COMMUNITY-ROUTES](COMMUNITY-ROUTES.md).

## Why is the app in Taglish by default?

The default voice is Taglish, with an English toggle, because that is how the
intended riders speak. All copy goes through the translation layer; see
[WEB-APP](WEB-APP.md) for the convention and how to add a locale string.

## Is AI used in this project?

Yes, openly. AI assistance is disclosed per pull request and verified by a human
maintainer; invented data or test results are explicitly out of bounds. Read
[AI_DISCLOSURE](../AI_DISCLOSURE.md).

## How do I report a bug, request a feature, or report a security issue?

Use the repository's issue templates for bugs, features and data corrections.
For a vulnerability, do **not** open a public issue — follow
[SECURITY](../SECURITY.md).
