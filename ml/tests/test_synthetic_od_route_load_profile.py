from __future__ import annotations

import csv
from pathlib import Path

from metroinduct_ml.mmts_synthetic.route_load_profile import build_synthetic_od_route_load_profile


def _write_sections(path: Path) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["route_id", "sequence_number", "section_id", "from_station_id", "to_station_id"])
        writer.writerow(["R1", 1, "S1", "A", "B"])
        writer.writerow(["R1", 2, "S2", "B", "C"])


def _write_od(path: Path) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["timestamp_local", "timezone", "route_id", "origin_station_id", "destination_station_id", "passenger_journeys_simulated", "measurement_type", "data_provenance", "dataset_id"])
        writer.writerow(["2023-01-02 08:00:00", "Asia/Kolkata", "R1", "A", "C", 6, "OD_JOURNEYS_SIMULATED", "SYNTHETIC", "DATASET_03"])
        writer.writerow(["2023-01-02 08:00:00", "Asia/Kolkata", "R1", "A", "B", 4, "OD_JOURNEYS_SIMULATED", "SYNTHETIC", "DATASET_03"])
        writer.writerow(["2023-01-02 08:00:00", "Asia/Kolkata", "R1", "B", "C", 3, "OD_JOURNEYS_SIMULATED", "SYNTHETIC", "DATASET_03"])


def test_overlapping_od_journeys_accumulate_per_section_but_sections_are_not_summed(tmp_path: Path) -> None:
    sections = tmp_path / "sections.csv"
    od = tmp_path / "od.csv"
    _write_sections(sections)
    _write_od(od)
    result = build_synthetic_od_route_load_profile("2024-01-01", 8, od_path=od, sections_path=sections)
    by_section = {item["sectionId"]: item["meanConcurrentSyntheticPassengers"] for item in result["routeSectionLoads"]}
    assert by_section == {"S1": 10.0, "S2": 9.0}
    assert result["peakConcurrentSyntheticPassengerCount"] == 10
    assert result["peakSectionId"] == "S1"
    assert result["provenance"] == "SYNTHETIC"
    assert "never summed across the route" in result["assumption"]
