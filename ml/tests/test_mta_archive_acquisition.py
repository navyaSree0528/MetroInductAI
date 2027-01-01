"""Offline checks for the bounded MTA acquisition script."""

import csv
import importlib.util
from pathlib import Path
from urllib.parse import parse_qs, urlparse


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "acquire_mta_2024_archive.py"
SPEC = importlib.util.spec_from_file_location("mta_acquisition", SCRIPT)
assert SPEC is not None and SPEC.loader is not None
mta_acquisition = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mta_acquisition)


def test_query_is_bounded_and_uses_reviewed_subway_aggregation() -> None:
    query = parse_qs(urlparse(mta_acquisition._query(50_000, 50_000)).query)
    assert query["$where"] == [
        "transit_mode='subway' AND transit_timestamp >= '2024-01-01T00:00:00' "
        "AND transit_timestamp < '2024-09-01T00:00:00'"
    ]
    assert query["$select"] == ["transit_timestamp,station_complex_id,sum(ridership) as passenger_count"]
    assert query["$group"] == ["transit_timestamp,station_complex_id"]
    assert query["$order"] == ["transit_timestamp,station_complex_id"]
    assert query["$offset"] == ["50000"]
    assert query["$limit"] == ["50000"]
    assert "transfers" not in query["$select"][0]


def test_timezone_map_marks_spring_forward_gap_and_offsets(tmp_path: Path) -> None:
    timezone_path = tmp_path / "timezone-map.csv"
    method = mta_acquisition._write_timezone_map(timezone_path)
    with timezone_path.open(encoding="utf-8", newline="") as handle:
        rows = {row["local_timestamp"]: row for row in csv.DictReader(handle)}

    assert rows["2024-03-10T01:00:00"]["offset_minutes"] == "-300"
    assert rows["2024-03-10T02:00:00"]["is_invalid"] == "true"
    assert rows["2024-03-10T03:00:00"]["offset_minutes"] == "-240"
    assert "America/New_York" in method or "statutory DST fallback" in method
    assert all(row["is_ambiguous"] == "false" for row in rows.values())
