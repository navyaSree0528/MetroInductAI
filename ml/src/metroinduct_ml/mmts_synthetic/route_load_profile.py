"""Explicitly synthetic OD-to-section load-window profile (not observed occupancy)."""

from __future__ import annotations

import csv
from datetime import date, datetime
from functools import lru_cache
from hashlib import sha256
from math import ceil
from pathlib import Path
from typing import Any

from metroinduct_ml.config import PROJECT_ROOT


DATASET_ID = "DATASET_03"
MEASUREMENT = "OD_JOURNEYS_SIMULATED"
TIMEZONE = "Asia/Kolkata"
ASSUMPTION = (
    "Synthetic overlap convention: all simulated OD journeys in each source hour are treated as concurrently present "
    "on every consecutive route section they traverse. This is a demonstration assumption, not observed onboard occupancy. "
    "For each route-period, section loads are summed across overlapping OD journeys, then the maximum single section load "
    "is used; section loads are never summed across the route."
)


def _sha256(path: Path) -> str:
    digest = sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _read_sections(path: Path) -> dict[str, list[dict[str, Any]]]:
    routes: dict[str, list[dict[str, Any]]] = {}
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            route = row["route_id"].strip()
            sequence = int(row["sequence_number"])
            routes.setdefault(route, []).append({
                "sectionId": row["section_id"].strip(),
                "sequence": sequence,
                "fromStationId": row["from_station_id"].strip(),
                "toStationId": row["to_station_id"].strip(),
            })
    for route, sections in routes.items():
        sections.sort(key=lambda item: item["sequence"])
        if [item["sequence"] for item in sections] != list(range(1, len(sections) + 1)):
            raise ValueError(f"Dataset 02 route {route} has a non-contiguous section sequence.")
        for previous, current in zip(sections, sections[1:]):
            if previous["toStationId"] != current["fromStationId"]:
                raise ValueError(f"Dataset 02 route {route} has a disconnected station sequence.")
    return routes


@lru_cache(maxsize=2)
def _load_profile(od_path_string: str, sections_path_string: str) -> dict[str, Any]:
    od_path = Path(od_path_string)
    sections_path = Path(sections_path_string)
    routes = _read_sections(sections_path)
    sequence_index = {
        route: {sections[0]["fromStationId"]: 0, **{item["toStationId"]: index + 1 for index, item in enumerate(sections)}}
        for route, sections in routes.items()
    }
    # Accumulate one hourly cohort at a time; avoid retaining 1.7M section-key rows.
    samples_by_profile: dict[tuple[int, int], set[str]] = {}
    daily_peaks: dict[tuple[str, int], int] = {}
    section_totals: dict[tuple[int, int, str, str], int] = {}
    section_sample_counts: dict[tuple[int, int, str, str], int] = {}
    current_window: tuple[str, int] | None = None
    window_loads: dict[tuple[str, str], int] = {}
    window_pairs: set[tuple[str, str, str]] = set()
    source_rows = 0

    def flush_window() -> None:
        if current_window is None:
            return
        day, hour = current_window
        profile = (date.fromisoformat(day).weekday(), hour)
        samples_by_profile.setdefault(profile, set()).add(day)
        daily_peaks[current_window] = max(window_loads.values(), default=0)
        for (route_id, section_id), count in window_loads.items():
            key = (profile[0], hour, route_id, section_id)
            section_totals[key] = section_totals.get(key, 0) + count
            section_sample_counts[key] = section_sample_counts.get(key, 0) + 1

    with od_path.open("r", encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            source_rows += 1
            if row.get("data_provenance") != "SYNTHETIC" or row.get("dataset_id") != DATASET_ID or row.get("measurement_type") != MEASUREMENT:
                raise ValueError("Dataset 03 OD file contains a row with unexpected provenance or measurement type.")
            if row.get("timezone") != TIMEZONE:
                raise ValueError("Dataset 03 OD file contains an unsupported timezone.")
            route_id = row.get("route_id", "").strip()
            if route_id not in routes:
                raise ValueError(f"Dataset 03 OD row references an unknown Dataset 02 route: {route_id}")
            timestamp = datetime.strptime(row["timestamp_local"], "%Y-%m-%d %H:%M:%S")
            if timestamp.minute != 0 or timestamp.second != 0:
                raise ValueError("Dataset 03 OD source interval is not aligned to a whole hour.")
            window = (timestamp.date().isoformat(), timestamp.hour)
            if current_window is not None and window != current_window:
                flush_window()
                if window < current_window:
                    raise ValueError("Dataset 03 OD source timestamps are not chronological.")
                window_loads = {}
                window_pairs = set()
            current_window = window
            count = int(row["passenger_journeys_simulated"])
            if count < 0:
                raise ValueError("Dataset 03 OD source contains a negative passenger journey count.")
            origin = row.get("origin_station_id", "").strip()
            destination = row.get("destination_station_id", "").strip()
            pair_key = (route_id, origin, destination)
            if pair_key in window_pairs:
                raise ValueError("Dataset 03 OD source contains a duplicate route/pair/hour record.")
            window_pairs.add(pair_key)
            sequence = sequence_index[route_id]
            if origin not in sequence or destination not in sequence or sequence[origin] >= sequence[destination]:
                raise ValueError("Dataset 03 OD row is not forward-compatible with its historical route sequence.")
            # Each OD journey contributes to every consecutive section between origin and destination.
            sections = routes[route_id]
            for section_index in range(sequence[origin], sequence[destination]):
                section_id = sections[section_index]["sectionId"]
                key = (route_id, section_id)
                window_loads[key] = window_loads.get(key, 0) + count

    flush_window()

    if source_rows == 0:
        raise ValueError("Dataset 03 synthetic OD source contains no records.")

    return {
        "routes": routes,
        "samplesByProfile": samples_by_profile,
        "dailyPeaks": daily_peaks,
        "sectionTotals": section_totals,
        "sectionSampleCounts": section_sample_counts,
        "sourceRows": source_rows,
        "odSha256": _sha256(od_path),
        "sectionsSha256": _sha256(sections_path),
    }


def build_synthetic_od_route_load_profile(
    operating_date: str,
    hour: int,
    *,
    od_path: Path | None = None,
    sections_path: Path | None = None,
) -> dict[str, Any]:
    """Return a matching weekday/hour synthetic profile using peak section, not route-summed, load."""
    selected_date = date.fromisoformat(operating_date)
    if type(hour) is not int or not 0 <= hour <= 23:
        raise ValueError("A selected operating hour from 0 through 23 is required.")
    od_path = od_path or PROJECT_ROOT / "data" / "processed" / "passenger_demand" / "synthetic" / "synthetic_od_demand.csv"
    sections_path = sections_path or PROJECT_ROOT / "data" / "processed" / "route_sections" / "mmts_route_sections_final.csv"
    profile = _load_profile(str(od_path.resolve()), str(sections_path.resolve()))
    weekday = selected_date.weekday()
    sample_dates = profile["samplesByProfile"].get((weekday, hour), set())
    if not sample_dates:
        raise ValueError("Dataset 03 has no synthetic OD profile for the selected weekday/hour.")

    section_loads: list[dict[str, Any]] = []
    route_sections: dict[str, list[dict[str, Any]]] = profile["routes"]
    for route_id, sections in route_sections.items():
        for section in sections:
            key = (weekday, hour, route_id, section["sectionId"])
            total = profile["sectionTotals"].get(key, 0)
            section_samples = profile["sectionSampleCounts"].get(key, 0)
            # Each sample is one date/hour OD cohort; absent journeys are explicit zero within this synthetic generator.
            mean_load = total / len(sample_dates)
            section_loads.append({
                "routeId": route_id,
                "sectionId": section["sectionId"],
                "sequenceNumber": section["sequence"],
                "fromStationId": section["fromStationId"],
                "toStationId": section["toStationId"],
                "meanConcurrentSyntheticPassengers": mean_load,
                "sourceDaysWithSectionRecords": section_samples,
            })
    if not section_loads:
        raise ValueError("Dataset 03 did not produce any route-section loads for the selected profile.")
    peak_section = max(section_loads, key=lambda item: (item["meanConcurrentSyntheticPassengers"], item["routeId"], item["sequenceNumber"]))
    representative_peak = ceil(peak_section["meanConcurrentSyntheticPassengers"])
    return {
        "sourceDatasetId": DATASET_ID,
        "sourceFile": od_path.name,
        "sourceSha256": profile["odSha256"],
        "routeSectionsSha256": profile["sectionsSha256"],
        "provenance": "SYNTHETIC",
        "measurement": "PASSENGERS_PER_TRAIN_LOAD_WINDOW",
        "sourceMeasure": MEASUREMENT,
        "selectedOperatingDate": operating_date,
        "selectedHour": hour,
        "matchingSyntheticDayCount": len(sample_dates),
        "peakConcurrentSyntheticPassengerCount": representative_peak,
        "peakRouteId": peak_section["routeId"],
        "peakSectionId": peak_section["sectionId"],
        "peakSectionMeanPassengerCount": peak_section["meanConcurrentSyntheticPassengers"],
        "routeSectionLoads": section_loads,
        "aggregationMethod": "OD_JOURNEYS_TO_CONSECUTIVE_SECTIONS_THEN_PEAK_SECTION_PER_HOUR; AVERAGE_MATCHING_SYNTHETIC_WEEKDAY_HOUR_PROFILES",
        "assumption": ASSUMPTION,
        "sourceRows": profile["sourceRows"],
        "operationalValidation": False,
    }
