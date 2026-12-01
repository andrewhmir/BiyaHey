"""Tests for the contribution route catalog (``<out>/route-index.json``).

Everything here is offline and pure: the input is a list of :class:`RouteRow`
values shaped exactly like the ones the publish stage has in memory, so these
tests pin the catalog's contract without building a feed.
"""

from __future__ import annotations

import json

from pipeline.gtfs import RouteRow
from pipeline.route_index import (
    ROUTE_INDEX_FILENAME,
    SUPPORTED_MODES,
    parse_endpoints,
    route_index_rows,
    write_route_index,
)


def row(route_id: str, code: str, name: str, route_type: int = 3) -> RouteRow:
    """One GTFS route row, as the merge stage produces them."""
    return RouteRow(
        route_id=route_id,
        agency_id="biyahey",
        route_short_name=code,
        route_long_name=name,
        route_type=route_type,
    )


def test_only_the_road_puv_prefixes_are_kept():
    rows = route_index_rows(
        [
            row("rail-3", "3", "MRT Line 3: North Avenue → Taft Avenue", route_type=1),
            row("ferry-1", "F1", "Plaza Mexico–Pulo", route_type=4),
            row("tricycle-x", "TX", "Somewhere–Elsewhere"),
            row("bus-23", "23", "Route 23: Alabang–Plaza Lawton via Alabang-Zapote"),
            row("jeep-t2114", "T2114", "Almar–Ever Gotesco"),
        ]
    )

    assert [entry["routeId"] for entry in rows] == ["bus-23", "jeep-t2114"]
    assert rows[0]["mode"] == "bus"


def test_jeep_and_uv_rows_carry_mode_code_name_and_endpoints():
    rows = route_index_rows(
        [
            row("jeep-t2114", " T2114 ", " Almar–Ever Gotesco "),
            row("uv-c85", "C85", "Lawton–Paliparan Site UV Express"),
        ]
    )

    assert rows[0] == {
        "routeId": "jeep-t2114",
        "code": "T2114",
        "name": "Almar–Ever Gotesco",
        "mode": "jeepney",
        "endpoints": ["Almar", "Ever Gotesco"],
    }
    assert rows[1]["mode"] == "uv-express"


def test_endpoints_split_on_every_published_separator():
    assert parse_endpoints("Cubao–Calumpang") == ["Cubao", "Calumpang"]
    assert parse_endpoints("PITX–Dalahican, Lucena City (outbound)") == [
        "PITX",
        "Dalahican, Lucena City (outbound)",
    ]
    assert parse_endpoints("Route 23: Alabang–Plaza Lawton via Alabang-Zapote") == [
        "Alabang",
        "Plaza Lawton",
    ]
    assert parse_endpoints("SM Molino → WalterMart") == ["SM Molino", "WalterMart"]
    assert parse_endpoints("Araneta City - Cogeo") == ["Araneta City", "Cogeo"]


def test_names_without_a_separator_have_no_endpoints():
    assert parse_endpoints("Cubao") is None
    assert parse_endpoints("") is None
    assert parse_endpoints("Cubao via EDSA") is None


def test_a_terminal_containing_a_colon_is_not_stripped_as_a_label():
    assert parse_endpoints("SM City: North EDSA–Monumento") == [
        "SM City: North EDSA",
        "Monumento",
    ]


def test_rows_are_sorted_by_route_id():
    rows = route_index_rows(
        [
            row("uv-z9", "Z9", "One–Two"),
            row("jeep-a1", "A1", "Three–Four"),
            row("uv-b2", "B2", "Five–Six"),
        ]
    )

    assert [entry["routeId"] for entry in rows] == ["jeep-a1", "uv-b2", "uv-z9"]


def test_write_route_index_writes_a_json_list_and_creates_the_directory(tmp_path):
    rows = route_index_rows([row("jeep-a1", "A1", "Three–Four")])
    target = tmp_path / "build" / ROUTE_INDEX_FILENAME

    written = write_route_index(target, rows)

    assert written == target
    assert json.loads(target.read_text(encoding="utf-8")) == rows
    assert target.read_text(encoding="utf-8").endswith("\n")


def test_supported_modes_cover_the_registry_values():
    assert set(SUPPORTED_MODES.values()) == {"jeepney", "uv-express", "bus"}
