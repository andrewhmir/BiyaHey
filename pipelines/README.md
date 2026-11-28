# Data pipeline

The Python 3.10 build behind BiyaHey!. It turns the licensed public inputs —
the OpenStreetMap Philippines extract, the curated jeepney/UV Express inventory,
verified community route submissions and the hand-transcribed fare matrix — into
the artifacts the BFF and the MOTIS router read: a GTFS feed, a provenance
manifest, a build report and a regional coverage report. It writes only under the
gitignored `data/build/`; it never commits data.

Full reference and runbook: [../docs/PIPELINES.md](../docs/PIPELINES.md). The
data files it reads are documented in [../docs/DATA.md](../docs/DATA.md), and
how to contribute them is in
[../docs/CONTRIBUTING-DATA.md](../docs/CONTRIBUTING-DATA.md).

## Quick start

From the repository root, with Python 3.10:

```bash
python -m venv pipelines/.venv
pipelines/.venv/bin/pip install -r pipelines/requirements.txt
npm run data:build
```

`npm run data:build` resolves the virtualenv itself and chains
`download → osm → publish`, then prints the router-reload command. To drive one
stage directly, run the CLI from `pipelines/`:

```bash
.venv/bin/python -m pipeline.cli licence-gate
.venv/bin/python -m pipeline.cli coverage --threshold 60
```

## Modules

| Module | Responsibility |
|---|---|
| [`cli.py`](pipeline/cli.py) | argument parsing and the stage entry points |
| [`osm.py`](pipeline/osm.py) | region selectors, bbox clipping, download, coverage snapshot |
| [`osm_routes.py`](pipeline/osm_routes.py) | OSM route relations to route definitions: ids, stops, stitched shapes |
| [`gtfs.py`](pipeline/gtfs.py) | the GTFS core builder and its licence file |
| [`fares.py`](pipeline/fares.py) | the fare matrix to flat GTFS fare tables |
| [`inventory.py`](pipeline/inventory.py) | the curated inventory loader and merge |
| [`landmarks.py`](pipeline/landmarks.py) | named-stop resolution and documented aliases |
| [`community.py`](pipeline/community.py) | the verified community layer |
| [`publish.py`](pipeline/publish.py) | the merge, feed build, manifest, reports and terminal artifact |
| [`manifest.py`](pipeline/manifest.py) | manifest assembly and the licence gates |
| [`coverage.py`](pipeline/coverage.py) | curated coverage against a built feed |
| [`regions.py`](pipeline/regions.py) | per-region and per-island-group counts |
| [`schema.py`](pipeline/schema.py) | the JSON Schema for the OSM coverage report |

## Tests

The suite is offline — committed fixtures and scratch directories, no socket and
no download. Run it from this directory:

```bash
python -m pytest
```

`pyproject.toml` sets `pythonpath = ["."]` and `testpaths = ["tests"]`, so no
install step is needed. CI installs `requirements.txt` and runs the same command
before the licence gate (see
[`../.github/workflows/licence-gate.yml`](../.github/workflows/licence-gate.yml)).
