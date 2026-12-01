# Community routes

BiyaHey! is a community-powered commute app: the routes riders see are meant to
come from riders. This page is the contract for that community layer — what a
submission is, how it is verified, and how a verified route or correction reaches
the map without ever fabricating data.

## Two layers, one catalogue

The app is served from two route-data layers that are joined, never mixed up:

1. **The OSM/GTFS network** — roads, walking graph, stops, rail, ferry and the
   OSM route relations that the data build turns into the routing feed. This is
   the base geography.
2. **The curated inventory** — `data/routes/jeepney-inventory.yaml`, transcribed
   by hand from the OSM Wiki and marked `needs_verification: true` until an
   independent source corroborates each row.
3. **Community submissions** — this layer. A rider adds a jeepney / UV Express
   route the feed does not have, or corrects fields of one that exists. A
   maintainer verifies it against evidence before it is applied.

Community submissions **complement** the first two layers. They never overwrite
measured OSM geometry — the existing merge rule ("OSM wins a collision") still
holds — and they never invent coordinates or fares.

## Where submissions live

`data/community/route-submissions.yaml`, schema
[`data/community/schema/route-submissions.schema.json`](../data/community/schema/route-submissions.schema.json).
The file is the audit trail: `pending` and `rejected` rows stay in it, but
**only `status: verified` rows affect the app or the routing feed.**

Every row carries:

| Field | Meaning |
|---|---|
| `id` | Stable submission id, `sub-<date>-<slug>`; unique in the file |
| `kind` | `route-add` or `route-correction` |
| `status` | `pending`, `verified` or `rejected` |
| `contributor` | Public handle or display name the rider chose |
| `submitted_at` | ISO date the rider submitted it |
| `evidence_url` | The https source the claim is based on (announcement, photo, operator post) |
| `route` | Full route row, present for `route-add` |
| `patch` | `target: {code, mode}` + the `fields` being corrected, for `route-correction` |
| `verification` | Required when `status: verified`: `verified_at`, `verified_by`, `method`, `note` |
| `notes` | Optional rider note, including fare observations that are not applied in v1 |

Contributions are dedicated to the public domain under **CC0-1.0**. That is what
the provenance registry's `crowd-reports` row states, and it is why the derived
GTFS feed can stay ODbL without a new share-alike obligation for the submitted
rows.

## Verification ladder

`pending → verified` or `pending → rejected`. A maintainer moves a row only
after checking the evidence; `verification.method` records how:

- `field-observation` — a maintainer or trusted rider actually rode the route.
- `official-notice` — an LTFRB/DOTr/operator notice or franchise document.
- `second-source` — an independent published source agrees.
- `maintainer-review` — the submission corrects an obvious transcription error
  in the curated inventory and the evidence is unambiguous.

A verified row **must** carry the verification block; the schema enforces it.
`rejected` rows keep the reason in `notes` so the decision is auditable.

## How a verified route reaches riders

1. **Data build (Python).** `pipeline.inventory.load_route_catalogue()` loads the
   curated inventory, applies verified corrections in file order, appends
   verified additions, and rejects duplicate `code + mode` or a correction whose
   target does not exist. `publish` and `coverage` use this catalogue, so a
   verified route is built into the GTFS feed exactly like a curated one.
   A route needs at least two named landmarks that resolve to OSM stop features;
   otherwise the existing build guard skips it (an invisible route is worse than
   a rejected submission, so reviewers must check this before verifying).
2. **Rebuild + router reload.** The feed is regenerated and the MOTIS container
   is recreated so it imports the new graph. Adding a row alone changes nothing
   until this step, which is deliberate: route data only affects riders after a
   reviewed, versioned build.
3. **BFF (TypeScript).** At boot the BFF loads the same registry. It applies the
   same corrections to its wayfinding landmarks and route ids, and attributes
   every leg that used a community-shaped route to the `crowd-reports` source.
   `crowd-reports` then appears in the response's `sources[]` and in the
   provenance registry like any other dataset.
4. **PWA.** A leg whose sources include `crowd-reports` shows the
   "community-verified route" badge, and About data lists the dataset with its
   CC0 licence, coverage and attribution. Only verified rows can ever produce
   that badge, because unverified rows are never loaded into the catalogue.

## Guardrails (non-negotiable)

- **No invented data.** No coordinates, fares, effectivity dates or headways.
  Landmarks must be names that resolve to OSM stop features; a field the evidence
  does not publish stays `null`.
- **No silent overwrite.** A duplicate `code + mode` is an error. A correction
  targeting a missing route is an error naming the submission id. The build fails
  loudly instead of dropping a row.
- **A correction does not launder the route.** Patching a field of an inventory
  row leaves that row's `needs_verification` flag alone; the community record is
  the verification for the fields it touches, not for the whole route.
- **Fares are not applied in v1.** A rider fare observation belongs in `notes`;
  it is reviewed against the published matrix, never priced straight from a
  submission. Fare corrections are a later milestone with their own provenance
  rules.
- **Road modes only in v1.** Jeepney and UV Express, matching the curated
  inventory's route-id prefixes (`jeep-`, `uv-`).
- **Commits and rebuilds are operator-gated.** The verification steps in
  `CONTRIBUTING.md` apply; nothing is pushed or deployed automatically.

## Submitting

**In the app:** open `/contribute`. For a new route, the first step is the route
as a picture — Start, the stops in travel order, End — and the map draws it
while you work: numbered pins joined by a dashed line that follows the streets
the router can trace. The dashed line is a sketch of the order, not the official
alignment. Add a point three ways: search the app's stop typeahead, use the
`Use "<query>"` row when the search cannot find the terminal, or drop a pin on
the map and name it (the name is what gets submitted, with a warning that the pin
is not a known stop). After the line, fill in the details, add the evidence, and
choose "Open a GitHub issue" (a structured issue body is prefilled) or
"Download the YAML" to send it through another channel.

For a correction, the first step is finding the route: search the published
route catalog by number, name or terminal and confirm the pick. The second step
asks what is wrong — name and terminals, stops, roads, or service — and shows
only those fields, each blank with the current value as a placeholder, so the
patch contains only what you actually changed.

The sketch's coordinates and stop ids never enter the submission: the registry
row carries stop *names* only, and the data build resolves them against OSM
stops exactly as it does for the curated inventory. The app stores nothing
server-side. Self-hosted deployments point `VITE_COMMUNITY_REPO_URL` at their
own fork's issue tracker.

**As a pull request:** add a `pending` row to the registry, run
`npm run validate:data`, and open the PR. A maintainer then verifies it in a
follow-up change that flips `status` and adds the `verification` block.

## Reviewer checklist

- The `evidence_url` is reachable and actually shows the route/correction.
- `code`, `mode`, `name`, `endpoints` and `stop_landmarks` match the evidence;
  nothing is inferred.
- At least two landmarks resolve to OSM named stops; the route will not be
  skipped by the publish guard.
- No duplicate `code + mode`; a correction's `target` exists.
- `needs_verification` was not flipped for an inventory row by a correction.
- `npm run validate:data` passes; the pipeline community tests pass; the build
  report lists the route with its origin.
- The row is marked `verified` with `verified_at`, `verified_by`, `method` and a
  note that names the corroborating evidence.
- The data licence chain is intact: contributions CC0-1.0, feed ODbL, curated
  inventory CC BY-SA 2.0, and `crowd-reports` attribution present.

## Current state

The registry ships empty (`submissions: []`) — the rails are in place, but no
route is verified until a rider submits one and a maintainer checks it. That is
the honest starting point; the first accepted rows will start appearing on the
affected trip legs, with their `crowd-reports` provenance and the community
dataset card already visible in About data.
