"""The contribution route catalog: the routes a rider can pick when fixing one.

Why this file exists
--------------------
The PWA's only route universe is the merged GTFS feed, and the feed ships as a
single ``gtfs/gtfs.zip``. A browser cannot read the zip, and the BFF deliberately
carries no zip dependency, so the publish stage writes this flat JSON list beside
the feed: ``<out>/route-index.json``. ``GET /routes`` serves it, and the
``/contribute`` correction flow needs nothing else to let a rider find the route
they want to fix.

What is in it, and what is deliberately not
-------------------------------------------
Only the two vehicle families the registry can accept a correction for today:
``jeep-`` and ``uv-`` routes. Rail, bus and tricycle rows are skipped rather than
half-supported, because a correction targets an LTFRB route number in a schema
whose ``mode`` enum is exactly these two values.

Per row: the GTFS route id, the published short name, the published long name,
the vehicle family, and the two terminals parsed out of the long name. The
terminals are a display aid in the picker; they are never submitted. A long name
the parser cannot split yields ``endpoints: null`` — an honest "not published in
this form", not a guess.

The list is display-only: nothing here feeds ``data/routes/``, the registry
schema or a submission payload. Coordinates are absent by construction.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Iterable, List, Mapping, Optional, Sequence

from .gtfs import RouteRow

#: The file name ``GET /routes`` reads, relative to the build output directory.
ROUTE_INDEX_FILENAME = "route-index.json"


#: GTFS route-id prefixes this catalog accepts, and the registry mode each maps to.
#:
#: The publish stage prefixes every merged route id by vehicle family (``jeep-``,
#: ``uv-``, ``bus-``, ``rail-``), so the prefix is the authoritative mode marker;
#: ``route_type`` cannot tell a jeepney from a bus because both are GTFS type 3.
SUPPORTED_MODES: Mapping[str, str] = {
    "jeep-": "jeepney",
    "uv-": "uv-express",
    "bus-": "bus",
}

#: A published name's prefix label, e.g. ``Route 23:`` or ``UV Express:``.
#:
#: Only a recognised vehicle/line word is stripped: a terminal that happens to
#: contain a colon ("SM City: North EDSA") must survive whole, so an arbitrary
#: "anything before a colon" rule would corrupt real names.
_LABEL_PREFIX = re.compile(
    r"^(?:route|jeepney(?:\s+route)?|uv\s*express|bus(?:\s+route)?|lrt|mrt|line)"
    r"\b[^:\n]{0,30}:\s+",
    re.IGNORECASE,
)

#: The ``via`` tail of a published name: the roads, not the terminals.
_VIA_TAIL = re.compile(r"\s+via\s+", re.IGNORECASE)

#: Separators LTFRB and the OSM Wiki use between the two terminals.
#:
#: A spaced hyphen counts; an unspaced one does not, because corridor names such as
#: "Alabang-Zapote" use it inside a single terminal.
_TERMINAL_SEPARATOR = re.compile(r"(?:\u2192|\u21d2|\u2013|\u2014|\s+-\s+)")


def _mode_for(route_id: str) -> Optional[str]:
    """The registry mode for a GTFS route id, or ``None`` when unsupported."""
    for prefix, mode in SUPPORTED_MODES.items():
        if route_id.startswith(prefix):
            return mode
    return None


def parse_endpoints(long_name: str) -> Optional[List[str]]:
    """Split a published route name into its two terminals, or ``None``.

    Handles the forms the feed actually carries::

        "Cubao\u2013Calumpang"                       -> ["Cubao", "Calumpang"]
        "Route 23: Alabang\u2013Plaza Lawton via ..." -> ["Alabang", "Plaza Lawton"]
        "PITX\u2013Dalahican, Lucena City (outbound)" -> ["PITX", "Dalahican, ..."]
        "SM Molino \u2192 WalterMart"                 -> ["SM Molino", "WalterMart"]

    A name with no separator, or with an empty side, returns ``None``: the picker
    shows the name alone rather than a fabricated pair.
    """
    text = _LABEL_PREFIX.sub("", long_name.strip())
    text = _VIA_TAIL.split(text, maxsplit=1)[0].strip()
    parts = _TERMINAL_SEPARATOR.split(text, maxsplit=1)
    if len(parts) != 2:
        return None
    first, second = parts[0].strip(), parts[1].strip()
    if not first or not second:
        return None
    return [first, second]


def route_index_rows(routes: Iterable[RouteRow]) -> List[dict]:
    """The catalog rows for ``routes``, sorted by route id for a stable diff."""
    rows: List[dict] = []
    for route in routes:
        mode = _mode_for(route.route_id)
        if mode is None:
            continue
        rows.append(
            {
                "routeId": route.route_id,
                "code": route.route_short_name.strip(),
                "name": route.route_long_name.strip(),
                "mode": mode,
                "endpoints": parse_endpoints(route.route_long_name),
            }
        )
    rows.sort(key=lambda row: row["routeId"])
    return rows


def write_route_index(path: Path, rows: Sequence[dict]) -> Path:
    """Write the catalog as UTF-8 JSON, creating the directory if needed.

    Compact separators and one-space indentation keep the artifact small enough
    to serve in one response while staying readable in a diff when someone
    inspects a build by hand.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(list(rows), ensure_ascii=False, indent=1) + "\n"
    path.write_text(text, encoding="utf-8")
    return path
