"""Developer API export artifacts (Cloudflare platform, task 7).

What this module produces
-------------------------
The public developer API does not read the GTFS zip: browsers cannot, and a
versioned JSON API should not make every consumer unzip the feed. The publish
stage therefore writes four flat artifacts beside the feed, under
``<out>/api/``:

``routes.json``
    The route catalogue: route id, published code and name, vehicle family and
    the two terminals parsed out of the long name. Identical rows to
    ``<out>/route-index.json`` (the correction picker's copy), so the two
    surfaces cannot drift; sorted by route id.

``stops.json``
    Every stop in the built feed with id, name, lat, lon and the vehicle
    families that serve it. Families are derived from the route ids / GTFS route
    types of the trips that call at the stop; nothing is invented, and a stop
    that no known family serves carries ``modes: []``. Sorted by stop id.

``fares.json``
    The fare matrix as served: the hand-curated PUV matrix plus, when provided,
    the rail tables and the unverified free-ride overrides. Field order is fixed
    and row order follows the committed YAML, so the artifact is deterministic.

``manifest.json``
    Build provenance for the published artifacts: build timestamp, engine
    version, the licence block (ODbL feed, CC0 community submissions, the
    required OSM attribution) and each artifact's path/size/sha256 grouped from
    the provenance registry. Artifacts are sorted by name; sources keep registry
    order (ruling R6).

Why the shapes are plain
------------------------
The Worker serves these files verbatim (``/v1/exports/*``) or with light
filtering/pagination (``/v1/routes``, ``/v1/stops``), and ``/v1/openapi.json``
documents exactly these field names. Changing a key here is an API change, not
an internal refactor, so the writers keep one canonical spelling and one
canonical order.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Set, Tuple

from .gtfs import ODBL_ATTRIBUTION, RouteRow, StopRow, StopTimeRow, TripRow
from .manifest import ENGINE, sha256_file
from .route_index import route_index_rows

__all__ = [
    "API_DIRNAME",
    "COMMUNITY_LICENCE",
    "FARE_STALE_AFTER_DAYS",
    "FARES_FILENAME",
    "FEED_LICENCE",
    "MANIFEST_FILENAME",
    "ROUTES_FILENAME",
    "STOPS_FILENAME",
    "build_fares_artifact",
    "build_manifest_artifact",
    "build_routes_artifact",
    "build_stops_artifact",
    "publish_api_exports",
    "route_family",
    "stop_modes",
    "write_api_exports",
]

#: Directory the API artifacts live in, relative to the build output directory.
API_DIRNAME = "api"

#: Artifact file names, fixed because the Worker's R2 keys and docs name them.
ROUTES_FILENAME = "routes.json"
STOPS_FILENAME = "stops.json"
FARES_FILENAME = "fares.json"
MANIFEST_FILENAME = "manifest.json"

#: The feed is a derived database of ODbL content (spec 8.2).
FEED_LICENCE = "ODbL-1.0"

#: Rider submissions are dedicated to the public domain (platform plan, licences).
COMMUNITY_LICENCE = "CC0-1.0"

#: The 183-day staleness rule the fare engine / CI use (spec 8.3).
#:
#: Duplicated from ``packages/shared/src/fares.ts`` rather than imported:
#: Python cannot load the TypeScript module, and the value is a pinned spec
#: constant, not a tunable. ``tests/test_api_export.py`` pins it to 183.
FARE_STALE_AFTER_DAYS = 183

#: Vehicle family implied by each merged route-id prefix (see route_index.py).
_FAMILY_BY_PREFIX: Tuple[Tuple[str, str], ...] = (
    ("jeep-", "jeepney"),
    ("uv-", "uv-express"),
    ("bus-", "bus"),
    ("rail-", "rail"),
    ("ferry-", "ferry"),
)

#: GTFS ``route_type`` fallback for ids without a recognised family prefix.
#:
#: Only used so a feed whose ids are not family-prefixed still yields honest
#: modes instead of dropping the route; the merged feed is always prefixed.
_FAMILY_BY_ROUTE_TYPE: Mapping[int, str] = {
    0: "tram",
    1: "subway",
    2: "rail",
    3: "bus",
    4: "ferry",
    11: "trolleybus",
}

def route_family(route_id: str, route_type: Optional[int] = None) -> Optional[str]:
    """The vehicle family for a merged route id, or ``None`` when unknown.

    The publish stage prefixes every merged id by family, so the prefix is the
    authoritative marker (``route_type`` cannot tell a jeepney from a bus: both
    are GTFS type 3). ``route_type`` is only a fallback for an unprefixed id.
    """
    for prefix, family in _FAMILY_BY_PREFIX:
        if route_id.startswith(prefix):
            return family
    if route_type is not None:
        return _FAMILY_BY_ROUTE_TYPE.get(int(route_type))
    return None


def build_routes_artifact(routes: Iterable[RouteRow]) -> List[dict]:
    """The ``api/routes.json`` rows, in the same shape as ``route-index.json``."""
    return route_index_rows(routes)


def stop_modes(
    routes: Iterable[RouteRow],
    trips: Iterable[TripRow],
    stop_times: Iterable[StopTimeRow],
) -> Dict[str, List[str]]:
    """Map each stop id to the sorted vehicle families that call at it.

    A stop is reachable only through the trips that call there, so the mode set
    is derived from ``trips``/``stop_times`` and the route's family — never from
    a guess. Stops that no known family serves are absent from the mapping.
    """
    family_by_route: Dict[str, Optional[str]] = {
        route.route_id: route_family(route.route_id, route.route_type) for route in routes
    }
    route_by_trip: Dict[str, str] = {trip.trip_id: trip.route_id for trip in trips}
    modes_by_stop: Dict[str, Set[str]] = {}
    for stop_time in stop_times:
        route_id = route_by_trip.get(stop_time.trip_id)
        if route_id is None:
            continue
        family = family_by_route.get(route_id)
        if family is None:
            continue
        modes_by_stop.setdefault(stop_time.stop_id, set()).add(family)
    return {stop_id: sorted(families) for stop_id, families in modes_by_stop.items()}


def build_stops_artifact(
    stops: Iterable[StopRow],
    routes: Iterable[RouteRow] = (),
    trips: Iterable[TripRow] = (),
    stop_times: Iterable[StopTimeRow] = (),
) -> List[dict]:
    """The ``api/stops.json`` rows: id, name, lat, lon and serving families.

    Sorted by stop id. Coordinates are copied from the built ``stops.txt`` rows
    verbatim (no rounding, no interpolation), and ``modes`` is empty when the
    caller supplies no service data.
    """
    modes_by_stop = stop_modes(routes, trips, stop_times)
    rows = [
        {
            "id": stop.stop_id,
            "name": stop.stop_name,
            "lat": stop.stop_lat,
            "lon": stop.stop_lon,
            "modes": modes_by_stop.get(stop.stop_id, []),
        }
        for stop in stops
    ]
    rows.sort(key=lambda row: row["id"])
    return rows


def build_fares_artifact(
    fare_matrix: Mapping[str, Any],
    rail_tables: Optional[Mapping[str, Any]] = None,
    free_ride_routes: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """The ``api/fares.json`` document: the fare matrix as served.

    Args:
        fare_matrix: parsed ``data/fares/fares-2026-09-28.yaml``. Required keys:
            ``matrix_id``, ``effective_from``, ``source_id``, ``source_url``,
            ``currency`` and ``fares`` (a list of row mappings).
        rail_tables: parsed ``data/fares/rail-tables.yaml`` (optional).
        free_ride_routes: parsed ``data/fares/free-ride-routes.yaml`` (optional).

    Raises:
        ValueError: if a required matrix field is missing or ``fares`` is not a
            sequence of mappings.
    """
    required = ("matrix_id", "effective_from", "source_id", "source_url", "currency", "fares")
    missing = [key for key in required if key not in fare_matrix]
    if missing:
        raise ValueError(f"fare matrix is missing required field(s): {', '.join(missing)}")
    raw_fares = fare_matrix["fares"]
    if not isinstance(raw_fares, Sequence) or isinstance(raw_fares, (str, bytes)):
        raise ValueError("fare matrix 'fares' must be a sequence of rows")
    fares: List[Dict[str, Any]] = []
    for index, row in enumerate(raw_fares):
        if not isinstance(row, Mapping):
            raise ValueError(f"fare matrix fares[{index}] must be a mapping")
        fares.append(dict(row))

    artifact: Dict[str, Any] = {
        "matrix_id": fare_matrix["matrix_id"],
        "effective_from": fare_matrix["effective_from"],
        "source_id": fare_matrix["source_id"],
        "source_url": fare_matrix["source_url"],
        "currency": fare_matrix["currency"],
        "stale_after_days": FARE_STALE_AFTER_DAYS,
        "fares": fares,
    }

    if rail_tables is not None:
        lines = rail_tables.get("lines", [])
        if not isinstance(lines, Sequence) or isinstance(lines, (str, bytes)):
            raise ValueError("rail tables 'lines' must be a sequence of rows")
        artifact["rail"] = {
            "source_id": rail_tables.get("source_id"),
            "source_url": rail_tables.get("source_url"),
            "currency": rail_tables.get("currency"),
            "lines": [dict(row) for row in lines if isinstance(row, Mapping)],
        }

    if free_ride_routes is not None:
        routes = free_ride_routes.get("routes", [])
        if not isinstance(routes, Sequence) or isinstance(routes, (str, bytes)):
            raise ValueError("free-ride routes 'routes' must be a sequence of rows")
        artifact["free_ride_routes"] = [dict(row) for row in routes if isinstance(row, Mapping)]

    return artifact


def build_manifest_artifact(
    artifacts: Sequence[Path],
    sources: Mapping[str, Mapping[str, Any]],
    built_at: str,
    *,
    base_dir: Optional[Path] = None,
    artifact_names: Optional[Mapping[str, str]] = None,
) -> Dict[str, Any]:
    """The ``api/manifest.json`` document for the published artifacts.

    Args:
        artifacts: files whose bytes are published (feed zip + API JSON files).
            Each is recorded with its path (relative to ``base_dir`` when given,
            else its name), byte size and sha256. Sorted by recorded name.
        sources: dataset id -> provenance metadata, in registry order (the order
            of ``data/provenance/sources.yaml`` as loaded by
            :func:`pipeline.manifest.load_sources`). Each needs a non-empty
            ``licence_spdx``; ``attribution`` is recorded when present.
        built_at: ISO-8601 UTC build timestamp, recorded verbatim.
        base_dir: build output directory the artifact paths are relative to.
        artifact_names: optional ``{str(path): published name}`` overrides, e.g.
            the build writes ``<out>/gtfs/gtfs.zip`` but the published R2 key is
            ``gtfs.zip``. The name is what the manifest documents (and what a
            developer downloads), so it must match the R2 key.

    Raises:
        ValueError: if ``built_at`` is empty, ``sources`` is empty or a source
            has no licence, or two artifacts resolve to the same name.
        FileNotFoundError: if an artifact does not exist.
    """
    if not isinstance(built_at, str) or not built_at.strip():
        raise ValueError("built_at must be a non-empty ISO-8601 timestamp string")
    if not isinstance(sources, Mapping) or not sources:
        raise ValueError("sources must be a non-empty mapping of dataset id -> metadata")

    entries: List[Dict[str, Any]] = []
    seen_names: Set[str] = set()
    for artifact in artifacts:
        path = Path(artifact)
        if not path.is_file():
            raise FileNotFoundError(f"API manifest artifact not found: {path}")
        overridden = None if artifact_names is None else artifact_names.get(str(path))
        name = overridden if overridden is not None else _artifact_name(path, base_dir)
        if name in seen_names:
            raise ValueError(f"duplicate artifact name in API manifest: {name!r}")
        seen_names.add(name)
        entries.append(
            {
                "name": name,
                "bytes": path.stat().st_size,
                "sha256": sha256_file(path),
            }
        )
    entries.sort(key=lambda entry: entry["name"])

    source_entries: List[Dict[str, Any]] = []
    for source_id, metadata in sources.items():
        if not isinstance(source_id, str) or not source_id.strip():
            raise ValueError("source ids must be non-empty strings")
        if not isinstance(metadata, Mapping):
            raise ValueError(f"source {source_id!r}: metadata must be a mapping")
        licence = metadata.get("licence_spdx")
        if not isinstance(licence, str) or not licence.strip():
            raise ValueError(f"source {source_id!r}: licence_spdx is required")
        entry: Dict[str, Any] = {"id": source_id, "licence_spdx": licence.strip()}
        attribution = str(metadata.get("attribution") or "").strip()
        if attribution:
            entry["attribution"] = attribution
        source_entries.append(entry)

    return {
        "built_at": built_at.strip(),
        "engine": dict(ENGINE),
        "licences": {
            "feed": FEED_LICENCE,
            "community_submissions": COMMUNITY_LICENCE,
            "attribution": ODBL_ATTRIBUTION,
        },
        "sources": source_entries,
        "artifacts": entries,
    }


def _artifact_name(path: Path, base_dir: Optional[Path]) -> str:
    """The manifest name for an artifact: POSIX, relative to the build output."""
    if base_dir is not None:
        try:
            return path.resolve().relative_to(Path(base_dir).resolve()).as_posix()
        except ValueError:
            pass
    return path.name


def _dump_json(document: Any) -> str:
    """Deterministic JSON text: fixed indentation, UTF-8, trailing newline."""
    return json.dumps(document, ensure_ascii=False, indent=2) + "\n"


def write_api_exports(
    out_dir: Path,
    *,
    routes: Sequence[Mapping[str, Any]],
    stops: Sequence[Mapping[str, Any]],
    fares: Mapping[str, Any],
    manifest: Mapping[str, Any],
) -> List[Path]:
    """Write the four API artifacts under ``<out_dir>/api/``.

    Returns the written paths in canonical order (routes, stops, fares,
    manifest). Byte-identical input produces byte-identical files.
    """
    api_dir = Path(out_dir) / API_DIRNAME
    api_dir.mkdir(parents=True, exist_ok=True)
    documents: List[Tuple[str, Any]] = [
        (ROUTES_FILENAME, list(routes)),
        (STOPS_FILENAME, list(stops)),
        (FARES_FILENAME, fares),
        (MANIFEST_FILENAME, manifest),
    ]
    written: List[Path] = []
    for name, document in documents:
        path = api_dir / name
        path.write_text(_dump_json(document), encoding="utf-8")
        written.append(path)
    return written


def publish_api_exports(
    out_dir: Path,
    feed: Any,
    *,
    fare_matrix: Mapping[str, Any],
    sources: Mapping[str, Mapping[str, Any]],
    built_at: str,
    rail_tables: Optional[Mapping[str, Any]] = None,
    free_ride_routes: Optional[Mapping[str, Any]] = None,
    feed_zip: Optional[Path] = None,
) -> List[Path]:
    """Build and write all four API artifacts for one publish run.

    Convenience entry point for the publish stage: it derives routes/stops from
    the built ``feed`` (``routes``, ``stops``, ``trips`` and ``stop_times`` are
    read from it), normalises the fare documents, writes the three data
    artifacts first, then writes ``manifest.json`` hashing the feed zip and those
    three files (never itself).

    Args:
        out_dir: build output directory (``data/build``).
        feed: an object with ``routes``, ``stops``, ``trips`` and ``stop_times``
            row lists (a :class:`pipeline.gtfs.GtfsFeed` or a test double).
        fare_matrix: parsed PUV fare matrix YAML.
        sources: provenance registry as ``id -> metadata`` in registry order.
        built_at: ISO-8601 UTC build timestamp.
        rail_tables: parsed rail fare tables YAML (optional).
        free_ride_routes: parsed free-ride overrides YAML (optional).
        feed_zip: the published feed zip; defaults to ``<out_dir>/gtfs/gtfs.zip``.

    Raises:
        FileNotFoundError: if the feed zip is missing (the zip is written
            earlier in the publish stage; a missing one is a pipeline bug).
    """
    out = Path(out_dir)
    routes = build_routes_artifact(feed.routes)
    stops = build_stops_artifact(feed.stops, feed.routes, feed.trips, feed.stop_times)
    fares = build_fares_artifact(fare_matrix, rail_tables, free_ride_routes)

    # Data files first: the manifest records their hashes.
    api_dir = out / API_DIRNAME
    api_dir.mkdir(parents=True, exist_ok=True)
    data_documents: List[Tuple[str, Any]] = [
        (ROUTES_FILENAME, routes),
        (STOPS_FILENAME, stops),
        (FARES_FILENAME, fares),
    ]
    data_paths: List[Path] = []
    for name, document in data_documents:
        path = api_dir / name
        path.write_text(_dump_json(document), encoding="utf-8")
        data_paths.append(path)

    zip_path = Path(feed_zip) if feed_zip is not None else out / "gtfs" / "gtfs.zip"
    manifest_inputs: List[Path] = [zip_path]
    # The publish stage writes the correction picker's route-index.json just
    # before this call; include it when present so the manifest hashes every
    # published artifact (the Worker serves it at /api/routes).
    route_index_path = out / "route-index.json"
    if route_index_path.is_file():
        manifest_inputs.append(route_index_path)
    manifest_inputs.extend(data_paths)
    manifest = build_manifest_artifact(
        manifest_inputs,
        sources,
        built_at,
        base_dir=out,
        # The feed lives at <out>/gtfs/gtfs.zip in the build tree but is
        # published to R2 as `gtfs.zip`; the manifest documents published names.
        artifact_names={str(zip_path): "gtfs.zip"},
    )
    return write_api_exports(
        out,
        routes=routes,
        stops=stops,
        fares=fares,
        manifest=manifest,
    )
