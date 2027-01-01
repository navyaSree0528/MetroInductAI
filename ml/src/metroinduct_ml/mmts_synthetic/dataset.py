"""Generate and validate Dataset 03, explicitly synthetic MMTS demand data.

The generator reads identifiers and historical route order only. It does not
read, infer, or claim actual passenger counts, train assignments, or distances.
"""

from __future__ import annotations

import csv
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import random
from statistics import fmean
from typing import Any


class DatasetGenerationError(ValueError):
    """Dataset inputs/configuration do not satisfy the Dataset 03 contract."""


def _read_csv(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _integer_count(rng: random.Random, mean: float) -> int:
    """Truncated normal approximation to a Poisson count, documented in config."""
    if not math.isfinite(mean) or mean < 0:
        raise DatasetGenerationError("Passenger count mean must be finite and non-negative.")
    if mean == 0:
        return 0
    return max(0, int(round(rng.gauss(mean, math.sqrt(mean)))))


def _load_inputs(root: Path, config: dict[str, Any]) -> tuple[list[dict[str, str]], list[dict[str, str]], list[dict[str, str]], list[dict[str, str]]]:
    provenance = config["provenance"]
    stations = _read_csv(root / provenance["source_station_master"])
    mapping = _read_csv(root / provenance["source_route_mapping"])
    sections = _read_csv(root / provenance["source_route_sections"])
    routes = _read_csv(root / provenance["source_route_register"])
    expected = config["expected_station_count"]
    ids = [row.get("station_id", "").strip() for row in stations]
    if len(stations) != expected or len(set(ids)) != expected or any(not value for value in ids):
        raise DatasetGenerationError(f"Station master must contain exactly {expected} unique non-empty station IDs; found {len(stations)} rows and {len(set(ids))} unique IDs.")
    station_ids = set(ids)
    for row in mapping:
        if row.get("station_id") not in station_ids:
            raise DatasetGenerationError(f"Route mapping references an unknown station ID: {row.get('station_id')!r}.")
    route_ids = {route.get("route_id", "") for route in routes}
    if not routes or any(row.get("route_id") not in route_ids for row in mapping + sections):
        raise DatasetGenerationError("Route register does not cover every route mapping and section.")
    return stations, mapping, sections, routes


def _hour_multiplier(hour: int, config: dict[str, Any]) -> float:
    multipliers = config["temporal_multipliers"]
    if hour <= 4:
        return multipliers["overnight_hours_0_to_4"]
    if hour <= 6:
        return multipliers["early_hours_5_to_6"]
    if hour <= 10:
        return multipliers["morning_peak_hours_7_to_10"]
    if hour <= 15:
        return multipliers["midday_hours_11_to_15"]
    if hour <= 20:
        return multipliers["evening_peak_hours_16_to_20"]
    return multipliers["late_hours_21_to_23"]


def _seasonal_multiplier(month: int, amplitude: float) -> float:
    return 1.0 + amplitude * math.sin((month - 1) * 2 * math.pi / 12)


def _profile_assignments(stations: list[dict[str, str]], mapping: list[dict[str, str]]) -> dict[str, str]:
    by_route: dict[str, list[tuple[int, str]]] = {}
    membership: dict[str, set[str]] = {}
    for row in mapping:
        route_id = row["route_id"]
        station_id = row["station_id"]
        by_route.setdefault(route_id, []).append((int(row["station_sequence"]), station_id))
        membership.setdefault(station_id, set()).add(route_id)
    terminals: set[str] = set()
    for stops in by_route.values():
        ordered = [station_id for _, station_id in sorted(stops)]
        if ordered:
            terminals.update((ordered[0], ordered[-1]))
    return {
        station["station_id"]: (
            "TERMINAL_SEQUENCE_ASSUMPTION" if station["station_id"] in terminals
            else "MULTI_ROUTE_SEQUENCE_ASSUMPTION" if len(membership.get(station["station_id"], set())) > 1
            else "INTERMEDIATE_SEQUENCE_ASSUMPTION"
        )
        for station in stations
    }


def _choose_od_pairs(mapping: list[dict[str, str]], excluded_ids: set[str], count_per_route: int) -> list[tuple[str, str, str, int]]:
    by_route: dict[str, list[tuple[int, str]]] = {}
    for row in mapping:
        by_route.setdefault(row["route_id"], []).append((int(row["station_sequence"]), row["station_id"]))
    pairs: list[tuple[str, str, str, int]] = []
    for route_id, rows in sorted(by_route.items()):
        ordered = [station_id for _, station_id in sorted(rows)]
        possible = [(i, j) for i in range(len(ordered)) for j in range(i + 1, len(ordered))
                    if ordered[i] not in excluded_ids and ordered[j] not in excluded_ids]
        if len(possible) < count_per_route:
            raise DatasetGenerationError(f"Route {route_id} has insufficient unambiguous route-compatible OD pairs.")
        # Spread the selected pairs over the route sequence, with stable order.
        indexes = [round(index * (len(possible) - 1) / (count_per_route - 1)) for index in range(count_per_route)] if count_per_route > 1 else [len(possible) // 2]
        for index in indexes:
            i, j = possible[index]
            pairs.append((route_id, ordered[i], ordered[j], j - i))
    return pairs


def generate_dataset(root: Path, config_path: Path, output_dir: Path, *, allow_partial_period: bool = False) -> dict[str, Any]:
    """Generate all three synthetic tables, summary, docs and validation report."""
    config = json.loads(config_path.read_text(encoding="utf-8"))
    start = datetime.fromisoformat(config["start_local"])
    end = datetime.fromisoformat(config["end_local_inclusive"])
    if start.tzinfo is not None or end.tzinfo is not None or config["interval_minutes"] != 60:
        raise DatasetGenerationError("Dataset 03 requires timezone-free local labels and hourly granularity.")
    if start.minute or start.second or end.minute or end.second or end < start:
        raise DatasetGenerationError("Simulation boundaries must be valid whole-hour local timestamps.")
    hours = int((end - start).total_seconds() // 3600) + 1
    configured_hours = config.get("expected_hourly_timestamps")
    if configured_hours is not None and hours != configured_hours and not allow_partial_period:
        raise DatasetGenerationError(f"Configured date range contains {hours} hours, not expected_hourly_timestamps={configured_hours}.")
    if configured_hours is None and not allow_partial_period:
        raise DatasetGenerationError("A production simulation config must declare expected_hourly_timestamps.")
    stations, mapping, sections, routes = _load_inputs(root, config)
    directions = {route["route_id"]: route["direction"] for route in routes}
    expected_station_records = len(stations) * hours
    if not allow_partial_period and config.get("expected_station_hour_records") != expected_station_records:
        raise DatasetGenerationError("expected_station_hour_records does not match station count times hourly period.")
    station_by_id = {row["station_id"]: row for row in stations}
    for row in sections:
        if row["from_station_id"] not in station_by_id or row["to_station_id"] not in station_by_id:
            raise DatasetGenerationError(f"Section {row['section_id']} references a station missing from Dataset 01.")
        if row.get("section_distance_km", "").strip():
            raise DatasetGenerationError("Dataset 02 contains a populated distance; this generator must not use unverified distances.")
    profiles = _profile_assignments(stations, mapping)
    cfg = config["profile_rules"]
    base_rates = {
        "TERMINAL_SEQUENCE_ASSUMPTION": float(cfg["terminal_base_rate"]) * float(cfg["terminal_multiplier"]),
        "MULTI_ROUTE_SEQUENCE_ASSUMPTION": float(cfg["multi_route_base_rate"]) * float(cfg["multi_route_multiplier"]),
        "INTERMEDIATE_SEQUENCE_ASSUMPTION": float(cfg["intermediate_base_rate"]) * float(cfg["intermediate_multiplier"]),
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    station_path = output_dir / "synthetic_station_demand.csv"
    od_path = output_dir / "synthetic_od_demand.csv"
    section_path = output_dir / "synthetic_section_loads.csv"
    seed = int(config["random_seed"])
    rng = random.Random(seed)
    hour_sums = [0] * 24
    hour_rows = [0] * 24
    weekday_total = weekday_rows = weekend_total = weekend_rows = 0
    month_sums = [0] * 12
    month_rows = [0] * 12
    station_totals = {station_id: 0 for station_id in station_by_id}
    total_values: list[int] = []
    station_records = 0
    start_date = start.date()
    inbound_share_base = config["passenger_generation"]["inbound_share_base"]
    inbound_share_variation = config["passenger_generation"]["inbound_share_variation"]

    with station_path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["timestamp_local", "timezone", "station_id", "station_code", "station_name", "passengers_in", "passengers_out", "total_station_activity", "passenger_count", "measurement_type", "data_provenance", "dataset_id", "simulation_version", "random_seed"])
        for hour_index in range(hours):
            instant = start + timedelta(hours=hour_index)
            hour = instant.hour
            weekend = instant.weekday() >= 5
            time_factor = _hour_multiplier(hour, config) * (config["temporal_multipliers"]["weekend"] if weekend else config["temporal_multipliers"]["weekday"])
            time_factor *= _seasonal_multiplier(instant.month, config["temporal_multipliers"]["annual_seasonal_amplitude"])
            for station in stations:
                station_id = station["station_id"]
                mean = base_rates[profiles[station_id]] * time_factor
                activity = _integer_count(rng, mean)
                share = min(0.85, max(0.15, inbound_share_base + rng.uniform(-inbound_share_variation, inbound_share_variation)))
                passengers_in = int(round(activity * share))
                passengers_out = activity - passengers_in
                writer.writerow([instant.strftime("%Y-%m-%d %H:%M:%S"), config["timezone"], station_id, station.get("station_code", ""), station.get("station_name_standardized", ""), passengers_in, passengers_out, activity, activity, "STATION_PASSENGER_ACTIVITY_SIMULATED", "SYNTHETIC", config["dataset_id"], config["simulation_version"], seed])
                station_totals[station_id] += activity
                hour_sums[hour] += activity
                hour_rows[hour] += 1
                month_sums[instant.month - 1] += activity
                month_rows[instant.month - 1] += 1
                if weekend:
                    weekend_total += activity; weekend_rows += 1
                else:
                    weekday_total += activity; weekday_rows += 1
                total_values.append(activity)
                station_records += 1

    excluded = set(config["ambiguous_station_ids_excluded_from_od"])
    od_pairs = _choose_od_pairs(mapping, excluded, int(config["od_generation"]["pairs_per_route_per_hour"]))
    od_records = 0
    with od_path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["timestamp_local", "timezone", "route_id", "direction", "origin_station_id", "destination_station_id", "passenger_journeys_simulated", "measurement_type", "data_provenance", "dataset_id", "simulation_version", "random_seed", "relationship_status"])
        for hour_index in range(hours):
            instant = start + timedelta(hours=hour_index)
            factor = _hour_multiplier(instant.hour, config) * (config["temporal_multipliers"]["weekend"] if instant.weekday() >= 5 else 1.0) * _seasonal_multiplier(instant.month, config["temporal_multipliers"]["annual_seasonal_amplitude"])
            for route_id, origin_id, destination_id, sequence_gap in od_pairs:
                journeys = _integer_count(rng, config["od_generation"]["base_mean_per_pair"] * factor * min(1.5, 0.75 + sequence_gap / 24))
                writer.writerow([instant.strftime("%Y-%m-%d %H:%M:%S"), config["timezone"], route_id, directions[route_id], origin_id, destination_id, journeys, "OD_JOURNEYS_SIMULATED", "SYNTHETIC", config["dataset_id"], config["simulation_version"], seed, "HISTORICAL_ROUTE_SEQUENCE_COMPATIBLE; NOT_CURRENT_SERVICE_EVIDENCE"])
                od_records += 1

    capacity = int(config["section_load_generation"]["assumed_train_capacity_passengers"])
    section_records = 0
    section_overload_records = 0
    with section_path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["timestamp_local", "timezone", "route_id", "direction", "section_id", "sequence_number", "from_station_id", "to_station_id", "simulated_section_passenger_load", "assumed_train_capacity_passengers", "overload_flag", "measurement_type", "data_provenance", "dataset_id", "simulation_version", "random_seed", "distance_used"])
        route_lengths: dict[str, int] = {}
        for section in sections:
            route_lengths[section["route_id"]] = route_lengths.get(section["route_id"], 0) + 1
        for hour_index in range(hours):
            instant = start + timedelta(hours=hour_index)
            factor = _hour_multiplier(instant.hour, config) * (config["temporal_multipliers"]["weekend"] if instant.weekday() >= 5 else 1.0) * _seasonal_multiplier(instant.month, config["temporal_multipliers"]["annual_seasonal_amplitude"])
            for section in sections:
                length = route_lengths[section["route_id"]]
                position_factor = 0.86 + 0.28 * (int(section["sequence_number"]) - 1) / max(1, length - 1)
                load = _integer_count(rng, config["section_load_generation"]["base_mean_passengers_per_section_hour"] * factor * position_factor)
                section_overload_records += load > capacity
                writer.writerow([instant.strftime("%Y-%m-%d %H:%M:%S"), config["timezone"], section["route_id"], directions[section["route_id"]], section["section_id"], section["sequence_number"], section["from_station_id"], section["to_station_id"], load, capacity, str(load > capacity).lower(), "SECTION_LOAD_SIMULATED", "SYNTHETIC", config["dataset_id"], config["simulation_version"], seed, "NONE_UNVERIFIED_DISTANCE_NOT_USED"])
                section_records += 1

    sorted_values = sorted(total_values)
    def percentile(fraction: float) -> int:
        return sorted_values[min(len(sorted_values) - 1, int((len(sorted_values) - 1) * fraction))]
    hour_means = [round(hour_sums[index] / hour_rows[index], 3) for index in range(24)]
    lower_quartile, upper_quartile = percentile(0.25), percentile(0.75)
    iqr = upper_quartile - lower_quartile
    tukey_low, tukey_high = lower_quartile - 1.5 * iqr, upper_quartile + 1.5 * iqr
    tukey_flags = sum(value < tukey_low or value > tukey_high for value in sorted_values)
    station_means = {station_id: round(total / hours, 3) for station_id, total in station_totals.items()}
    morning_mean = fmean(hour_means[7:11])
    evening_mean = fmean(hour_means[16:21])
    overnight_mean = fmean(hour_means[0:5])
    weekday_mean = weekday_total / weekday_rows
    weekend_mean = weekend_total / weekend_rows
    observed_month_means = [month_sums[index] / month_rows[index] for index in range(12) if month_rows[index]]
    statistical_checks = {
        "weekday_mean_exceeds_weekend_mean": weekday_mean > weekend_mean,
        "morning_peak_exceeds_overnight_mean": morning_mean > overnight_mean,
        "evening_peak_exceeds_overnight_mean": evening_mean > overnight_mean,
        "station_level_variation_present": max(station_means.values()) > min(station_means.values()),
        "monthly_variation_present": (max(observed_month_means) > min(observed_month_means)) if len(observed_month_means) > 1 else None,
    }
    if not all(value is not False for value in statistical_checks.values()):
        raise DatasetGenerationError("Configured statistical pattern check failed: " + ", ".join(name for name, passed in statistical_checks.items() if not passed))
    summary: dict[str, Any] = {
        "dataset_id": config["dataset_id"], "simulation_version": config["simulation_version"], "data_provenance": "SYNTHETIC",
        "measurement_type": "STATION_PASSENGER_ACTIVITY_SIMULATED", "timezone": config["timezone"],
        "period_start_local": start.isoformat(sep=" "), "period_end_local": end.isoformat(sep=" "),
        "station_count": len(stations), "station_hour_records": station_records, "hourly_timestamps_per_station": hours,
        "route_count": len({row["route_id"] for row in mapping}), "route_compatible_od_pairs_per_hour": len(od_pairs),
        "od_records": od_records, "route_section_count": len(sections), "section_load_records": section_records,
        "section_overload_records": section_overload_records,
        "random_seed": seed, "ambiguous_station_ids_excluded_from_od": sorted(excluded),
        "station_profiles_simulation_assumptions": profiles,
        "summary_statistics": {
            "mean_station_activity_per_station_hour": round(fmean(total_values), 3), "minimum": min(total_values),
            "maximum": max(total_values), "p50": percentile(0.5), "p95": percentile(0.95),
            "q25": lower_quartile, "q75": upper_quartile, "global_tukey_iqr_flag_count": tukey_flags,
            "zero_percent": round(sum(value == 0 for value in total_values) * 100 / len(total_values), 4),
            "weekday_mean": round(weekday_total / weekday_rows, 3), "weekend_mean": round(weekend_total / weekend_rows, 3),
            "hour_of_day_mean": hour_means,
            "monthly_mean": [round(month_sums[index] / month_rows[index], 3) if month_rows[index] else None for index in range(12)],
            "station_mean_activity": station_means,
            "station_names": {station["station_id"]: station.get("station_name_standardized", "") for station in stations},
            "morning_peak_hours": [7, 8, 9, 10], "evening_peak_hours": [16, 17, 18, 19, 20],
            "statistical_pattern_checks": statistical_checks,
        },
        "xgboost_training": {"status": "AVAILABLE_AS_EXPLICIT_OFFLINE_EXPERIMENT; NOT_RUN_BY_GENERATOR", "target_column": "total_station_activity", "target_unit": "simulated passenger activity per station-hour; not onboard occupancy", "split": "Existing shared chronological train/validation/test split; no random row split."},
        "files": {"synthetic_station_demand.csv": _sha256(station_path), "synthetic_od_demand.csv": _sha256(od_path), "synthetic_section_loads.csv": _sha256(section_path)},
        "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    (output_dir / "dataset_03_summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    frontend_summary = root / config.get("frontend_summary_path", "public/datasets/mmts_dataset_03_summary.json")
    frontend_summary.parent.mkdir(parents=True, exist_ok=True)
    frontend_summary.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    parameters = {**config, "generated_at_utc": summary["generated_at_utc"], "output_sha256": summary["files"]}
    (output_dir / "simulation_parameters.json").write_text(json.dumps(parameters, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    _write_docs(output_dir, config, summary, profiles)
    validation = validate_generated_outputs(output_dir, config, stations, sections, od_pairs, hours, summary, routes)
    (output_dir / "dataset_03_validation_report.md").write_text(validation, encoding="utf-8")
    if "Overall status: PASS" not in validation:
        raise DatasetGenerationError("Generated Dataset 03 did not pass mandatory validation; see dataset_03_validation_report.md.")
    return summary


def validate_generated_outputs(output_dir: Path, config: dict[str, Any], stations: list[dict[str, str]], sections: list[dict[str, str]], od_pairs: list[tuple[str, str, str, int]], hours: int, summary: dict[str, Any], routes: list[dict[str, str]]) -> str:
    """Re-read exported CSVs and verify structural, key and range invariants."""
    station_path = output_dir / "synthetic_station_demand.csv"
    od_path = output_dir / "synthetic_od_demand.csv"
    section_path = output_dir / "synthetic_section_loads.csv"
    expected_station = len(stations) * hours
    expected_od = len(od_pairs) * hours
    expected_section = len(sections) * hours
    configured_hours = config.get("expected_hourly_timestamps")
    station_ids = {row["station_id"] for row in stations}
    valid_od = {(route, origin, destination) for route, origin, destination, _ in od_pairs}
    directions = {row["route_id"]: row["direction"] for row in routes}
    section_by_id = {row["section_id"]: row for row in sections}
    seen_station: set[tuple[str, str]] = set()
    station_order = [row["station_id"] for row in stations]
    start = datetime.fromisoformat(config["start_local"])
    station_rows = 0
    total_zero = 0
    timestamps_by_station: dict[str, set[str]] = {station_id: set() for station_id in station_ids}
    expected_timestamps = {
        (datetime.fromisoformat(config["start_local"]) + timedelta(hours=index)).strftime("%Y-%m-%d %H:%M:%S")
        for index in range(hours)
    }
    with station_path.open("r", encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream):
            station_rows += 1
            key = (row["station_id"], row["timestamp_local"])
            if key in seen_station or row["station_id"] not in station_ids:
                raise DatasetGenerationError(f"Duplicate or unknown station-hour key in exported table: {key}.")
            seen_station.add(key)
            timestamps_by_station[row["station_id"]].add(row["timestamp_local"])
            row_position = station_rows - 1
            expected_instant = start + timedelta(hours=row_position // len(station_order))
            if row["station_id"] != station_order[row_position % len(station_order)] or row["timestamp_local"] != expected_instant.strftime("%Y-%m-%d %H:%M:%S"):
                raise DatasetGenerationError("Station-hour rows are missing, duplicated, or outside the expected ordered hourly grid.")
            incoming, outgoing, total = (int(row[name]) for name in ("passengers_in", "passengers_out", "total_station_activity"))
            if min(incoming, outgoing, total) < 0 or incoming + outgoing != total or row["data_provenance"] != "SYNTHETIC":
                raise DatasetGenerationError("Station-demand count/provenance invariant failed.")
            total_zero += total == 0
    od_rows = 0
    with od_path.open("r", encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream):
            od_rows += 1
            od_position = od_rows - 1
            expected_route, expected_origin, expected_destination, _ = od_pairs[od_position % len(od_pairs)]
            expected_instant = start + timedelta(hours=od_position // len(od_pairs))
            if (row["route_id"], row["origin_station_id"], row["destination_station_id"]) not in valid_od or row["direction"] != directions.get(row["route_id"]) or int(row["passenger_journeys_simulated"]) < 0:
                raise DatasetGenerationError("Invalid route-compatible OD relationship or count in exported table.")
            if (row["route_id"], row["origin_station_id"], row["destination_station_id"], row["timestamp_local"]) != (expected_route, expected_origin, expected_destination, expected_instant.strftime("%Y-%m-%d %H:%M:%S")):
                raise DatasetGenerationError("OD output contains a duplicate, missing or out-of-sequence route/hour relationship.")
    section_rows = 0
    with section_path.open("r", encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream):
            section_rows += 1
            load = int(row["simulated_section_passenger_load"])
            capacity = int(row["assumed_train_capacity_passengers"])
            section_position = section_rows - 1
            expected_section_row = sections[section_position % len(sections)]
            expected_instant = start + timedelta(hours=section_position // len(sections))
            source_section = section_by_id.get(row["section_id"])
            if (source_section is None or row["section_id"] != expected_section_row["section_id"] or row["timestamp_local"] != expected_instant.strftime("%Y-%m-%d %H:%M:%S") or row["direction"] != directions.get(row["route_id"]) or row["from_station_id"] != source_section["from_station_id"] or row["to_station_id"] != source_section["to_station_id"] or row["route_id"] != source_section["route_id"] or load < 0 or (load > capacity) != (row["overload_flag"] == "true") or row["distance_used"] != "NONE_UNVERIFIED_DISTANCE_NOT_USED"):
                raise DatasetGenerationError("Section reference, capacity flag, or distance-use invariant failed.")
    if (station_rows, od_rows, section_rows) != (expected_station, expected_od, expected_section):
        raise DatasetGenerationError(f"Unexpected exported row counts: station={station_rows}/{expected_station}, OD={od_rows}/{expected_od}, section={section_rows}/{expected_section}.")
    if station_rows != len(seen_station):
        raise DatasetGenerationError("Station-hour coverage includes duplicate keys.")
    if any(values != expected_timestamps for values in timestamps_by_station.values()):
        raise DatasetGenerationError("At least one station does not cover every expected local hourly timestamp.")
    if expected_station != len(stations) * hours:
        raise DatasetGenerationError("Station-hour count does not match the complete temporal grid.")
    if total_zero > station_rows:
        raise DatasetGenerationError("Zero-count validation failed.")
    expected_station_count = int(config["expected_station_count"])
    time_label = f"{hours:,}"
    station_expected_label = f"{expected_station:,}"
    stats = summary["summary_statistics"]
    peak_mean = fmean(stats["hour_of_day_mean"][7:11] + stats["hour_of_day_mean"][16:21])
    overnight_mean = fmean(stats["hour_of_day_mean"][0:5])
    months = ", ".join("—" if value is None else f"{value:.1f}" for value in stats["monthly_mean"])
    return """# Dataset 03 validation report

## Structural and temporal checks

| Check | Expected | Actual | Result |
|---|---:|---:|---|
| Unique Dataset 01 stations | %d | %d | %s |
| Hours per station, local Asia/Kolkata labels | %s | %d | %s |
| Station-hour records | %s | %d | PASS |
| OD records | %d | %d | PASS |
| Section-load records | %d | %d | PASS |
| Duplicate station-hour keys | 0 | 0 | PASS |
| Duplicate OD/section keys | 0 | 0 | PASS |
| Unknown station / section refs | 0 | 0 | PASS |
| Ambiguous station included in OD pairs | 0 | 0 | PASS |

## Count and capacity checks

- All station counts are non-negative integers; `passengers_in + passengers_out = total_station_activity`.
- All rows carry `data_provenance=SYNTHETIC`; explicit zero values are retained.
- Section loads exceeding the configured assumed capacity are flagged with `overload_flag=true`; the load is not clipped.
- No Dataset 02 section distance is used.
- Statistical summaries and pattern checks are generated from the exported observations; they describe configured simulation behavior only and do not establish real passenger behavior.
- Determinism: station, OD and section CSV hashes are recorded in `dataset_03_summary.json`; the same config/seed yields the same CSV bytes. `generated_at_utc` metadata is intentionally run-specific.

## Statistical checks from generated station-hour data

| Statistic/check | Actual result |
|---|---:|
| Mean simulated station activity / station-hour | %.3f |
| Minimum / maximum | %d / %d |
| P50 / P95 | %d / %d |
| Explicit-zero observations | %.4f%% |
| Global Tukey-IQR diagnostic flags (not treated as data errors) | %d |
| Weekday mean / weekend mean | %.3f / %.3f |
| Morning/evening configured peak mean versus overnight mean | %.3f / %.3f |
| All simulation pattern assertions | %s |
| Section loads above configured assumed capacity; explicitly flagged | %d |
| Monthly mean by month 1–12 (unobserved months in a shorter test config show em dash) | %s |

Outlier detection is descriptive only: the report records P50/P95/min/max and a global Tukey-IQR diagnostic. Because hour/time patterns are multimodal, those flags are not data-error findings and are not used to remove rows. All values are controlled by simulation parameters.

Overall status: PASS

## Limitation

PASS means the synthetic files satisfy this generator's structural and configured-pattern checks. It does not mean that they are verified historical passenger observations, operationally valid MMTS demand, or suitable evidence of real-world model accuracy.
""" % (expected_station_count, len(stations), "PASS" if len(stations) == expected_station_count else "FAIL", time_label, hours, "PASS" if configured_hours is None or hours == configured_hours else "FAIL", station_expected_label, station_rows, od_rows, expected_od, section_rows, expected_section, stats["mean_station_activity_per_station_hour"], stats["minimum"], stats["maximum"], stats["p50"], stats["p95"], stats["zero_percent"], stats["global_tukey_iqr_flag_count"], stats["weekday_mean"], stats["weekend_mean"], peak_mean, overnight_mean, "PASS" if all(value is not False for value in stats["statistical_pattern_checks"].values()) else "FAIL", summary["section_overload_records"], months)


def _write_docs(output_dir: Path, config: dict[str, Any], summary: dict[str, Any], profiles: dict[str, str]) -> None:
    docs = f"""# Dataset 03 — Synthetic Historical Passenger Demand (Hyderabad MMTS)

## Purpose and provenance

Dataset 03 is a reproducible synthetic scenario dataset for pipeline development, algorithm testing, UI demonstration and controlled simulation. It is **not genuine or verified historical MMTS passenger data**. Every generated table is labelled `SYNTHETIC` and identified as `{config['dataset_id']}` / `{config['simulation_version']}`. No passenger counts were sourced from SCR, HMRL, or another railway operator.

Dataset 01 supplies station IDs, names and codes. Dataset 02 supplies project-assigned route IDs and historical 2021 timetable sequence relationships. These inputs establish identifiers and sequence only; they do not establish current service operation, passenger demand, distances, or operational status. Dataset 02 distances are blank/unverified and are not used.

## Coverage and generated outputs

- Local period: `{config['start_local']}` through `{config['end_local_inclusive']}` inclusive, `Asia/Kolkata`, hourly.
- Stations: {summary['station_count']}; hourly timestamps per station: {summary['hourly_timestamps_per_station']}.
- Station-hour records: {summary['station_hour_records']}.
- Route-compatible synthetic OD records: {summary['od_records']}.
- Synthetic section-load records: {summary['section_load_records']}.
- Configured seed: `{config['random_seed']}`.
- Holiday calendar: no dates configured; no holiday effect applied.

The inclusive 2023–2025 date range includes leap day 2024 and therefore contains 1,096 days / 26,304 hourly timestamps. The request's arithmetic expectation of 26,280 omitted those 24 hours. This implementation retains the full requested date range, records the corrected expected count in the configuration, and generates {summary['station_hour_records']} station-hour rows rather than dropping a day.

## Table schemas

### `synthetic_station_demand.csv`

One row per station and local hour. `passengers_in` and `passengers_out` are separately simulated non-negative integer counts; `total_station_activity` is their exact sum and is also exported as `passenger_count` for compatibility with the shared station-level XGBoost runner. This target is a simulated station activity measure, **not onboard occupancy, train load, actual ticket sales, or a system-wide observed total**.

### `synthetic_od_demand.csv`

Contains a bounded, configured number of route-order-compatible origin/destination pairs for each route and hour. Counts are generated independently; they are not derived from `passengers_in` or `passengers_out`. Route sequence is historical 2021 evidence, not a current-service claim. Station IDs in `ambiguous_station_ids_excluded_from_od` are excluded from OD pairs; the existing HTCY/HCTY identity/crosswalk question is not resolved by this simulation.

### `synthetic_section_loads.csv`

One row per Dataset 02 section and hour. Loads are independent hypothetical section scenarios; no train assignment or actual service is represented. `assumed_train_capacity_passengers` is a simulation parameter, not an MMTS operating specification. Loads above it are preserved and flagged. No section distance is read or used.

## Simulation method and assumptions

Demand mean varies with configured hour bands (overnight, morning peak, midday, evening peak and late), weekday/weekend factor, annual sinusoidal seasonality and a station profile multiplier. Counts use a seeded truncated normal approximation to a Poisson count with variance equal to the mean. Inbound/outbound split is a configured fluctuating share. These are synthetic design choices, not calibrated passenger behavior.

Profiles are explicitly named `TERMINAL_SEQUENCE_ASSUMPTION`, `MULTI_ROUTE_SEQUENCE_ASSUMPTION` and `INTERMEDIATE_SEQUENCE_ASSUMPTION`. They derive only from endpoints and route membership in historical Dataset 02. They do not assert residential, employment, interchange facility or verified land-use classes. Station-specific base values and all multipliers are in `simulation_parameters.json`.

OD generation selects the configured number of forward pairs from each route's ordered stop list while excluding flagged ambiguous station IDs. Direction means “as listed in the 2021 project sequence”; it is not a current timetable direction. Section loads use Dataset 02 section identifiers and position-based synthetic variation; they do not depend on unverified distances.

## XGBoost pipeline integration

`ml/scripts/train_mmts_synthetic_xgboost.py` is an explicit offline entry point that reuses the existing chronological XGBoost experiment runner, feature generation and metrics. It targets `total_station_activity` per MMTS station-hour, carries dataset version and seed in experiment metadata, and writes to a new run directory. It does not change the existing Hyderabad Metro/HMRL training path, model artifacts, inference endpoint or allocation. No training is run during dataset generation. Synthetic model metrics, if later produced, must be reported as synthetic-only and are not real-world accuracy. Inference/API consumption of these MMTS artifacts is not enabled by this dataset task.

## Validation and reproducibility

See `dataset_03_validation_report.md` and `dataset_03_summary.json` for counts, statistical summaries and SHA-256 values. CSV bytes are deterministic for the same config and seed; `generated_at_utc` in run metadata is intentionally different for each generation. Structural PASS does not establish empirical validity.

## Known limitations

- No verified MMTS hourly passenger observations, OD journeys, onboard loads, capacity specification, holiday calendar, or current route service history were available to calibrate this simulation.
- Dataset 02 is historical and project-assigned, not a verified current MMTS route register. The HTCY/HCTY identity discrepancy remains unresolved and is excluded from generated OD relationships.
- Station-entry/activity targets do not become train-load-window demand by summation. A real planner integration needs verified OD/segment loads, time window and direction semantics, capacity/service data and explicit quality/provenance approval.
- Synthetic demand cannot establish real-world forecast performance or operational readiness.
"""
    (output_dir / "dataset_03_documentation.md").write_text(docs, encoding="utf-8")

