"""Tests for pipeline stage: community route submissions (v1).

Offline only: scratch YAML in ``tmp_path``, no OSM data, no network. The
committed registry is exercised in its empty state; verified rows are synthetic
fixtures, never invented route data claiming to be real.
"""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from pipeline.community import (
    apply_submissions,
    load_route_catalogue,
    load_submissions,
)
from pipeline.inventory import InventoryRoute, load_inventory, route_id_for

REPO_ROOT = Path(__file__).resolve().parents[2]
COMMITTED_REGISTRY = REPO_ROOT / "data" / "community" / "route-submissions.yaml"
INVENTORY_SOURCE_URL = (
    "https://wiki.openstreetmap.org/wiki/Metro_Manila/Jeepney_and_UV_Express_routes"
)


def inventory_document() -> dict:
    """One schema-valid curated row, the left-hand side of every merge test."""
    return {
        "routes": [
            {
                "code": "T101",
                "name": "Bagong Silang - Novaliches via Quirino Highway",
                "mode": "jeepney",
                "endpoints": ["Bagong Silang", "Novaliches"],
                "via_roads": ["Quirino Highway"],
                "stop_landmarks": ["Bagong Silang", "Novaliches"],
                "headway_peak_min": None,
                "headway_offpeak_min": None,
                "typical_length_km": 10.5,
                "operator": None,
                "source_url": INVENTORY_SOURCE_URL,
                "needs_verification": True,
            }
        ]
    }


def verification() -> dict:
    return {
        "verified_at": "2026-11-27",
        "verified_by": "maintainer-one",
        "method": "second-source",
        "note": "Matched the operator notice and a field observation on 2026-11-27.",
    }


def add_submission(**overrides: object) -> dict:
    """A verified route-add row; overrides let a test break one field."""
    entry: dict = {
        "id": "sub-20261127-t123",
        "kind": "route-add",
        "status": "verified",
        "contributor": "rider-one",
        "submitted_at": "2026-11-27",
        "evidence_url": "https://example.org/route-notice/t123",
        "route": {
            "code": "T123",
            "name": "Bagong Silang - Novaliches via Quirino Highway",
            "mode": "jeepney",
            "endpoints": ["Bagong Silang", "Novaliches"],
            "via_roads": ["Quirino Highway"],
            "stop_landmarks": ["Bagong Silang", "Quirino Highway", "Novaliches"],
            "headway_peak_min": None,
            "headway_offpeak_min": None,
            "typical_length_km": None,
            "operator": "Sample Operator",
        },
        "verification": verification(),
        "notes": "Fare looked like P15; fare changes are not applied in v1.",
    }
    entry.update(overrides)
    return entry


def correction_submission(**overrides: object) -> dict:
    """A verified route-correction row targeting T101."""
    entry: dict = {
        "id": "sub-20261127-t101",
        "kind": "route-correction",
        "status": "verified",
        "contributor": "rider-two",
        "submitted_at": "2026-11-27",
        "evidence_url": "https://example.org/operator-notice/t101",
        "patch": {
            "target": {"code": "T101", "mode": "jeepney"},
            "fields": {
                "name": "Bagong Silang - Novaliches via Quirino Highway (corrected)",
                "stop_landmarks": ["Bagong Silang", "Quirino Highway", "Novaliches"],
                "headway_peak_min": 5,
            },
        },
        "verification": verification(),
    }
    entry.update(overrides)
    return entry


def write_registry(tmp_path: Path, submissions: list[dict]) -> Path:
    path = tmp_path / "route-submissions.yaml"
    path.write_text(yaml.safe_dump({"submissions": submissions}), encoding="utf-8")
    return path


def write_inventory(tmp_path: Path) -> Path:
    routes = tmp_path / "routes"
    routes.mkdir(parents=True)
    path = routes / "jeepney-inventory.yaml"
    path.write_text(yaml.safe_dump(inventory_document()), encoding="utf-8")
    return path


def write_catalogue(tmp_path: Path, submissions: list[dict]) -> Path:
    """A data root with a curated inventory and a community registry."""
    inventory_path = write_inventory(tmp_path)
    community = tmp_path / "community"
    community.mkdir()
    (community / "route-submissions.yaml").write_text(
        yaml.safe_dump({"submissions": submissions}), encoding="utf-8"
    )
    return inventory_path


def base_route(tmp_path: Path) -> InventoryRoute:
    return load_inventory(write_inventory(tmp_path))[0]


# --------------------------------------------------------------------------
# loading
# --------------------------------------------------------------------------


def test_committed_registry_loads_empty() -> None:
    assert load_submissions(COMMITTED_REGISTRY) == []


def test_load_submissions_reads_a_verified_row(tmp_path: Path) -> None:
    path = write_registry(tmp_path, [add_submission()])

    [submission] = load_submissions(path)

    assert submission.id == "sub-20261127-t123"
    assert submission.kind == "route-add"
    assert submission.status == "verified"
    assert submission.route is not None
    assert submission.route["code"] == "T123"
    assert submission.verification is not None


def test_schema_error_names_the_offending_submission_id(tmp_path: Path) -> None:
    row = add_submission()
    row.pop("verification")  # verified rows require the verification block
    path = write_registry(tmp_path, [row])

    with pytest.raises(ValueError, match="sub-20261127-t123"):
        load_submissions(path)


def test_duplicate_submission_ids_are_rejected(tmp_path: Path) -> None:
    first = add_submission()
    second = add_submission(status="pending")
    path = write_registry(tmp_path, [first, second])

    with pytest.raises(ValueError, match="duplicate submission id"):
        load_submissions(path)


def test_missing_registry_file_raises(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        load_submissions(tmp_path / "absent.yaml")


# --------------------------------------------------------------------------
# applying
# --------------------------------------------------------------------------


def test_pending_and_rejected_rows_never_reach_the_catalogue(tmp_path: Path) -> None:
    routes = [base_route(tmp_path)]
    submissions = load_submissions(
        write_registry(
            tmp_path,
            [
                add_submission(status="pending"),
                correction_submission(status="rejected"),
            ],
        )
    )

    assert apply_submissions(routes, submissions) == routes


def test_verified_addition_appends_a_community_row(tmp_path: Path) -> None:
    routes = [base_route(tmp_path)]
    submissions = load_submissions(write_registry(tmp_path, [add_submission()]))

    merged = apply_submissions(routes, submissions)

    assert [route.code for route in merged] == ["T101", "T123"]
    added = merged[1]
    assert route_id_for(added) == "jeep-T123"
    assert added.origin == "community"
    assert added.community_submission_id == "sub-20261127-t123"
    assert added.source_url == "https://example.org/route-notice/t123"
    assert added.needs_verification is False
    assert added.stop_landmarks == ("Bagong Silang", "Quirino Highway", "Novaliches")


def test_verified_correction_patches_fields_without_flipping_the_route_flag(
    tmp_path: Path,
) -> None:
    routes = [base_route(tmp_path)]
    submissions = load_submissions(write_registry(tmp_path, [correction_submission()]))

    [corrected] = apply_submissions(routes, submissions)

    assert corrected.name.endswith("(corrected)")
    assert corrected.stop_landmarks == ("Bagong Silang", "Quirino Highway", "Novaliches")
    assert corrected.headway_peak_min == 5
    # A correction verifies the fields it touches, not the whole inventory row.
    assert corrected.needs_verification is True
    assert corrected.origin == "inventory"
    assert corrected.community_submission_id == "sub-20261127-t101"


def test_correction_with_unknown_target_raises_naming_the_submission(
    tmp_path: Path,
) -> None:
    routes = [base_route(tmp_path)]
    row = correction_submission()
    row["patch"]["target"]["code"] = "T999"
    submissions = load_submissions(write_registry(tmp_path, [row]))

    with pytest.raises(ValueError, match="sub-20261127-t101"):
        apply_submissions(routes, submissions)


def test_duplicate_route_code_is_an_error(tmp_path: Path) -> None:
    routes = [base_route(tmp_path)]
    # T101 already exists; T101 and t101 must collide case-insensitively.
    duplicate = add_submission(id="sub-20261127-t101-dup")
    duplicate["route"]["code"] = "T101"
    submissions = load_submissions(write_registry(tmp_path, [duplicate]))

    with pytest.raises(ValueError, match="sub-20261127-t101-dup"):
        apply_submissions(routes, submissions)


# --------------------------------------------------------------------------
# catalogue loader
# --------------------------------------------------------------------------


def test_load_route_catalogue_applies_a_sibling_registry(tmp_path: Path) -> None:
    inventory_path = write_catalogue(tmp_path, [add_submission()])

    catalogue = load_route_catalogue(inventory_path)

    assert [route.code for route in catalogue] == ["T101", "T123"]
    assert catalogue[1].community_submission_id == "sub-20261127-t123"


def test_load_route_catalogue_without_a_registry_returns_the_inventory(
    tmp_path: Path,
) -> None:
    inventory_path = write_inventory(tmp_path)

    catalogue = load_route_catalogue(inventory_path)

    assert [route.code for route in catalogue] == ["T101"]
    assert catalogue[0].origin == "inventory"
