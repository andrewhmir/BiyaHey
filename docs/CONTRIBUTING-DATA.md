# Contributing data

BiyaHey! is half app and half data. The routes, fares, landmarks and provenance
a rider sees are only as good as the people who check them, and this page is the
guide for contributing that half: what you can contribute, what evidence a
change needs, which licence applies, and what a maintainer will check before it
ships.

If you are contributing **code**, read [CONTRIBUTING.md](../CONTRIBUTING.md)
instead. The data reference — every file, field and schema — is in
[DATA.md](DATA.md); the build that consumes the data is in
[PIPELINES.md](PIPELINES.md). Route submissions have their own detailed page in
[COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md) — this page links to it rather than
repeating it.

## What you can contribute

| Contribution | Best route | Where it lands |
|---|---|---|
| A jeepney or UV Express route the feed is missing | the in-app `/contribute` form (anonymous submission, moderated queue), a GitHub issue, or a pull request | `data/community/route-submissions.yaml` after approval (workflow in [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md)) |
| A correction to an existing route (name, terminals, roads) | same | `data/community/route-submissions.yaml` as a `route-correction` after approval |
| A fare correction | GitHub issue first; a pull request once accepted | `data/fares/fares-2026-09-28.yaml` **and** `packages/shared/src/fares.ts` together |
| A landmark or an alias for a terminal | GitHub issue, or a pull request with the evidence | `data/routes/landmark-aliases.yaml` |
| A new dataset or source | GitHub issue; a pull request only after the licence is agreed | `data/provenance/sources.yaml` |
| A bug in generated data (a route missing, coverage wrong) | GitHub issue with the build-report excerpt | no file change; the build or the source data is fixed |

Route data is the most common contribution, so the workflow has its own page:
[COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md). The rest of this page covers the
rules that apply to all of it, then the specific path for each type.

## The evidence rule

**Never invent a fare, coordinate, date, headway or operator.** BiyaHey! is
honest about what it does not know, and the data must be too.

* If a source does not publish a value, the field stays `null`. A null means
  "not published", not "no such thing" — for example, `operator: null` means the
  source left it blank, not that the route has no operator.
* A provisional value is marked as provisional, never presented as official.
  The LRT-2 fare band is the standing example: it carries
  `needs_verification: true` and the app labels it estimated.
* Every row that transcribes a source carries the `source_url` of the exact
  section it came from, and the source registry records a `last_checked` date.
* The commit message or PR description names the source. A reviewer must be
  able to re-check the transcription without asking you.
* No invented coordinates for a route, no estimated route length, no headway the
  source does not publish, no fare from memory. If you rode the route and
  observed something, that is valid evidence only when a maintainer records it
  through the verification block described in
  [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md).

## Licence and terms

The licences are not decoration: they determine what the project may ship and
what a published feed must say.

| Data | Licence | What it means for you |
|---|---|---|
| Community route submissions | **CC0 1.0** | By submitting a row you dedicate it to the public domain; it adds no share-alike obligation to the feed |
| Curated jeepney/UV inventory | **CC BY-SA 2.0** | Transcribed from the OSM Wiki; the attribution must stay with the file and travels into the published feed |
| Generated GTFS feed | **ODbL 1.0** | A derived database of OpenStreetMap content; the notice ships inside the feed and must not be removed |
| Fares and rail tables | government public information, transcribed | Treated as government information without an explicit redistribution grant; never relicensed as BiyaHey! data |
| Documentation | **CC BY 4.0** | — |

Practical consequences:

* Do not paste a route list or a fare table from a source that does not permit
  reuse. Transcribing facts and citing the source is different from copying a
  database; if you are unsure, ask in the issue before opening a pull request.
* Never submit data you cannot license. A feed with no stated reuse grant stays
  in the never-shipped list in
  [data/provenance/PROVENANCE_NOTES.md](../data/provenance/PROVENANCE_NOTES.md).
* The full licence table and the required notice wording are in
  [data/LICENSE-DATA.md](../data/LICENSE-DATA.md).

## Privacy

The data is public and stays public, so keep personal data out of it.

* Use a **public handle or display name only**. The community registry stores
  no other personal data.
* Do not put a rider's real name, phone number, home address, plate number or
  similar in `contributor`, `notes`, a verification note or an evidence URL.
* Evidence must be public and reachable — a public operator post, an official
  notice, a public map feature. Do not link to a private account, a private
  upload or a screenshot of someone's personal data.
* The `/contribute` form has two paths. The default submit action sends the
  submission (and any evidence photos) anonymously to the platform API for
  moderation; the optional contact email is stored privately and never
  published. The fallback opens a prefilled GitHub issue or downloads a YAML
  file. The issue you open is public, so treat its body as public too.

## Step-by-step paths

### 1. Add or correct a community route

This is the rider-facing path. The short version:

1. Open `/contribute` in the app. For a new route, search the stop typeahead to
   sketch the route's stops on the map in travel order (the first stop is the
   start, the last is the end), then fill in the details and evidence. For a
   correction, pick "A correction to an existing route" and fill only the fields
   that change. The default send action submits anonymously to the platform API
   and shows you a private status link; attach a photo of the terminal or route
   board as evidence if you have one. If the API is unreachable, or you are on a
   self-hosted deployment without the platform, the same screen opens a GitHub
   issue describing the route and its evidence instead.
2. A moderator reviews the submission in the platform queue. The form's
   "Download the YAML" option produces the same `pending` row for the GitHub
   path; a maintainer adds it to `data/community/route-submissions.yaml`.
3. For a pull request, add the `pending` row yourself, run
   `npm run validate:data`, and open the PR.
4. A moderator or maintainer verifies it: in the platform the decision is
   recorded with a verification method and note, and an admin exports the
   approved row; in git the follow-up change flips `status` to `verified` and
   adds the `verification` block with `verified_at`, `verified_by`, `method`
   and a note naming the corroborating source.
5. Only after the export (or the git change) is committed and the data build
   runs does the route reach riders.

The full contract — the two-layer catalogue, the verification ladder, the
guardrails and the reviewer checklist — is in
[COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md). Read it before submitting: a route
needs at least two named landmarks that resolve to OSM stop features, or the
build will skip it.

### 2. Correct a fare

Fares are transcribed government information, not community submissions, and
they are mirrored in two places. A fare change is a contract change.

1. Open an issue with the publisher, the effective date and a reachable source
   (an LTFRB fare matrix, an operator notice, an official page).
2. Once a maintainer agrees the source is authoritative, the pull request edits
   **both** `data/fares/fares-2026-09-28.yaml` and
   `packages/shared/src/fares.ts`. A test fails if the two drift apart.
3. Update the matrix `effective_from` and the registry `last_checked` date.
4. Run, from the repository root:

   ```bash
   npm run validate:data
   npm run check:fares
   npm test
   ```

5. Paste the command output in the PR. If the new fare is provisional, say so in
   the row and comment rather than presenting it as official.

Current fare and rail values are listed in [DATA.md](DATA.md#datafaresfares-2026-09-28yaml).
If no authoritative per-station table exists, the value stays marked estimated —
exactly as the LRT-2 band does today.

### 3. Add a landmark or an alias

A landmark alias is a hand-checked pointer from a curated terminal name to a
specific OSM stop feature. It is a maintainer-style change because it requires a
built feed to check against.

1. Build the feed if you have not already:
   `npm run data:build -- --publish-only` (or `npm run data:build` when the
   extract is stale).
2. Find the stop in the built feed's `data/build/gtfs/gtfs.zip` `stops.txt`.
3. Confirm the same name exists as a named stop feature in
   `data/build/osm/ncr.osm.pbf`; that feature is the `osm_stop`.
4. Add an entry to `data/routes/landmark-aliases.yaml` with `landmark`,
   `osm_stop`, `stop_name`, `source` (the `stops.txt` line number) and a `note`
   explaining why this stop is the honest anchor.
5. Re-run the publish stage and confirm `landmark_aliases.used` in
   `data/build/build-report.json` names the alias.
6. Run `npm run validate:data`.

Never alias a road (a road is not a terminal) and never point a landmark at a
same-named place in another city: both invent corridors. The field reference is
in [DATA.md](DATA.md#datarouteslandmark-aliasesyaml).

### 4. Add or change a provenance source

Every dataset the app or the feed uses must be registered. Before adding one,
check that the source may be redistributed at all.

1. Open an issue naming the publisher, the licence and what the data would add.
2. If it is registered, add a row to `data/provenance/sources.yaml` with `id`,
   `name`, `publisher`, `url`, `licence_spdx`, `licence_url`, `coverage`,
   `last_checked`, `attribution` and `used_for`.
3. A value BiyaHey! computes itself is a `kind: derived` row instead: it needs
   `method`, must be `licence_spdx: NOASSERTION`, and must not carry a
   `licence_url`.
4. Add the id to the schema enum in
   `data/provenance/schema/sources.schema.json` if it is a new id.
5. Run `npm run validate:data` and, from `pipelines/`,
   `python -m pipeline.cli licence-gate`.

If a source is not redistributable, do not register it — it belongs in the
never-shipped list in
[data/provenance/PROVENANCE_NOTES.md](../data/provenance/PROVENANCE_NOTES.md),
which is also where the reviewer checklist for a new source lives.

### 5. Suggest a dataset

Open an issue with:

* the publisher and the exact licence or terms;
* a link to the data and its coverage;
* what it would improve (routes, stops, geocoding, boundaries, schedules);
* whether it can be redistributed and under what attribution.

A suggested dataset ships only after its licence is recorded in the registry and
the licence gate passes. If it cannot be redistributed it is documented as
internal-only comparison material, never added to a build.

### 6. Report a bug in generated data

If a route is missing from the map, a fare looks wrong, or a coverage number
seems off:

1. Open an issue describing the expected and actual result.
2. Include the evidence: an excerpt from `data/build/build-report.json` (the
   skip reason, the `coverage.missing` entry, the ingest counter), the feed's
   sha256 from `data/build/manifest.json`, and the command you ran.
3. Do not attach the ~612 MB OSM extract or the whole `data/build/` tree; the
   report excerpt is enough to reproduce the decision.

Then a maintainer decides whether the fix is a source-data correction, a new
landmark alias, or a pipeline change.

## Verification ladder

Every value is checked against the evidence before it ships. The community route
ladder is described in full in [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md); in
general the rungs are:

| Rung | What is true |
|---|---|
| Source | a publisher or operator actually states the value |
| Transcription | the row matches the source, with no inferred field |
| Corroboration | a second independent source, a field observation, or an official notice agrees |
| Verified | a maintainer has recorded the corroborating evidence in the row |

For a community submission, the maintainer records the corroboration method as
`field-observation`, `official-notice`, `second-source` or `maintainer-review`,
and the note must name the corroborating source (never a bare "verified"). For
transcribed data, `needs_verification: true` stays in place until a second source
is recorded in the commit message. A value that never gets past transcription is
still shipped as provisional, labelled as such, and never described as official.

## Maintainer review checklist

Before accepting a data change, a maintainer checks:

- `npm run validate:data` passes, and the pipeline tests pass for a change under
  `pipelines/`.
- The registry-mode licence gate passes, and the licence chain is intact:
  community rows CC0 1.0, feed ODbL 1.0, curated inventory CC BY-SA 2.0, and the
  `crowd-reports` attribution present where it applies.
- The evidence URL is reachable and actually shows the claimed value.
- No field was inferred: absent values are `null`, not guessed, and no
  coordinate, fare, date or headway was invented.
- A route submission has at least two landmarks that resolve to OSM stop
  features; a correction's target exists and does not duplicate a `code + mode`.
- `needs_verification` was not flipped for a transcribed row by an unrelated
  correction.
- No personal data and no generated artifact is committed (`data/build/`,
  `data/snapshots/`, `*.osm.pbf`).
- The commit message or PR description names the corroborating source and
  explains *why* the change is right.
- The change is focused and, for fares, edits the matrix and the shared fare
  engine together.

The route-specific version of this checklist, including the guardrails that must
stay non-negotiable, is in [COMMUNITY-ROUTES.md](COMMUNITY-ROUTES.md).

## What happens after acceptance

A merged data change does not reach riders by itself; the build does:

1. **Validate** — the change passes the schema and licence checks in CI.
2. **Build** — a maintainer rebuilds the feed:
   `npm run data:build -- --publish-only` for a data-only change, or
   `npm run data:build` when the extract must be refreshed.
3. **Gate** — the artifact licence gate reads the written feed back and checks
   the ODbL and CC BY-SA notices; the build report records the change.
4. **Publish** — the artifacts under `data/build/` are the ones the BFF and the
   router mount.
5. **Reload the router** — MOTIS imports its graph at startup, so the routing
   container is recreated before the new data is served.
6. **Provenance in the app** — `GET /sources` and per-itinerary `sources[]` show
   the dataset, and a leg shaped by a verified community route shows the
   community-verified badge and the `crowd-reports` attribution.

Adding a row alone changes nothing until the build and reload happen. That is
deliberate: route data only affects riders after a reviewed, versioned build.
Commits, tags and deploys are operator-gated; nothing is pushed or deployed
automatically.

## Review and pull-request expectations

- **One focused change per pull request.** A route, a fare, or a source — not
  three unrelated data edits.
- **Cite the source.** The PR description names the publisher, the URL and the
  date you checked it, and quotes the values as published.
- **Show the checks.** Paste the output of the commands you ran; do not just say
  it passes.
- **No generated data.** Never commit `data/build/`, `data/snapshots/` or a
  `*.osm.pbf`. They are gitignored for a reason.
- **Conventional Commits**, with a `data` or `docs` scope where it fits, as
  described in [CONTRIBUTING.md](../CONTRIBUTING.md).
- **Disclose AI assistance** if you used it, per
  [AI_DISCLOSURE.md](../AI_DISCLOSURE.md). You are accountable for every value
  you submit.
- **Expect questions.** A reviewer may ask for a second source, a landmark
  check, or a smaller change. That is the quality bar, not a rejection.

If you are unsure which path a contribution belongs to, open an issue and ask;
it is cheaper than a rejected pull request.
