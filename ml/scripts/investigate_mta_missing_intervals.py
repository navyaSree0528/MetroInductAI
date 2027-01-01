"""Reconstruct missing station-hour slots in the verified MTA 2024 archive.

This is an isolated diagnostic. It never changes observations, fills gaps, or
updates the production quality gate. Its schedule/alert conclusions remain
conservative unless a historically verified station-complex crosswalk exists.
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys

ML_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML_ROOT / "src"))
from metroinduct_ml.evaluation.mta_baseline import (  # noqa: E402
    load_verified_mta_archive,
)

UTC = timezone.utc
HOUR = timedelta(hours=1)
EXPECTED_CANONICAL_SHA256 = "cdb853fcb3f486bd37819a2c98f956a8254b16dab1dc1dfc61554bdc9cc4f7b4"
EXPECTED_MISSING = 53_586
EXPECTED_GAP_RUNS = 16_664


def _weekpart(local: datetime) -> str:
    return "WEEKDAY" if local.weekday() < 5 else "WEEKEND"


def _timepart(local: datetime) -> str:
    return "OVERNIGHT" if local.hour < 6 or local.hour >= 22 else "DAYTIME"


def _length_class(hours: int) -> str:
    if hours <= 2:
        return "SHORT_1_2_HOURS"
    if hours <= 11:
        return "MEDIUM_3_11_HOURS"
    return "LONG_12_PLUS_HOURS"


def reconstruct_missingness(observations, timezone_map) -> dict[str, object]:
    """Match validation.py's within-observed-span hourly gap calculation."""
    instant_to_local: dict[datetime, datetime] = {}
    for local, offset_minutes in timezone_map.offsets_minutes.items():
        instant = (local - timedelta(minutes=offset_minutes)).replace(tzinfo=UTC)
        instant_to_local[instant] = local

    last_by_station: dict[str, datetime] = {}
    first_by_station: dict[str, datetime] = {}
    missing_interval_count = 0
    weekday_weekend = Counter()
    hour_of_day = Counter()
    time_of_day = Counter()
    gap_runs: list[dict[str, object]] = []

    for observation in observations:
        station_id = observation.station_id
        instant = observation.timestamp_utc
        first_by_station.setdefault(station_id, instant)
        previous = last_by_station.get(station_id)
        if previous is not None:
            delta = instant - previous
            hours = int(delta.total_seconds() // 3600)
            if hours > 1:
                length = hours - 1
                start = previous + HOUR
                end = instant - HOUR
                try:
                    local_start = instant_to_local[start]
                    local_end = instant_to_local[end]
                except KeyError as error:
                    raise ValueError("A missing UTC hour has no verified local-time mapping.") from error
                gap_runs.append({
                    "station_complex_id": station_id,
                    "start_utc": start.isoformat(),
                    "end_utc": end.isoformat(),
                    "start_local": local_start.isoformat(),
                    "end_local": local_end.isoformat(),
                    "length_hours": length,
                    "weekday_weekend": _weekpart(local_start),
                    "time_of_day": _timepart(local_start),
                    "length_class": _length_class(length),
                })
                current = start
                while current <= end:
                    local = instant_to_local[current]
                    weekday_weekend[_weekpart(local)] += 1
                    hour_of_day[str(local.hour)] += 1
                    time_of_day[_timepart(local)] += 1
                    missing_interval_count += 1
                    current += HOUR
        last_by_station[station_id] = instant

    expected_slots = sum(
        int((last_by_station[station] - first_by_station[station]).total_seconds() // 3600) + 1
        for station in first_by_station
    )
    observed_slots = len(observations)
    length_distribution = Counter(str(run["length_hours"]) for run in gap_runs)
    length_class_distribution = Counter(str(run["length_class"]) for run in gap_runs)
    runs_by_station = Counter(str(run["station_complex_id"]) for run in gap_runs)
    return {
        "method": "For each station_complex_id, count absent hourly UTC instants strictly between its first and last observed instant; no leading/trailing periods are imputed.",
        "expected_slots_within_station_spans": expected_slots,
        "observed_slots": observed_slots,
        "missing_intervals": missing_interval_count,
        "coverage_percent": round(observed_slots / expected_slots * 100, 2) if expected_slots else None,
        "complexes_affected": len(runs_by_station),
        "consecutive_gap_runs": len(gap_runs),
        "gap_length_distribution_hours": dict(sorted(length_distribution.items(), key=lambda pair: int(pair[0]))),
        "gap_length_class_distribution": dict(sorted(length_class_distribution.items())),
        "weekday_weekend_missing_interval_distribution": dict(sorted(weekday_weekend.items())),
        "local_hour_of_day_missing_interval_distribution": {str(hour): hour_of_day.get(str(hour), 0) for hour in range(24)},
        "overnight_daytime_missing_interval_distribution": dict(sorted(time_of_day.items())),
        "audit_time_of_day_definition": "OVERNIGHT means local hour 00:00-05:59 or 22:00-23:59; DAYTIME means 06:00-21:59. This is a descriptive reporting bucket, not an MTA service calendar.",
        "affected_complex_gap_run_counts": {station: runs_by_station[station] for station in sorted(runs_by_station)},
        "gap_runs": gap_runs,
    }


def select_representative_runs(gap_runs: list[dict[str, object]]) -> list[dict[str, object]]:
    """Select deterministic quantiles from weekday/weekend, time and length strata."""
    strata: dict[tuple[str, str, str], list[dict[str, object]]] = defaultdict(list)
    for run in gap_runs:
        key = (str(run["weekday_weekend"]), str(run["time_of_day"]), str(run["length_class"]))
        strata[key].append(run)
    selected: list[dict[str, object]] = []
    used: set[tuple[str, str]] = set()
    for key in sorted(strata):
        runs = sorted(strata[key], key=lambda run: (run["start_local"], run["station_complex_id"]))
        # Use quartile-like positions where possible, then prefer a different
        # complex to ensure the sample is not dominated by one location.
        positions = sorted({(len(runs) - 1) // 4, (3 * (len(runs) - 1)) // 4})
        chosen: list[dict[str, object]] = []
        for position in positions:
            candidates = [runs[position], *runs[position + 1 :], *reversed(runs[:position])]
            pick = next((candidate for candidate in candidates if (str(candidate["station_complex_id"]), key[2]) not in used and all(candidate["station_complex_id"] != item["station_complex_id"] for item in chosen)), None)
            if pick is None:
                pick = runs[position]
            if pick not in chosen:
                chosen.append(pick)
                used.add((str(pick["station_complex_id"]), key[2]))
        for run in chosen:
            selected.append({
                "missing_local_timestamp": run["start_local"],
                "missing_utc_timestamp": run["start_utc"],
                "station_complex_id": run["station_complex_id"],
                "gap_run_start_local": run["start_local"],
                "gap_run_end_local": run["end_local"],
                "gap_length_hours": run["length_hours"],
                "sample_stratum": {
                    "weekday_weekend": run["weekday_weekend"],
                    "time_of_day": run["time_of_day"],
                    "length_class": run["length_class"],
                },
                "schedule_mapping_status": "MAPPING_AMBIGUOUS",
                "schedule_evidence": "No historically verified 2024 GTFS-stop-to-station-complex crosswalk was available; current crosswalk is not assumed historical.",
                "alert_evidence": "No interval-specific alert can be joined without a verified station/route mapping and an affected-service time range.",
                "classification": "MAPPING_AMBIGUOUS",
                "confirmed_station_closure": False,
            })
    return selected


def build_report(archive_path: Path, manifest_path: Path) -> dict[str, object]:
    observations, manifest = load_verified_mta_archive(archive_path, manifest_path)
    if manifest.get("canonical_aggregated_sha256") != EXPECTED_CANONICAL_SHA256:
        raise ValueError("Restored canonical data hash does not match the expected MTA dataset.")
    if manifest.get("dataset_id") != "wujg-7c2s":
        raise ValueError("Unexpected dataset ID.")
    timezone_map = manifest.get("_timezone_map")
    if timezone_map is None:
        raise ValueError("Verified timezone map was not loaded.")
    if datetime(2024, 3, 10, 2) not in timezone_map.nonexistent_local_times:
        raise ValueError("Timezone map does not mark the New York spring-forward hour as nonexistent.")

    missingness = reconstruct_missingness(observations, timezone_map)
    gap_runs = missingness.pop("gap_runs")
    sample = select_representative_runs(gap_runs)
    schedule_actual = {
        "dataset_id": "ebrw-j62c",
        "source_url": "https://data.ny.gov/Transportation/MTA-Subway-Schedules-2024/ebrw-j62c",
        "retrieved_at_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "recorded_service_date_range": ["2024-01-01", "2024-12-31"],
        "rows_reported_in_column_metadata": 84_005_173,
        "schema_fields": ["service_date", "service_code", "train_id", "line", "trip_line", "direction", "stop_order", "gtfs_stop_id", "arrival_time", "departure_time", "date_difference", "track", "division", "revenue_service", "timepoint", "trip_type", "path_id", "next_trip_type", "next_trip_time", "supplement_schedule_number", "schedule_file_number", "origin_gtfs_stop_id", "destination_gtfs_stop_id"],
        "time_coverage_semantics": "Static scheduled stops for 2024 (base and supplement schedules); schedule records do not prove actual train operation.",
        "mapping_status": "NO_VERIFIED_HISTORICAL_CROSSWALK",
    }
    alerts_actual = {
        "dataset_id": "7kct-peq7",
        "source_url": "https://data.ny.gov/Transportation/MTA-Service-Alerts-Beginning-April-2020/7kct-peq7",
        "retrieved_at_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "published_date_range": ["2020-04-28T13:08:00", "2026-08-12T01:08:00"],
        "records_published_during_dataset_period": 63_730,
        "schema_fields": ["alert_id", "event_id", "update_number", "date", "agency", "status_label", "affected", "header", "description"],
        "date_semantics": "The date field is when an alert was published on the MTA GTFS-RT feed, not a verified affected-service start/end interval.",
        "affected_semantics": "Pipe-delimited affected routes; not a reliable station-complex closure foreign key.",
    }
    verified_manifest = {key: value for key, value in manifest.items() if not key.startswith("_")}
    return {
        "investigation": {
            "name": "MTA missing station-hour interval investigation",
            "created_at_utc": datetime.now(UTC).isoformat(timespec="seconds"),
            "raw_archive_modified": False,
            "canonical_observations_modified": False,
            "quality_gate_modified": False,
            "model_training": False,
        },
        "input_verification": {
            "dataset_id": manifest["dataset_id"],
            "period_local": [manifest["period_local_start_inclusive"], manifest["period_local_end_exclusive"]],
            "timezone": manifest["local_timezone"],
            "archive_sha256": manifest["archive_sha256"],
            "api_response_sha256": manifest["api_response_sha256"],
            "canonical_aggregated_sha256": manifest["canonical_aggregated_sha256"],
            "expected_canonical_aggregated_sha256": EXPECTED_CANONICAL_SHA256,
            "timezone_map_loaded": True,
            "spring_forward_hour_marked_nonexistent": True,
            "observed_rows": len(observations),
            "station_complex_count": manifest["station_complex_count"],
        },
        "missingness_reconstruction": missingness,
        "prior_report_comparison": {
            "expected_missing_intervals": EXPECTED_MISSING,
            "expected_consecutive_gap_runs": EXPECTED_GAP_RUNS,
            "reconstructed_missing_intervals_match": missingness["missing_intervals"] == EXPECTED_MISSING,
            "reconstructed_gap_runs_match": missingness["consecutive_gap_runs"] == EXPECTED_GAP_RUNS,
        },
        "official_sources": {"schedules": schedule_actual, "service_alerts": alerts_actual},
        "representative_sample_method": "Deterministic quartile positions within weekday/weekend × overnight/daytime × short/medium/long gap-run strata; up to two per non-empty stratum.",
        "representative_sample": sample,
        "evidence_decision": {
            "sample_classification_counts": dict(Counter(row["classification"] for row in sample)),
            "confirmed_station_closures_in_sample": 0,
            "sample_intervals_with_verified_schedule_mapping": 0,
            "full_dataset_missing_intervals_with_verified_authoritative_explanation": 0,
            "full_dataset_missing_intervals_remaining_unresolved": missingness["missing_intervals"],
            "reason": "Schedules are dated and stop-level but no historically verified complex-to-stop crosswalk was found. Alerts provide publication timestamps and route scope, not a station-specific affected-service interval. No interval is reclassified as zero demand or a closure.",
        },
        "limitations": [
            "The missing-slot reconstruction follows the existing observed-span method and excludes leading/trailing unobserved periods.",
            "The MTA schedules dataset is scheduled service, not evidence that a train actually operated.",
            "The current station-complex crosswalk is not treated as a historical 2024 mapping snapshot.",
            "Alert publication time is not the affected-service time; route-level alerts do not prove station closure.",
            "The current audit cannot distinguish a source omission from unknown demand or no service for an individual missing slot.",
        ],
        "verified_manifest": verified_manifest,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=ML_ROOT / "data" / "mta_jan_aug_2024_reacquired_20261206" / "mta_2024_jan_aug_api_pages.zip")
    parser.add_argument("--manifest", type=Path, default=ML_ROOT / "data" / "mta_jan_aug_2024_reacquired_20261206" / "manifest.json")
    parser.add_argument("--output", type=Path, default=ML_ROOT / "experiments" / "mta_missing_interval_investigation_2024" / "report.json")
    parser.add_argument("--overwrite-report", action="store_true", help="Allow replacing only the requested investigation report, never the input archive.")
    args = parser.parse_args()
    if args.output.exists() and not args.overwrite_report:
        raise FileExistsError(f"Refusing to overwrite report: {args.output}")
    report = build_report(args.archive, args.manifest)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    summary = report["missingness_reconstruction"]
    print(f"Verified rows={report['input_verification']['observed_rows']:,}; missing={summary['missing_intervals']:,}; gap_runs={summary['consecutive_gap_runs']:,}; complexes={summary['complexes_affected']:,}.")
    print(f"Sample cases={len(report['representative_sample'])}; verified closure explanations=0; unresolved missing slots={summary['missing_intervals']:,}.")
    print(f"Report: {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
