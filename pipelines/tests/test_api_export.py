"""Tests for the developer API export artifacts (``<out>/api/*.json``).

Everything here is offline and pure: the inputs are row lists shaped exactly
like the ones the publish stage has in memory plus small files written into a
pytest temp directory, so the artifact contract is pinned without building a
feed or touching OSM data.
"""

from __future__ import annotations

import ast
import hashlib
import json
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest

from pipeline.api_export import (
    API_DIRNAME,
    COMMUNITY_LICENCE,
    FARE_STALE_AFTER_DAYS,
    FARES_FILENAME,
    FEED_LICENCE,
    MANIFEST_FILENAME,
    ROUTES_FILENAME,
    STOPS_FILENAME,
    build_fares_artifact,
    build_manifest_artifact,
    build_routes_artifact,
    build_stops_artifact,
    publish_api_exports,
    route_family,
    stop_modes,
    write_api_exports,
)
from pipeline.gtfs import ODBL_ATTRIBUTION, RouteRow, StopRow, StopTimeRow, TripRow
from pipeline.route_index import route_index_rows


def route(route_id: str, code: str, name: str, route_type: int = 3) -> RouteRow:
    return RouteRow(
        route_id=route_id,
        agency_id="biyahey",
        route_short_name=code,
        route_long_name=name,
        route_type=route_type,
    )


def stop(stop_id: str, name: str, lat: float, lon: float) -> StopRow:
    return StopRow(stop_id=stop_id, stop_name=name, stop_lat=lat, stop_lon=lon)


def trip(trip_id: str, route_id: str) -> TripRow:
    return TripRow(
        route_id=route_id,
        service_id="daily",
        trip_id=trip_id,
        direction_id=0,
        shape_id=f"shape-{route_id}",
    )


def call(trip_id: str, stop_id: str, sequence: int) -> StopTimeRow:
    return StopTimeRow(
        trip_id=trip_id,
        arrival_time="06:00:00",
        departure_time="06:00:00",
        stop_id=stop_id,
        stop_sequence=sequence,
    )


def fare_matrix() -> dict:
    return {
        "matrix_id": "ltfrb-puv-2026-09-28",
        "effective_from": "2026-09-28",
        "source_id": "ltfrb-fares",
        "source_url": "https://ltfrb.gov.ph",
        "currency": "PHP",
        "fares": [
            {"mode": "jeepney", "class": "traditional", "base_fare": 14, "base_km": 4, "per_km": 2.0},
            {"mode": "p2p"},
        ],
    }


def sources() -> dict:
    return {
        "osm": {
            "licence_spdx": "ODbL-1.0",
            "attribution": "© OpenStreetMap contributors — ODbL 1.0",
        },
        "ltfrb-fares": {"licence_spdx": "CC-BY-4.0", "attribution": "LTFRB fare matrix"},
    }


@pytest.fixture()
def build_dir(tmp_path):
    """A build output directory with the feed zip publish writes first."""
    out = tmp_path / "build"
    (out / "gtfs").mkdir(parents=True)
    (out / "gtfs" / "gtfs.zip").write_bytes(b"PK\x03\x04fake-gtfs")
    # The publish stage writes the correction picker's catalogue before the API
    # artifacts; the API manifest records it as a published artifact too.
    (out / "route-index.json").write_text("[]", encoding="utf-8")
    return out


def test_route_family_prefers_the_merged_id_prefix():
    assert route_family("jeep-t2114") == "jeepney"
    assert route_family("uv-c85") == "uv-express"
    assert route_family("bus-23") == "bus"
    assert route_family("rail-3", route_type=1) == "rail"
    assert route_family("ferry-1", route_type=4) == "ferry"
    # Unprefixed ids fall back to the GTFS route type, never a guess.
    assert route_family("mystery-1", route_type=3) == "bus"
    assert route_family("mystery-1") is None


def test_routes_artifact_is_the_route_catalogue():
    rows = [
        route("jeep-t2114", "T2114", "Almar–Ever Gotesco"),
        route("bus-23", "23", "Route 23: Alabang–Plaza Lawton via Alabang-Zapote"),
        route("rail-3", "3", "MRT Line 3: North Avenue → Taft Avenue", route_type=1),
    ]
    artifact = build_routes_artifact(rows)

    assert artifact == route_index_rows(rows)
    assert [row["routeId"] for row in artifact] == ["bus-23", "jeep-t2114"]
    assert artifact[1]["mode"] == "jeepney"
    assert artifact[1]["endpoints"] == ["Almar", "Ever Gotesco"]


def test_stops_artifact_derives_modes_from_calling_trips():
    rows = [
        stop("s-b", "Quiapo", 14.5986, 120.9835),
        stop("s-a", "Cubao", 14.6196, 121.0524),
        stop("s-c", "Unserved", 14.1, 121.0),
    ]
    routes = [route("jeep-t1", "T1", "A–B"), route("bus-23", "23", "C–D")]
    trips = [trip("trip-jeep", "jeep-t1"), trip("trip-bus", "bus-23")]
    calls = [
        call("trip-jeep", "s-a", 1),
        call("trip-jeep", "s-b", 2),
        call("trip-bus", "s-b", 1),
    ]

    assert stop_modes(routes, trips, calls) == {
        "s-a": ["jeepney"],
        "s-b": ["bus", "jeepney"],
    }

    artifact = build_stops_artifact(rows, routes, trips, calls)
    assert [row["id"] for row in artifact] == ["s-a", "s-b", "s-c"]
    assert artifact[0] == {
        "id": "s-a",
        "name": "Cubao",
        "lat": 14.6196,
        "lon": 121.0524,
        "modes": ["jeepney"],
    }
    # No service data supplied: an honest empty list, not an invented mode.
    assert build_stops_artifact(rows)[0]["modes"] == []


def test_fares_artifact_is_the_matrix_as_served():
    artifact = build_fares_artifact(
        fare_matrix(),
        rail_tables={
            "source_id": "rail-fares",
            "source_url": "https://www.lrta.gov.ph/tickets-and-fares/",
            "currency": "PHP",
            "lines": [{"id": "mrt3", "fare_model": "band", "min": 13}],
        },
        free_ride_routes={"routes": []},
    )

    assert artifact["matrix_id"] == "ltfrb-puv-2026-09-28"
    assert artifact["effective_from"] == "2026-09-28"
    assert artifact["currency"] == "PHP"
    assert artifact["stale_after_days"] == FARE_STALE_AFTER_DAYS == 183
    assert artifact["fares"][0]["mode"] == "jeepney"
    assert artifact["rail"]["lines"] == [{"id": "mrt3", "fare_model": "band", "min": 13}]
    assert artifact["free_ride_routes"] == []

    # Optional sections are absent (not null/empty) when not provided.
    minimal = build_fares_artifact(fare_matrix())
    assert "rail" not in minimal
    assert "free_ride_routes" not in minimal


def test_fares_artifact_rejects_an_incomplete_matrix():
    matrix = fare_matrix()
    del matrix["effective_from"]
    with pytest.raises(ValueError, match="effective_from"):
        build_fares_artifact(matrix)

    with pytest.raises(ValueError, match="sequence"):
        build_fares_artifact({**fare_matrix(), "fares": "not-a-list"})


def test_manifest_hashes_artifacts_and_carries_licences(build_dir):
    data_path = build_dir / API_DIRNAME / ROUTES_FILENAME
    data_path.parent.mkdir()
    data_path.write_text('[{"routeId":"jeep-t1"}]', encoding="utf-8")

    manifest = build_manifest_artifact(
        [build_dir / "gtfs" / "gtfs.zip", data_path],
        sources(),
        "2026-12-01T10:00:00Z",
        base_dir=build_dir,
    )

    assert manifest["built_at"] == "2026-12-01T10:00:00Z"
    assert manifest["engine"] == {"name": "motis", "version": "v2.11.4"}
    assert manifest["licences"] == {
        "feed": FEED_LICENCE,
        "community_submissions": COMMUNITY_LICENCE,
        "attribution": ODBL_ATTRIBUTION,
    }
    # Registry order is preserved, and ids/licences are copied verbatim.
    assert [source["id"] for source in manifest["sources"]] == ["osm", "ltfrb-fares"]
    assert manifest["sources"][0]["licence_spdx"] == "ODbL-1.0"
    assert manifest["sources"][1]["attribution"] == "LTFRB fare matrix"
    # Artifacts are sorted by name (api/... before gtfs.zip) and hashed.
    assert [artifact["name"] for artifact in manifest["artifacts"]] == [
        "api/routes.json",
        "gtfs/gtfs.zip",
    ]
    assert manifest["artifacts"][0]["sha256"] == hashlib.sha256(
        data_path.read_bytes()
    ).hexdigest()
    assert manifest["artifacts"][1]["bytes"] == len(b"PK\x03\x04fake-gtfs")


def test_manifest_rejects_missing_artifacts_and_unlicensed_sources(build_dir):
    with pytest.raises(FileNotFoundError, match="missing.zip"):
        build_manifest_artifact([build_dir / "missing.zip"], sources(), "2026-12-01T00:00:00Z")

    with pytest.raises(ValueError, match="licence_spdx"):
        build_manifest_artifact(
            [build_dir / "gtfs" / "gtfs.zip"],
            {"osm": {"attribution": "no licence"}},
            "2026-12-01T00:00:00Z",
        )

    with pytest.raises(ValueError, match="built_at"):
        build_manifest_artifact(
            [build_dir / "gtfs" / "gtfs.zip"], sources(), "  "
        )


def test_write_api_exports_is_deterministic(build_dir):
    routes = build_routes_artifact([route("jeep-t1", "T1", "A–B")])
    stops = build_stops_artifact([stop("s-a", "A", 1.0, 2.0)])
    fares = build_fares_artifact(fare_matrix())
    manifest = build_manifest_artifact(
        [build_dir / "gtfs" / "gtfs.zip"],
        sources(),
        "2026-12-01T10:00:00Z",
        base_dir=build_dir,
    )

    first = write_api_exports(
        build_dir, routes=routes, stops=stops, fares=fares, manifest=manifest
    )
    assert [path.name for path in first] == [
        ROUTES_FILENAME,
        STOPS_FILENAME,
        FARES_FILENAME,
        MANIFEST_FILENAME,
    ]
    assert all(path.parent == build_dir / API_DIRNAME for path in first)
    first_bytes = {path.name: path.read_bytes() for path in first}

    write_api_exports(build_dir, routes=routes, stops=stops, fares=fares, manifest=manifest)
    for path in first:
        assert path.read_bytes() == first_bytes[path.name]

    assert json.loads(first_bytes[ROUTES_FILENAME])[0]["routeId"] == "jeep-t1"
    assert json.loads(first_bytes[FARES_FILENAME])["currency"] == "PHP"


def test_publish_api_exports_writes_all_four_and_hashes_the_feed(build_dir):
    feed = SimpleNamespace(
        routes=[route("jeep-t1", "T1", "A–B")],
        stops=[stop("s-a", "A", 1.0, 2.0), stop("s-b", "B", 1.5, 2.5)],
        trips=[trip("trip-1", "jeep-t1")],
        stop_times=[call("trip-1", "s-a", 1), call("trip-1", "s-b", 2)],
        feed_start=date(2026, 12, 1),
        feed_end=date(2027, 6, 1),
    )

    written = publish_api_exports(
        build_dir,
        feed,
        fare_matrix=fare_matrix(),
        sources=sources(),
        built_at="2026-12-01T10:00:00Z",
    )

    assert [path.name for path in written] == [
        ROUTES_FILENAME,
        STOPS_FILENAME,
        FARES_FILENAME,
        MANIFEST_FILENAME,
    ]
    api_dir = build_dir / API_DIRNAME
    assert sorted(path.name for path in api_dir.iterdir()) == sorted(
        [ROUTES_FILENAME, STOPS_FILENAME, FARES_FILENAME, MANIFEST_FILENAME]
    )

    manifest = json.loads((api_dir / MANIFEST_FILENAME).read_text(encoding="utf-8"))
    assert [artifact["name"] for artifact in manifest["artifacts"]] == [
        "api/fares.json",
        "api/routes.json",
        "api/stops.json",
        "gtfs.zip",
        "route-index.json",
    ]
    # Manifest names are the published R2 keys; the feed is built under gtfs/.
    local_paths = {
        "gtfs.zip": build_dir / "gtfs" / "gtfs.zip",
        "route-index.json": build_dir / "route-index.json",
        **{
            name: build_dir / name
            for name in ("api/routes.json", "api/stops.json", "api/fares.json")
        },
    }
    for artifact in manifest["artifacts"]:
        source = local_paths[artifact["name"]]
        assert source.is_file()
        assert artifact["sha256"] == hashlib.sha256(source.read_bytes()).hexdigest()
    assert [artifact["name"] for artifact in manifest["artifacts"]][-1] == "route-index.json"

    stops = json.loads((api_dir / STOPS_FILENAME).read_text(encoding="utf-8"))
    assert [row["modes"] for row in stops] == [["jeepney"], ["jeepney"]]

    # A second publish run is byte-identical for the data files + manifest.
    before = {name: (api_dir / name).read_bytes() for name in
              (ROUTES_FILENAME, STOPS_FILENAME, FARES_FILENAME, MANIFEST_FILENAME)}
    publish_api_exports(
        build_dir,
        feed,
        fare_matrix=fare_matrix(),
        sources=sources(),
        built_at="2026-12-01T10:00:00Z",
    )
    for name, contents in before.items():
        assert (api_dir / name).read_bytes() == contents


def test_publish_api_exports_requires_the_published_feed(tmp_path):
    feed = SimpleNamespace(routes=[], stops=[], trips=[], stop_times=[])
    with pytest.raises(FileNotFoundError, match="gtfs.zip"):
        publish_api_exports(
            tmp_path,
            feed,
            fare_matrix=fare_matrix(),
            sources=sources(),
            built_at="2026-12-01T10:00:00Z",
        )


def test_publish_stage_writes_the_api_exports():
    """The build must actually produce the artifacts, not only the writers.

    This is a wiring check instead of running the whole publish stage: importing
    ``pipeline.publish`` pulls in ``osmium``/the OSM reader, which the offline
    pipeline venv intentionally does not install. Parsing the module's AST
    proves the stage imports the writer and calls it after writing the route
    index (the artifact the API manifest also hashes), which is exactly the
    integration this task adds.
    """
    publish_module = Path(__file__).resolve().parents[1] / "pipeline" / "publish.py"
    tree = ast.parse(publish_module.read_text(encoding="utf-8"))

    imported = any(
        isinstance(node, ast.ImportFrom)
        and node.module == "api_export"
        and any(alias.name == "publish_api_exports" for alias in node.names)
        for node in tree.body
    )
    assert imported, "pipeline.publish must import publish_api_exports from .api_export"

    stage = next(
        node
        for node in tree.body
        if isinstance(node, ast.FunctionDef) and node.name == "run_stage_publish"
    )

    def call_name(call: ast.Call) -> str:
        if isinstance(call.func, ast.Name):
            return call.func.id
        if isinstance(call.func, ast.Attribute):
            return call.func.attr
        return ""

    calls = [node for node in ast.walk(stage) if isinstance(node, ast.Call)]
    ordered = sorted(
        (
            (call.lineno, call_name(call))
            for call in calls
            if call_name(call) in {"write_route_index", "publish_api_exports"}
        ),
    )
    assert [name for _, name in ordered] == ["write_route_index", "publish_api_exports"], ordered

    export_call = next(call for call in calls if call_name(call) == "publish_api_exports")
    keyword_names = {keyword.arg for keyword in export_call.keywords}
    assert {"fare_matrix", "sources", "built_at"} <= keyword_names
    assert isinstance(export_call.args[0], ast.Name) and export_call.args[0].id == "out_dir"
