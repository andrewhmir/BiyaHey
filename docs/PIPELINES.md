# Data pipelines

`pipelines/` is the Python data build behind BiyaHey!. It turns licensed public
inputs — the OpenStreetMap Philippines extract, the curated jeepney/UV Express
inventory, verified community route submissions and the hand-transcribed fare
matrix — into the artifacts the BFF and the MOTIS router read: a GTFS feed, a
provenance manifest, a build report and a regional coverage report. Everything
it writes lands under the gitignored `data/build/` and is never committed.

The data the build reads is documented file by file in [DATA.md](DATA.md). How
to change that data is in [CONTRIBUTING-DATA.md](CONTRIBUTING-DATA.md). The rest
of the local stack is in [DEVELOPMENT.md](DEVELOPMENT.md).

## Staging architecture

The build is five offline-capable stages, all reached through
`python -m pipeline.cli <stage>`:

```
download ──► osm ──► publish ──► coverage ──► licence-gate
(network)   (offline) (offline)  (offline)    (offline)
```

| Stage | Reads | Writes | Network |
|---|---|---|---|
| `download` | the Geofabrik Philippines URL | `data/build/philippines-latest.osm.pbf` | yes |
| `osm` | the downloaded extract, a taginfo snapshot | `data/build/osm/<slug>.osm.pbf`, `data/build/osm/coverage.json` | no |
| `publish` | region extract, landmark extract, inventory, community registry, fare matrix, aliases, provenance registry | `gtfs/gtfs.zip`, `manifest.json`, `build-report.json`, `coverage-regional.json`, `tricycle-terminals.json` | no |
| `coverage` | inventory and a built feed | stdout (or JSON with `--json`) | no |
| `licence-gate` | a manifest and its feed, or the provenance registry | stdout; non-zero exit on failure | no |

`npm run data:build` chains `download → osm → publish` and then prints the router
reload command. The `coverage` and `licence-gate` stages are separate checks:
CI runs `licence-gate` in registry mode on every change under `data/` or
`pipelines/`, and a release or acceptance run adds the feed-mode gate and the
coverage measurement.

The download is deliberately its own stage: importing a pipeline module never
touches the network, and no test downloads anything.

## Requirements and virtualenv setup

The pipeline targets **Python 3.10** (the version CI installs and the version the
pinned dependencies were chosen for). Create a virtualenv once, from the
repository root:

```bash
python -m venv pipelines/.venv
pipelines/.venv/bin/pip install -r pipelines/requirements.txt
# Windows:
pipelines\.venv\Scripts\pip.exe install -r pipelines\requirements.txt
```

`scripts/data-build.mjs` resolves that interpreter itself
(`pipelines/.venv/bin/python`, or `pipelines\.venv\Scripts\python.exe` on
Windows). A virtualenv on a filesystem that cannot store executable bits
(a read-only mount, some network drives) will fail at `pip install`; create it
somewhere writable and point the wrapper at it, or run the CLI with any Python
3.10 interpreter that has the requirements installed.

The pinned dependencies are:

| Package | Pin | Used for |
|---|---|---|
| `osmium` | 4.0.2 | pyosmium bindings: reads and clips `.osm.pbf` |
| `PyYAML` | 6.0.2 | reads the committed YAML data files |
| `jsonschema` | 4.23.0 | validates generated artifacts |
| `pytest` | 8.3.3 | the offline test suite |
| `requests` | 2.32.3 | the explicit `download` stage only (imported lazily) |

pyosmium 4.0.2 installs no `osmium` console script, and the build does not
assume an `osmium-tool` binary. Bbox clipping is implemented in Python with
pyosmium's `FileProcessor` (see [`pipeline/osm.py`](../pipelines/pipeline/osm.py)),
and [`tests/test_osm.py`](../pipelines/tests/test_osm.py) runs it against a
committed fixture.

## Region selectors

The `osm` stage takes a region selector and writes `<out>/osm/<slug>.osm.pbf`.
The `bbox` form is CLI-only; `npm run data:build` drives the two named regions.

| Selector | Behaviour | Extract written | When to use it |
|---|---|---|---|
| `ncr` (default) | clips the national extract to the Metro Manila bbox | `data/build/osm/ncr.osm.pbf` | the normal NCR build and the feed MOTIS serves by default |
| `ph` | copies the national extract unchanged — no clip, no second download | `data/build/osm/ph.osm.pbf` | a national build, publishing into `data/build/gtfs/ph` |
| `bbox:min_lat,min_lon,max_lat,max_lon` | clips to an explicit box | `data/build/osm/bbox.osm.pbf` | an ad-hoc area; not used by `npm run data:build` |

The interface bbox order is `min_lat,min_lon,max_lat,max_lon`. When an
osmium/GeoJSON text form is needed (and for `coverage.json`), the pipeline
renders `lon,lat,lon,lat` instead, via `bbox_text()`.

The name `ncr` is also the default for `publish`: `--pbf` defaults to
`data/build/osm/ncr.osm.pbf`.

## CLI reference

Run the CLI from `pipelines/` with the virtualenv interpreter; `pyproject.toml`
puts `pipelines/` on the import path for pytest, and the package is imported by
module name. Every stage prints one-line progress and returns:

* `0` — success;
* `1` — the licence gate failed, or `coverage` measured below its threshold;
* `2` — a missing or invalid input, reported as one `error:` line on stderr,
  never a traceback.

### `download`

Fetches the Geofabrik Philippines extract. Network access is required and this
stage never runs in tests or CI.

| Flag | Default | Meaning |
|---|---|---|
| `--dest` | `data/build/philippines-latest.osm.pbf` (relative to the current directory) | destination `.osm.pbf`; parent directories are created |

### `osm`

Selects the region extract and writes the coverage report. Offline.

| Flag | Default | Meaning |
|---|---|---|
| `--pbf` | required | the downloaded national extract |
| `--out` | required | build directory; writes `<out>/osm/` |
| `--taginfo` | required | a taginfo snapshot, e.g. `tests/fixtures/taginfo_philippines.json` |
| `--region` | `ncr` | `ncr`, `ph`, or `bbox:min_lat,min_lon,max_lat,max_lon` |

The taginfo snapshot is read and schema-validated **before** the clip runs, so a
typo, malformed JSON or stale snapshot shape fails in milliseconds and before
any build directory is created. The stage prints the resolved region, the
relation counts by mode, the PTV2 share and the snapshot date.

### `publish`

Resolves the curated and community catalogue, merges it with the OSM routes,
builds the GTFS feed with fare tables, and writes the manifest, the build report,
the regional coverage report and the tricycle-terminal artifact. Offline.

| Flag | Default | Meaning |
|---|---|---|
| `--pbf` | `data/build/osm/ncr.osm.pbf` | the region extract |
| `--landmarks-pbf` | the `--pbf` extract | extract used for curated-terminal and tricycle-terminal resolution. A national build passes `data/build/osm/ncr.osm.pbf`, because the curated inventory is NCR-only; a missing file fails the build rather than silently skipping resolution |
| `--out` | `data/build` | build directory |
| `--inventory` | `data/routes/jeepney-inventory.yaml` | curated inventory |
| `--fares` | `data/fares/fares-2026-09-28.yaml` | fare matrix |
| `--sources` | `data/provenance/sources.yaml` | provenance registry |
| `--aliases` | `data/routes/landmark-aliases.yaml` | hand-checked landmark aliases |
| `--no-aliases` | off | resolve curated landmarks by exact OSM stop name only |
| `--built-at` | now | ISO-8601 UTC timestamp recorded in the manifest and report |

What `publish` does, in order:

1. loads and gates the provenance registry — a blocked dataset or a lost ODbL
   notice fails before any artifact is written;
2. validates the landmark aliases, then reads named stop features and mapped
   tricycle/motorcycle-taxi terminals from the landmark extract;
3. loads the curated inventory plus verified community submissions
   (`load_route_catalogue`) and resolves every terminal through the landmark
   resolver, consulting an alias only when the exact name misses;
4. reads the OSM route relations, excludes route families the app cannot price,
   and builds the OSM feed to learn which OSM route ids the builder actually
   wrote;
5. lowers curated route and stop ids, merges the catalogue (an OSM route wins a
   collision with measured geometry), and builds the final GTFS feed with the
   fare tables attached;
6. reconciles the per-route records, writes `gtfs/gtfs.zip`, builds and
   self-checks the manifest (which reads the ODbL and CC BY-SA notices back out
   of the written zip), then writes the manifest, build report and regional
   coverage report;
7. writes `tricycle-terminals.json` in the output directory and, when the output
   is under `data/build`, the canonical copy at the build root.

### `coverage`

Compares the curated inventory with the routes a built feed actually carries,
using case-insensitive route ids so the inventory's published case
(`jeep-T101`) matches the feed's lowercased id (`jeep-t101`). Exits `1` when the
percentage is below `--threshold`.

| Flag | Default | Meaning |
|---|---|---|
| `--inventory` | `data/routes/jeepney-inventory.yaml` | curated inventory |
| `--feed` | `data/build/gtfs/gtfs.zip` | the built feed to measure |
| `--threshold` | `60.0` | minimum modelled percentage that passes |
| `--json` | off | print the report as JSON instead of a summary |

### `licence-gate`

Two modes:

* **manifest mode** (`--manifest <path>`) gates a built manifest and reads the
  GTFS artifact it names: the feed must state the ODbL notice and, when
  wiki-derived inventory rows are present, the CC BY-SA 2.0 inventory
  attribution inside the zip;
* **registry mode** (no `--manifest`) gates the committed provenance registry,
  needs no build output, and is the mode CI runs.

| Flag | Default | Meaning |
|---|---|---|
| `--manifest` | none (registry mode) | built manifest JSON to gate |
| `--sources` | `data/provenance/sources.yaml` | registry used in registry mode |

A gate failure prints one `licence-gate: FAIL:` line and exits `1`. Invalid
input exits `2`.

### Example sequence

Run from `pipelines/`; paths are relative to that directory:

```bash
.venv/bin/python -m pipeline.cli download \
  --dest ../data/build/philippines-latest.osm.pbf
.venv/bin/python -m pipeline.cli osm \
  --pbf ../data/build/philippines-latest.osm.pbf \
  --out ../data/build \
  --taginfo tests/fixtures/taginfo_philippines.json
.venv/bin/python -m pipeline.cli publish
.venv/bin/python -m pipeline.cli coverage --threshold 60
.venv/bin/python -m pipeline.cli licence-gate --manifest ../data/build/manifest.json
```

`npm run data:build` runs exactly these steps for you with absolute paths.

## The one-command build

From the repository root:

```bash
npm run data:build                     # download → NCR clip → publish
npm run data:build -- --skip-download  # reuse the downloaded extract
npm run data:build -- --publish-only   # reuse the region extract, rebuild the feed
npm run data:build -- --region ph      # national feed, published beside the NCR one
```

| Flag | Effect |
|---|---|
| none | full NCR chain; the download is ~612 MB and needs network |
| `--skip-download` | reuse `data/build/philippines-latest.osm.pbf`; fail if it is missing |
| `--publish-only` | reuse the region extract; skip both the download and the `osm` stage |
| `--region ph` | national chain; reuses the downloaded national extract when present, copies it unchanged, and publishes into `data/build/gtfs/ph` |

Regional behaviour worth knowing:

* the national feed publishes into `data/build/gtfs/ph` so it never overwrites
  the NCR feed at `data/build/gtfs`;
* a national publish needs the NCR clip for curated landmark resolution, because
  the curated inventory is NCR-only. The wrapper fails early with the reason if
  `data/build/osm/ncr.osm.pbf` is missing — build the NCR region first;
* the wrapper always passes `--aliases data/routes/landmark-aliases.yaml`;
* `tricycle-terminals.json` is promoted to the build root
  (`data/build/tricycle-terminals.json`) for both region layouts, because the
  BFF reads that canonical path regardless of region.

After any build it prints the next step: MOTIS imports its graph at container
startup, so the routing service must be recreated before riders see new data.

## Inputs, artifacts and outputs

| Kind | Path | Produced by | Committed |
|---|---|---|---|
| provenance registry | `data/provenance/sources.yaml` | hand-maintained | yes |
| curated inventory | `data/routes/jeepney-inventory.yaml` | hand-transcribed | yes |
| landmark aliases | `data/routes/landmark-aliases.yaml` | hand-checked | yes |
| community registry | `data/community/route-submissions.yaml` | riders + maintainers | yes |
| fare matrix, rail tables, free rides | `data/fares/*.yaml` | hand-transcribed | yes |
| downloaded extract | `data/build/philippines-latest.osm.pbf` | `download` | no |
| region extract | `data/build/osm/ncr.osm.pbf`, `data/build/osm/ph.osm.pbf` | `osm` | no |
| OSM coverage report | `data/build/osm/coverage.json` | `osm` | no |
| GTFS feed | `data/build/gtfs/gtfs.zip` (NCR); `data/build/gtfs/ph/gtfs/gtfs.zip` (national) | `publish` | no |
| manifest | `data/build/manifest.json` (national: `data/build/gtfs/ph/manifest.json`) | `publish` | no |
| build report | `data/build/build-report.json` (national: same nest) | `publish` | no |
| regional coverage | `data/build/coverage-regional.json` (national: same nest) | `publish` | no |
| tricycle terminals | `data/build/tricycle-terminals.json`, plus the region copy | `publish` | no |
| dated feed snapshots | `data/snapshots/` | none — reserved for an operator archive | no |

`data/build/` and `data/snapshots/` are gitignored. `npm run validate:data`
skips both directories: they hold generated output with no schemas.

### `gtfs/gtfs.zip`

The routing artifact MOTIS imports. It contains the standard GTFS tables the
builder writes (`agency`, `routes`, `stops`, `trips`, `stop_times`, `shapes`,
`calendar`, `feed_info`), the fare tables the publish stage attaches
(`fare_attributes.txt`, `fare_rules.txt`), and `LICENSE-DATA.txt`. The licence
file carries the exact ODbL 1.0 attribution and, because the merged feed
contains rows transcribed from the CC BY-SA 2.0 OSM Wiki inventory, the exact
inventory attribution as a separate section. Zip entries use a fixed timestamp,
so rebuilding the same inputs produces byte-identical output — the manifest
hashes it.

### `manifest.json`

The machine-readable answer to "what data did this come from, under which
licence, and what exactly did we ship?":

```json
{
  "built_at": "<ISO-8601 UTC>",
  "engine": { "name": "motis", "version": "v2.11.4" },
  "datasets": [
    { "id": "osm", "path": "...", "sha256": "...", "licence_spdx": "ODbL-1.0" }
  ],
  "attributions": ["<required attribution text>"]
}
```

`datasets` records each input the build hashed (the OSM extract, the inventory,
the fare matrix) and the generated zip, which is licensed by the OSM source
because the feed is a derived database of ODbL content. `attributions` lists
each used source's attribution in registry row order, deduplicated.

### `build-report.json`

The operational report: what entered the feed, what was skipped and why, and the
counters that make a gap auditable. It carries at least

| Field | Meaning |
|---|---|
| `curated_routes_total` | inventory rows considered |
| `curated_routes_modelled` | curated rows that entered the feed themselves |
| `curated_routes_skipped` | `{code, reason}` for each skipped row |
| `coverage` | `{total, modelled, pct, missing}` over the inventory |
| `landmark_unresolved` | `{route_code, landmark}` pairs the resolver could not place |
| `landmark_aliases` | `{path, total, used, invalid}` — only aliases that changed resolution are "used" |
| `osm_routes_total`, `osm_routes_skipped` | OSM relation counts |
| `excluded_routes_total`, `excluded_routes` | route families kept out of the v1 feed, with one reason each |
| `blocked_datasets_checked` | always `true` |
| `osm_ingest` | the route-ingest counters, including duplicate-direction drops, collisions, fallbacks and skipped members |
| `tricycle_terminals` | `{path, canonical_path, extract, count, by_kind}` |
| `curated_routes` | per-row records with `source_url`, `needs_verification`, `origin` and, for community rows, `community_submission_id` |
| `fare_tables` | emitted fare rows, route rules and the unrepresentable rows |

The two coverage numbers answer different questions: `curated_routes_modelled`
asks "did this curated entry enter the feed?", while `coverage.modelled` asks
"does the feed carry a route for this inventory row?" — which can be higher when
an OSM relation already supplies the corridor with real geometry.

### `coverage-regional.json`

An additive artifact beside the manifest. It carries the feed's route/stop/trip
totals and sha256, the per-region and per-island-group counts, the curated
coverage report embedded verbatim, and `built_at`. Region assignment uses
axis-aligned approximate boxes, not surveyed administrative boundaries: a stop
is assigned by its own coordinates, a route and its trips are counted once in
each region any served stop touches, and points outside every box are reported
as `unassigned` rather than forced into a neighbour. Per-region route and trip
sums can therefore exceed the feed totals; stop counts never do.

### `tricycle-terminals.json`

The mapped tricycle and motorcycle-taxi terminals from the landmark extract
(`amenity=tricycle_station|tricycle_stand|motorcycle_taxi`), with `osm_id`,
`name` (null when unnamed), `lat`, `lon` and `kind`. The BFF uses them only to
hint at a walk leg; a clip with none yields `terminals: []`, which is data, not
an error.

## Curated and community catalogue merge

The catalogue the feed is built from is the curated inventory with the verified
community layer applied:

1. `load_route_catalogue` loads `data/routes/jeepney-inventory.yaml`, then looks
   for `data/community/route-submissions.yaml` next to it. A missing registry is
   a legitimate no-op.
2. Verified **corrections** are applied in file order to the row named by
   `patch.target`; the row is rebuilt field by field, so a correction cannot drop
   a field it did not name. A target that does not exist is a hard error naming
   the submission id, never a silent no-op.
3. Verified **additions** are appended in file order. A duplicate `code + mode`
   (case-insensitively) is a hard error naming the submission id.
4. A corrected row keeps its original `origin` and `needs_verification` flag: a
   community record verifies the fields it touches, not the whole route. An
   added row gets `origin: community` and `needs_verification: false`, because
   the maintainer check is its provenance.
5. `pending` and `rejected` rows are parsed and schema-validated but never
   applied. They are the audit trail.

The route id is derived from the row: `jeep-<code>` for a jeepney and
`uv-<code>` for a UV Express. Both curated families use GTFS `route_type` 3
("bus"), the type the builder already prices and schedules. A field the source
does not publish stays `null`/`None` at load time — it is never estimated.

The publish stage then lowercases every curated route and stop id and merges the
catalogue into the OSM routes. An OSM route wins a collision because measured
geometry beats a transcription. An OSM relation the builder could not write has
no measured geometry to win with, so only the ids actually written to the feed
compete. The merge and the coverage metric both work on the resulting feed.

## Landmark alias resolver

The curated inventory names terminals as text and deliberately stores no
coordinates. The resolver reads named stop features from the extract:
`public_transport=platform|station|stop_position`, `highway=bus_stop` or
`railway=station|halt`, nodes and platform ways (represented by the centroid of
their nodes).

Matching is exact after normalisation — case-folded, diacritics folded
(`Biñan` → `binan`), apostrophes removed, other punctuation treated as
whitespace and whitespace collapsed. There is no fuzzy, substring or
nearest-neighbour matching: a landmark either names an OSM stop or it stays
unresolved. Unresolved landmarks are listed in the build report by route code,
and the affected route is skipped rather than guessed.

When a curated landmark is not an OSM stop name, a hand-checked alias in
`data/routes/landmark-aliases.yaml` can point at a specific OSM feature. An alias
adds no coordinates: it changes which name is matched, and the coordinate still
comes from the OSM feature. A direct exact-name match always wins over an alias,
so the report lists only the aliases that did work. A renamed or deleted feature
makes the alias invalid, which the report lists rather than silently
mis-resolving. When several OSM stops share a normalised name, the first in file
order wins, so the build is deterministic.

For a national build, the curated inventory is still NCR-only, so
`--landmarks-pbf` points the pass at the NCR clip instead of scanning the
612 MB national extract. A missing landmark extract fails the build.

## Fare and GTFS generation boundaries

The GTFS core builder is fare-free. The publish stage renders the fare matrix
into `fare_attributes.txt` and `fare_rules.txt` and attaches them to the feed;
the BFF remains the authority for the price a rider sees
(`packages/shared/src/fares.ts`).

GTFS `fare_attributes.txt` has one flat `price` column per fare, so the tables
are a best-effort mapping for engine-level filtering, not a second pricing
implementation:

| Matrix row | GTFS result |
|---|---|
| `fare: <amount>` | a flat fare (the Pasig River Ferry is `0`) |
| `base_fare + base_km + per_km` | the flat boarding fare is emitted; the distance part stays in the matrix and the BFF prices it |
| `per_km` only (UV Express) | not representable; reported by `unrepresentable_fares`, priced by the BFF |
| `multiplier` (P2P) | not representable; reported, priced by the BFF |

`fare_rules.txt` binds a fare only to families with an unambiguous flat class:
`jeep-` routes to the traditional jeepney fare, `bus-` routes to the ordinary
city-bus fare, and `ferry-` routes to the free Pasig River fare. `uv-` routes
have no flat fare and rail fares live in the separate rail tables the BFF reads.

Trip generation is pinned arithmetic, not a timetable claim: the service day is
05:00–22:00 with peak windows 06:00–09:00 and 16:00–19:00, and every route gets
both directions. With the default headways (4 minutes peak, 9 minutes
off-peak) that is 164 trips per direction and 328 per route. Stop-to-stop times
are synthesized from a conservative segment speed along the route shape, never
from observed vehicle movement; the feed's `LICENSE-DATA.txt` says so.

The feed covers 2026-11-01 to 2027-10-31. Shapes are emitted per travel
direction, so a reverse trip's stop order matches its shape order.

## Manifest and licence gate

Two gates are enforced by [`pipeline/manifest.py`](../pipelines/pipeline/manifest.py):

**No blocked dataset may ship.** `sakay-gtfs`, `ptac-2014` and `busmaps` are
pinned in `BLOCKED_DATASET_IDS` and matched case- and
punctuation-insensitively, so `BusMaps`, `bus_maps` and `busmaps` are all
refused. `build_manifest` refuses to build from one, `publish` runs the gate
before writing anything, and the manifest is re-checked before it is written.
If a feed is not redistributable it must not be registered at all; it belongs in
the never-shipped list in
[data/provenance/PROVENANCE_NOTES.md](../data/provenance/PROVENANCE_NOTES.md).

**A published feed keeps its attribution.** The feed must have an `ODbL-1.0`
dataset and the exact OpenStreetMap attribution. When the wiki-derived
inventory is listed (`osm-wiki-jeepney`, `CC-BY-SA-2.0`), the manifest
attributions and the published `gtfs.zip` itself must both state the exact
inventory attribution. Losing either fails the build before the manifest ships.

CI runs the registry-mode gate on every change under `data/` or `pipelines/`
(see [`.github/workflows/licence-gate.yml`](../.github/workflows/licence-gate.yml)):
it installs the pinned dependencies, runs the offline pipeline test suite, and
runs `python -m pipeline.cli licence-gate` from `pipelines/`.

## Determinism and verification

A build verifies itself, and the checks are cheap and offline:

| Check | Command | What it proves |
|---|---|---|
| data schemas | `npm run validate:data` | every committed `data/**` file matches its JSON Schema |
| fare staleness | `npm run check:fares` | the fare matrix is within the 183-day window |
| pipeline tests | `python -m pytest` (from `pipelines/`) | the stages behave against committed fixtures |
| licence registry | `python -m pipeline.cli licence-gate` | no blocked dataset; ODbL and CC BY-SA notices present |
| build artifact | `python -m pipeline.cli licence-gate --manifest data/build/manifest.json` | the written feed did not lose a notice |
| coverage | `python -m pipeline.cli coverage --threshold 60` | the curated coverage number and the missing list |
| whole CI | `npm run ci` | lint, typecheck, offline tests, data schemas, fare staleness |

Determinism comes from fixed zip timestamps, stable route-id assignment driven
by OSM ids (not file position), and sorted writes; the manifest records each
artifact's sha256 so a rebuild can be compared. A rebuild of identical inputs
should reproduce the same feed bytes.

Measured timings on the development machine (also recorded in
[DEVELOPMENT.md](DEVELOPMENT.md)):

| Step | Time |
|---|---|
| Geofabrik PH download | ~612 MB, network-bound |
| NCR clip (`osm`, `--region ncr`) | ~72 minutes |
| publish | ~6 minutes |
| first full NCR build | ~90 minutes |
| national MOTIS graph import | ~17 minutes (the compose healthcheck allows 30 minutes) |

The first build is therefore a one-off setup cost, not a per-request cost.

## First build, incremental rebuild and router reload

| Situation | Command |
|---|---|
| first build, no extract yet | `npm run data:build` |
| same snapshot, re-clip and rebuild | `npm run data:build -- --skip-download` |
| only data files changed, extract current | `npm run data:build -- --publish-only` |
| national feed beside the NCR one | `npm run data:build -- --region ph` (build the NCR region first) |
| reload the router after a build | `docker compose up -d --force-recreate --wait routing` |
| national graph | `BIYAHEY_ROUTING_CONFIG=/etc/motis/config.ph.yml docker compose up -d --force-recreate --wait routing` |

MOTIS imports its graph at container startup and keeps it in a named volume, so
a rebuild changes nothing for riders until the routing container is recreated.
The NCR build uses the image's default config; the national build selects the
national config through `BIYAHEY_ROUTING_CONFIG`, which compose maps to
`MOTIS_CONFIG`.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `error: OSM extract not found` (exit 2) | the download was never run, or `--skip-download` was used before it | run `download`, or `npm run data:build` without the flag |
| `error: unknown --region` | a typo in the selector | use `ncr`, `ph`, or `bbox:min_lat,min_lon,max_lat,max_lon` |
| `error: invalid taginfo snapshot` | a malformed or stale fixture/snapshot | re-check the snapshot JSON; the shape is documented in the fixture and the coverage schema |
| `--region ph needs the NCR clip ... for curated landmark resolution` | the national build was run before the NCR extract existed | `npm run data:build -- --region ncr` first |
| `licence-gate: FAIL: blocked dataset id(s)` | a blocked source was registered or a manifest names one | remove it; unredistributable feeds stay in the never-shipped list |
| `licence-gate: FAIL: the ODbL notice is missing` | the registry or manifest lost its ODbL source or attribution | restore the `osm` row and its exact attribution |
| `licence-gate: FAIL: ... CC BY-SA 2.0 attribution` | the written feed lost the inventory attribution section | rebuild; the gate reads `LICENSE-DATA.txt` back out of the zip |
| curated route reported as skipped with `unresolved landmark(s)` | the terminal does not name an OSM stop and has no valid alias | map the stop, or add a hand-checked alias |
| curated route reported as `duplicate route id` | OSM already supplies the corridor with measured geometry | expected; the OSM route is the one in the feed |
| curated route skipped as `no usable geometry or fewer than two stops` | fewer than two resolvable landmarks | add resolvable landmarks or a valid alias |
| coverage below threshold | too few inventory rows reach the feed | read the report's `coverage.missing` list and fix the terminals |
| `ModuleNotFoundError: pipeline` | running `python -m pipeline.cli` from outside `pipelines/` without the package on the path | `cd pipelines` or set `PYTHONPATH=pipelines` |
| `pip install` fails with a permission/exec error | the virtualenv lives on a filesystem without executable bits | create the venv on a writable local filesystem |
| `osmium: command not found` | expecting the `osmium-tool` binary | not required: clipping is implemented with pyosmium |
| national feed not served after a build | the routing container still serves the NCR graph | recreate with `BIYAHEY_ROUTING_CONFIG=/etc/motis/config.ph.yml` |

## Module map

| Module | Responsibility |
|---|---|
| [`cli.py`](../pipelines/pipeline/cli.py) | argument parsing and the stage entry points |
| [`osm.py`](../pipelines/pipeline/osm.py) | region selection, bbox clipping, download, coverage snapshot |
| [`osm_routes.py`](../pipelines/pipeline/osm_routes.py) | OSM route relations to `RouteDef`s: ids, stops, stitched and trimmed shapes |
| [`gtfs.py`](../pipelines/pipeline/gtfs.py) | the GTFS core builder: agency, routes, stops, trips, times, shapes, calendar, licence file |
| [`fares.py`](../pipelines/pipeline/fares.py) | the fare matrix to flat GTFS fare tables |
| [`inventory.py`](../pipelines/pipeline/inventory.py) | the curated inventory loader, schema check and merge into `RouteDef`s |
| [`landmarks.py`](../pipelines/pipeline/landmarks.py) | named stop features, exact-name resolution and documented aliases |
| [`community.py`](../pipelines/pipeline/community.py) | the verified community layer applied to the catalogue |
| [`publish.py`](../pipelines/pipeline/publish.py) | the merge, feed build, manifest, reports and terminal artifact |
| [`manifest.py`](../pipelines/pipeline/manifest.py) | manifest assembly and both licence gates |
| [`coverage.py`](../pipelines/pipeline/coverage.py) | curated coverage against a built feed |
| [`regions.py`](../pipelines/pipeline/regions.py) | per-region and per-island-group counts for a feed |
| [`schema.py`](../pipelines/pipeline/schema.py) | the JSON Schema for the OSM coverage report |

## Pipeline tests

The suite is offline: it uses committed fixtures and scratch directories, never a
socket, a download or the live stack. Run it from `pipelines/`:

```bash
python -m pytest
```

`pyproject.toml` sets `pythonpath = ["."]` and `testpaths = ["tests"]`, so no
install step is needed. CI installs `pipelines/requirements.txt` and runs the
same command before the licence gate.

| Test file | Covers |
|---|---|
| [`test_osm.py`](../pipelines/tests/test_osm.py) | region selection, bbox clipping, download with a fake session, coverage parsing |
| [`test_osm_routes.py`](../pipelines/tests/test_osm_routes.py) | route-id collisions, duplicate directions, feed-readiness, national counters |
| [`test_osm_routes_geometry.py`](../pipelines/tests/test_osm_routes_geometry.py) | shape stitching, orientation, trimming |
| [`test_gtfs.py`](../pipelines/tests/test_gtfs.py) | trip arithmetic, segment timing, per-direction shapes, determinism, required tables |
| [`test_fares_gtfs.py`](../pipelines/tests/test_fares_gtfs.py) | the fare matrix to flat tables, unrepresentable rows, route binding |
| [`test_inventory.py`](../pipelines/tests/test_inventory.py) | the curated seed, schema rejection, id derivation |
| [`test_landmarks.py`](../pipelines/tests/test_landmarks.py) | exact-name matching, normalisation, aliases, ambiguity |
| [`test_community.py`](../pipelines/tests/test_community.py) | corrections, additions, duplicate and missing-target errors |
| [`test_publish.py`](../pipelines/tests/test_publish.py) | the end-to-end publish run against a miniature extract |
| [`test_manifest.py`](../pipelines/tests/test_manifest.py) | manifest shape, blocked datasets, both licence gates |
| [`test_coverage.py`](../pipelines/tests/test_coverage.py) | case-insensitive coverage and the missing list |
| [`test_regions.py`](../pipelines/tests/test_regions.py) | region assignment rule, `unassigned`, island roll-up |

Running the full suite on a very small machine is still a real test run: keep it
to one at a time, and prefer the development VM for the whole suite alongside a
build.
