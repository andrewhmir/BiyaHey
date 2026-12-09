# Community routes

BiyaHey! is a community-powered commute app: the routes riders see are meant to
come from riders. This page is the contract for that community layer — what a
submission is, how it is moderated and verified, and how an approved route or
correction reaches the map without ever fabricating data.

## Three layers, one catalogue

The app is served from three route-data layers that are joined, never mixed up:

1. **The OSM/GTFS network** — roads, walking graph, stops, rail, ferry and the
   OSM route relations that the data build turns into the routing feed. This is
   the base geography.
2. **The curated inventory** — `data/routes/jeepney-inventory.yaml`, transcribed
   by hand from the OSM Wiki and marked `needs_verification: true` until an
   independent source corroborates each row.
3. **Community submissions** — this layer. A rider adds a jeepney / UV Express
   route the feed does not have, or corrects fields of one that exists. A
   moderator reviews the evidence before the submission is approved.

Community submissions **complement** the first two layers. They never overwrite
measured OSM geometry — the existing merge rule ("OSM wins a collision") still
holds — and they never invent coordinates or fares.

## Two ways a record reaches the registry

Both paths end at the same committed file and the same data build; they differ
only in how a record is collected and reviewed.

- **The web platform (default).** A rider submits anonymously from `/contribute`
  with optional photo evidence. The submission is held in the platform database,
  reviewed by a moderator in the Access-gated queue, and an admin exports the
  approved rows as registry YAML. An operator commits that YAML and runs the
  data build.
- **A maintainer pull request (self-hosted or offline).** A contributor adds a
  `pending` row to the registry and opens a PR, or sends the generated YAML
  through another channel. A maintainer verifies it in a follow-up change. This
  path stays available for deployments without the platform API, and for
  maintainers who prefer review in git.

The committed registry remains the versioned record either way; the platform
database is the operational queue that feeds it.

## Where submissions live

- **Operational state: Cloudflare D1.** The `submissions` table holds the queue
  and the decision: kind, status, payload, evidence URL, private notes, optional
  contact email, contributor handle, a peppered IP hash for quotas and abuse
  control, and the decision metadata. `submission_photos` indexes sanitized
  photos stored in R2, and `moderation_events` is the append-only audit trail.
- **Published state: `data/community/route-submissions.yaml`.** Schema
  [`data/community/schema/route-submissions.schema.json`](../data/community/schema/route-submissions.schema.json).
  This is the file the data build reads, and only `status: verified` rows affect
  the app or the routing feed.

A submission's platform status is one of `pending`, `approved`, `rejected`,
`changes_requested` or `withdrawn`. On export, an approved row becomes a
`status: verified` registry row with a verification block; nothing else is
exported. Pending and rejected rows stay in the operational database as the
audit trail and never appear in the committed file.

Every registry row carries:

| Field | Meaning |
|---|---|
| `id` | Stable submission id, `sub-<date>-<slug>`; unique in the file |
| `kind` | `route-add` or `route-correction` |
| `status` | `pending`, `verified` or `rejected` |
| `contributor` | Public handle or display name the rider chose (`anonymous` when none) |
| `submitted_at` | ISO date the rider submitted it |
| `evidence_url` | The https source the claim is based on (announcement, photo, operator post) |
| `route` | Full route row, present for `route-add` |
| `patch` | `target: {code, mode}` + the `fields` being corrected, for `route-correction` |
| `verification` | Required when `status: verified`: `verified_at`, `verified_by`, `method`, `note` |
| `notes` | Optional rider note, including fare observations that are not applied in v1 |

Evidence **photos** are not a registry field: they are attached to the platform
submission and served by the platform's media route. When an approval rested on
photos, the exported `evidence_url` points at the first public photo of the
approved submission. An optional `contact_email` is used only for moderation
follow-up; it is never exported and never shown publicly.

Contributions are dedicated to the public domain under **CC0-1.0**. That is what
the provenance registry's `crowd-reports` row states, and it is why the derived
GTFS feed can stay ODbL without a new share-alike obligation for the submitted
rows.

## Submission lifecycle

1. **Submitted** — the rider sends a route or correction from `/contribute`. The
   platform checks the bot token, the per-IP quotas and the duplicate window and
   stores the submission as `pending`. The rider receives a manage token and a
   status link; there is no account.
2. **In review** — a moderator opens the queue, reads the payload, evidence URL,
   notes and photos, and chooses one of three decisions:
   - **approve** — requires a verification method, a note of at least ten
     characters, and an evidence URL or at least one photo;
   - **reject** — requires a note;
   - **request changes** — requires a note, and the rider can attach new photo
     evidence and submit a new version while the submission is in this state.
   Every decision appends a `moderation_events` row naming the actor, role,
   action, note and timestamp.
3. **Closed** — the rider may withdraw a submission while it is still `pending`.
   An `approved`, `rejected` or `withdrawn` submission is terminal. A
   `changes_requested` submission accepts new evidence but cannot be edited in
   place; the rider sends a new version.
4. **Exported** — an admin downloads the approved rows as registry YAML, and the
   Worker validates the whole file against the registry schema before answering.
5. **Committed and built** — the operator commits the YAML and runs the data
   build. Only then do the rows become part of the feed.
6. **Live** — the next app build/upload serves the updated data. A route is never
   on the map merely because it was submitted or approved.

## Verification ladder

In the committed registry the ladder is `pending → verified` or
`pending → rejected`; in the platform queue the same decisions are recorded as
`approved`, `rejected` or `changes_requested`. A moderator moves a row only after
checking the evidence; `verification.method` records how:

- `field-observation` — a maintainer or trusted rider actually rode the route.
- `official-notice` — an LTFRB/DOTr/operator notice or franchise document.
- `second-source` — an independent published source agrees.
- `maintainer-review` — the submission corrects an obvious transcription error
  in the curated inventory and the evidence is unambiguous.

A verified row **must** carry the verification block; the schema enforces it.
`rejected` rows keep the reason in `notes` so the decision is auditable.

## How an approved route reaches riders

1. **Moderation.** A moderator approves the submission in `/moderate` with a
   method and a note. The approval is recorded, not published.
2. **Export → commit.** An admin downloads
   `GET /api/admin/community/export` (filename `route-submissions.yaml`). The
   response contains every approved row mapped to the registry shape as
   `status: verified`, and it is refused if the registry schema would reject it.
   The operator commits the file.
3. **Data build (Python).** `pipeline.inventory.load_route_catalogue()` loads the
   curated inventory, applies verified corrections in file order, appends
   verified additions, and rejects duplicate `code + mode` or a correction whose
   target does not exist. `publish` and `coverage` use this catalogue, so a
   verified route is built into the GTFS feed exactly like a curated one.
   A route needs at least two named landmarks that resolve to OSM stop features;
   otherwise the existing build guard skips it (an invisible route is worse than
   a rejected submission, so reviewers must check this before approving).
4. **Artifacts.** The same build writes the GTFS feed, the route index and the
   developer-API artifacts under `data/build/api/`. In the hosted platform the
   operator uploads them to the R2 `EXPORTS` bucket (`node scripts/r2-sync.mjs`);
   in the self-hosted shape they are mounted for the BFF and the router.
5. **Rebuild + router reload.** The feed is regenerated and the MOTIS container
   is recreated so it imports the new graph. Adding a row alone changes nothing
   until this step, which is deliberate: route data only affects riders after a
   reviewed, versioned build.
6. **BFF/Worker attribution.** At boot the BFF loads the same registry. It
   applies the same corrections to its wayfinding landmarks and route ids, and
   attributes every leg that used a community-shaped route to the
   `crowd-reports` source. The hosted Worker serves the same provenance rows and
   the developer API's `manifest.json` records the licences and sources of the
   published artifacts.
7. **PWA.** A leg whose sources include `crowd-reports` shows the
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
- **Only approved rows are exported and only verified rows are applied.** A
  pending or rejected submission never reaches the committed registry, the data
  build, the developer API or the map.
- **Evidence is private until approval.** Pending photos are visible only to
  authenticated moderators; the public media route answers only for photos of an
  approved submission. Uploads are sanitized server-side and the original bytes
  are never stored.
- **No rider accounts.** Submissions are anonymous: a bot check, a hidden
  honeypot, per-IP quotas, a 24-hour duplicate window and a blocklist are the
  anti-abuse layer, and a human still reviews every claim. The manage token is
  the only credential a rider holds.
- **PII stays out of the registry.** `contact_email` is optional, private and
  never exported; only the public contributor handle and the evidence appear in
  the committed file.
- **Road modes only in v1.** Jeepney and UV Express, matching the curated
  inventory's route-id prefixes (`jeep-`, `uv-`).
- **Commits, builds and deploys are operator-gated.** Nothing is pushed,
  rebuilt or deployed automatically; the export is a file the operator reviews.

## Submitting

**In the app:** open `/contribute`. For a new route, the first step is the route
as a picture — Start, the stops in travel order, End — and the map draws it while
you work: numbered pins joined by a dashed line that follows the streets the
router can trace. The dashed line is a sketch of the order, not the official
alignment. Add a point three ways: search the app's stop typeahead, use the
`Use "<query>"` row when the search cannot find the terminal, or drop a pin on
the map and name it (the name is what gets submitted, with a warning that the pin
is not a known stop).

After the line, fill in the details, add the evidence and send:

- **Evidence photos (optional, recommended).** Attach one to five pictures of the
  route — a terminal sign, a vehicle, a route board or a written notice. The
  browser downscales each to at most 1600 px on the long edge and re-encodes it
  as JPEG, which also strips location metadata; the platform validates, strips
  metadata again on the server and stores only the sanitized image. Photos are
  visible to moderators immediately and become public only if the submission is
  approved.
- **Evidence URL (optional).** An https link to a notice, operator post or
  public photo. A submission needs a URL or a photo before it can be approved.
- **Contributor handle (optional)** — the public name shown in the registry.
- **Notes (optional)** — including fare observations, which are reviewed rather
  than applied.
- **The CC0 consent**, which is required: contributions are dedicated to the
  public domain.

The primary action submits anonymously to the platform API. The screen then shows
a **manage token** and the status link `/s/<id>?token=<manageToken>`; the link is
the only way back to the submission, and only its hash is stored. Keep it: on the
device that submitted, the app also remembers it, so the status page opens
without the query string.

**Anti-abuse limits.** The platform enforces these per peppered IP hash; a
blocked client gets the documented error envelope, not a silent drop:

| Action | Limit |
|---|---|
| New submission | 5 per hour and 20 per day |
| Duplicate report (same kind, code, mode and endpoints) | Rejected for 24 hours, naming the existing submission |
| Photo upload | 30 per day; at most 5 photos and 40 MiB per submission |
| Status lookup | 60 per hour |
| Per-photo | 8 MiB, JPEG/PNG/WebP, at least 64 px per side, at most 40 MP |

**After submitting.** The status page shows `pending`, `approved`, `rejected`,
`changes_requested` or `withdrawn`, the moderator's note when there is one, and
the honest reminder that an approved route appears only after the next data
build. A still-pending submission can be withdrawn there; a
`changes_requested` one links back to `/contribute` for a new version.

**Fallback path.** If the platform API is unreachable — a self-hosted deployment
without a Worker, or a network failure — the same screen offers "Open a GitHub
issue" with a structured body and "Copy/Download YAML", which produce the exact
`pending` registry row. `VITE_COMMUNITY_REPO_URL` points that issue link at the
deployment's own repository/fork.

**What is sent.** The sketch's coordinates and stop ids never enter the
submission: the row carries stop *names* only, and the data build resolves them
against OSM stops exactly as it does for the curated inventory. The platform
stores the submission server-side, but the only personal data involved is the
optional contact email (private) and the optional public handle.

**As a pull request (maintainer path):** add a `pending` row to the registry,
run `npm run validate:data`, and open the PR. A maintainer then verifies it in a
follow-up change that flips `status` and adds the `verification` block.

## Moderating

Moderators sign in through Cloudflare Access in front of `/moderate` and
`/api/admin/*`; there are no app passwords. The Worker verifies the Access JWT
itself and maps the verified email to one of two roles:

- **moderator** — sees the queue, opens a submission and records a decision.
- **admin** — everything a moderator can do, plus API-key issuance and the
  community registry export.

The queue is filterable by status and cursor-paginated, newest first. A detail
shows the submitted payload, the evidence URL and photos, the contributor's
notes, and the decision history. Approving requires a verification method and a
note of at least ten characters; every decision is audited with the actor's
email, role, action, note and timestamp. A moderator can also add a value to the
blocklist (IP, email or device), which stores only a peppered hash.

Moderation is a review of evidence, not a vote: if the evidence does not show the
route, the decision is `rejected` or `changes_requested`, never "probably fine".
Contact emails are for follow-up only; they never go into the export, a commit,
an issue or a screenshot.

## Reviewer checklist

- The `evidence_url` or photos are reachable and actually show the route or
  correction; the route number, mode, terminals and stops match them.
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
- The export contains only approved rows and no contact email addresses.

## Current state

The committed registry starts empty (`submissions: []`), and the platform
database starts with no submissions. The rails are in place, but no route is
verified until a rider submits one and a moderator checks it. That is the honest
starting point; the first accepted rows will start appearing on the affected
trip legs, with their `crowd-reports` provenance and the community dataset card
already visible in About data.
