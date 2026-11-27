"""Community route submissions: the verified rider-contributed route layer.

Why this stage exists
---------------------
BiyaHey! is community-powered: riders add the jeepney / UV Express routes the
OSM-derived feed does not have, and correct the ones that are wrong. This module
is the data-build half of that loop. It reads
``data/community/route-submissions.yaml`` (the audit-trail registry), applies
only the rows a maintainer marked ``status: verified``, and returns a catalogue
the rest of the pipeline can build exactly like the curated inventory.

Contract
--------
* Corrections are applied in file order to the catalogue row named by
  ``patch.target``; the row is rebuilt with :func:`dataclasses.replace`, so a
  correction cannot silently drop a field. A target that is not in the
  catalogue raises, naming the submission id — never a silent no-op.
* Additions are appended in file order after the corrections. A duplicate
  ``code + mode`` (case-insensitively) raises, naming the submission id.
* A corrected row keeps its source ``origin`` and ``needs_verification`` flag:
  the community record verifies the fields it touches, not the whole row.
  An added row gets ``origin="community"`` and ``needs_verification=False``
  because the maintainer verification *is* its provenance.
* ``pending`` and ``rejected`` rows are parsed and validated but never applied.

The public workflow, verification ladder and reviewer checklist live in
``docs/COMMUNITY-ROUTES.md``; the schema is
``data/community/schema/route-submissions.schema.json``.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Union

import yaml
from jsonschema.validators import validator_for

from .inventory import InventoryRoute, load_inventory

__all__ = [
    "CommunitySubmission",
    "apply_submissions",
    "load_route_catalogue",
    "load_submissions",
]

#: The shipped community registry schema. A scratch file's sibling schema
#: (``<dir>/schema/<stem>.schema.json``) wins, exactly like the inventory loader.
DEFAULT_SCHEMA_PATH = (
    Path(__file__).resolve().parents[2]
    / "data"
    / "community"
    / "schema"
    / "route-submissions.schema.json"
)

#: Registry path relative to the data root, used when no explicit path is given.
COMMUNITY_PATH_IN_DATA = (Path("community") / "route-submissions.yaml").parts


@dataclass(frozen=True)
class CommunitySubmission:
    """One row of the community registry, exactly as the file publishes it.

    The schema is the authority for which fields are present (``route`` for an
    addition, ``patch`` for a correction, ``verification`` for a verified row),
    so they stay mappings here instead of being flattened into a second, partial
    copy of the inventory contract.
    """

    id: str
    kind: str
    status: str
    contributor: str
    submitted_at: str
    evidence_url: str
    route: Optional[Mapping[str, Any]] = None
    patch: Optional[Mapping[str, Any]] = None
    verification: Optional[Mapping[str, Any]] = None
    notes: Optional[str] = None


def load_submissions(path: Union[Path, str]) -> List[CommunitySubmission]:
    """Read and schema-validate a community registry file.

    Args:
        path: YAML file (the committed registry, or a scratch file in a test).
            The schema is looked up next to the file first and otherwise from
            :data:`DEFAULT_SCHEMA_PATH`.

    Returns:
        The submissions in file order.

    Raises:
        FileNotFoundError: if ``path`` is not a file.
        ValueError: if the YAML does not parse, violates the schema, or repeats a
            submission id. Schema errors name the offending submission id, so a
            reviewer sees the row rather than a JSON pointer.
    """
    source = Path(path)
    if not source.is_file():
        raise FileNotFoundError(f"community registry not found: {source}")

    try:
        document = yaml.safe_load(source.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise ValueError(f"{source}: not valid YAML: {exc}") from exc

    schema_path = _schema_path_for(source)
    _validate(source, document, schema_path)

    submissions = [_to_submission(entry) for entry in document["submissions"]]

    seen = set()
    for submission in submissions:
        if submission.id in seen:
            raise ValueError(f"{source}: duplicate submission id {submission.id!r}")
        seen.add(submission.id)
    return submissions


def apply_submissions(
    routes: Sequence[InventoryRoute], submissions: Sequence[CommunitySubmission]
) -> List[InventoryRoute]:
    """Apply verified corrections and append verified additions.

    Args:
        routes: the catalogue loaded from the curated inventory (or any earlier
            catalogue), in file order.
        submissions: the registry rows in file order.

    Returns:
        A new list: the input rows in order (corrections rebuilt in place), then
        the verified additions in submission order.

    Raises:
        ValueError: a correction whose target is missing, or an addition whose
            ``code + mode`` already exists. Both messages name the submission id.
    """
    merged: List[InventoryRoute] = list(routes)
    for submission in submissions:
        if submission.status != "verified":
            continue
        if submission.kind == "route-add":
            _add_route(merged, submission)
        elif submission.kind == "route-correction":
            _correct_route(merged, submission)
        else:  # pragma: no cover - the schema pins the enum
            raise ValueError(f"{submission.id}: unknown submission kind {submission.kind!r}")
    return merged


def load_route_catalogue(
    inventory_path: Union[Path, str], community_path: Optional[Union[Path, str]] = None
) -> List[InventoryRoute]:
    """Load the curated inventory plus its verified community layer.

    Args:
        inventory_path: the curated inventory YAML (usually
            ``data/routes/jeepney-inventory.yaml``).
        community_path: the community registry; defaults to
            ``<data>/community/route-submissions.yaml`` next to the inventory's
            data root (``inventory_path.parent.parent``). A missing registry is
            a legitimate no-op — a scratch data root, or a repository before its
            first accepted submission.

    Returns:
        The merged :class:`~pipeline.inventory.InventoryRoute` catalogue.
    """
    routes = load_inventory(inventory_path)
    source = (
        Path(community_path)
        if community_path is not None
        else Path(inventory_path).parent.parent.joinpath(*COMMUNITY_PATH_IN_DATA)
    )
    if not source.is_file():
        return routes
    return apply_submissions(routes, load_submissions(source))


# --------------------------------------------------------------------------
# applying helpers
# --------------------------------------------------------------------------


def _key(code: str, mode: str) -> tuple:
    """Case-insensitive catalogue identity: ``(code, mode)``."""
    return (code.casefold(), mode)


def _add_route(merged: List[InventoryRoute], submission: CommunitySubmission) -> None:
    route = submission.route
    if route is None:  # pragma: no cover - the schema requires it for route-add
        raise ValueError(f"{submission.id}: route-add is missing its route block")
    if any(_key(row.code, row.mode) == _key(route["code"], route["mode"]) for row in merged):
        raise ValueError(
            f"{submission.id}: route {route['code']!r} ({route['mode']}) already exists "
            f"in the catalogue; submit a route-correction instead"
        )
    merged.append(
        InventoryRoute(
            code=route["code"],
            name=route["name"],
            mode=route["mode"],
            endpoints=tuple(route["endpoints"]),
            via_roads=tuple(route["via_roads"]),
            stop_landmarks=tuple(route["stop_landmarks"]),
            headway_peak_min=route["headway_peak_min"],
            headway_offpeak_min=route["headway_offpeak_min"],
            typical_length_km=route["typical_length_km"],
            operator=route["operator"],
            source_url=submission.evidence_url,
            needs_verification=False,
            origin="community",
            community_submission_id=submission.id,
        )
    )


def _correct_route(merged: List[InventoryRoute], submission: CommunitySubmission) -> None:
    patch = submission.patch
    if patch is None:  # pragma: no cover - the schema requires it for corrections
        raise ValueError(f"{submission.id}: route-correction is missing its patch block")
    target = patch["target"]
    index = next(
        (
            position
            for position, row in enumerate(merged)
            if _key(row.code, row.mode) == _key(target["code"], target["mode"])
        ),
        None,
    )
    if index is None:
        raise ValueError(
            f"{submission.id}: correction target {target['code']!r} "
            f"({target['mode']}) is not in the catalogue"
        )
    changes: Dict[str, Any] = {}
    for field, value in patch["fields"].items():
        if field in ("endpoints", "via_roads", "stop_landmarks"):
            changes[field] = tuple(value)
        else:
            changes[field] = value
    changes["community_submission_id"] = submission.id
    merged[index] = replace(merged[index], **changes)


# --------------------------------------------------------------------------
# loading helpers
# --------------------------------------------------------------------------


def _schema_path_for(source: Path) -> Path:
    """Prefer a schema beside the data file; fall back to the shipped one."""
    local = source.parent / "schema" / f"{source.stem}.schema.json"
    return local if local.is_file() else DEFAULT_SCHEMA_PATH


def _validate(source: Path, document: Any, schema_path: Path) -> None:
    """Validate a parsed registry, naming submission ids in failures."""
    try:
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise ValueError(f"{source}: cannot read community schema {schema_path}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise ValueError(
            f"{source}: community schema {schema_path} is not JSON: {exc}"
        ) from exc

    validator = validator_for(schema)(schema)
    errors = sorted(
        validator.iter_errors(document),
        key=lambda error: [str(part) for part in error.absolute_path],
    )
    if not errors:
        return

    details = []
    for error in errors:
        location = "/".join(str(part) for part in error.absolute_path)
        where = f"{location}: " if location else ""
        details.append(f"{_offending_id(document, error)}: {where}{error.message}")
    raise ValueError(
        f"{source}: community registry does not match {schema_path.name}:\n  "
        + "\n  ".join(details)
    )


def _offending_id(document: Any, error: Any) -> str:
    """Find the submission id a schema error belongs to, for a readable message."""
    parts = list(error.absolute_path)
    for index, part in enumerate(parts):
        if part != "submissions" or index + 1 >= len(parts):
            continue
        position = parts[index + 1]
        entries = document.get("submissions") if isinstance(document, dict) else None
        if isinstance(entries, list) and isinstance(position, int) and 0 <= position < len(entries):
            entry = entries[position]
            if isinstance(entry, dict):
                submission_id = entry.get("id")
                if isinstance(submission_id, str) and submission_id.strip():
                    return submission_id
        return f"submissions[{position}]"
    return "<submissions>"


def _to_submission(entry: Mapping[str, Any]) -> CommunitySubmission:
    """Build a CommunitySubmission from a schema-validated mapping."""
    return CommunitySubmission(
        id=entry["id"],
        kind=entry["kind"],
        status=entry["status"],
        contributor=entry["contributor"],
        submitted_at=entry["submitted_at"],
        evidence_url=entry["evidence_url"],
        route=entry.get("route"),
        patch=entry.get("patch"),
        verification=entry.get("verification"),
        notes=entry.get("notes"),
    )
