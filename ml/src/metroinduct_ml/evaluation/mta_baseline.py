"""Reproducible previous-week local-time baseline for the MTA audit archive.

This module is deliberately separate from the BMRCL training/inference artifacts.
It evaluates station-complex entry counts and never produces train-load demand.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json
import math
from pathlib import Path
import zipfile

from metroinduct_ml.evaluation.metrics import compute_metrics

MTA_DATASET_ID = "wujg-7c2s"
MTA_SOURCE_URL = "https://data.ny.gov/Transportation/MTA-Subway-Hourly-Ridership-2020-2024/wujg-7c2s"
MTA_TIMEZONE = "America/New_York"
UTC = timezone.utc
SPLITS = (
    ("train", date(2024, 1, 1), date(2024, 4, 30)),
    ("validation", date(2024, 5, 1), date(2024, 6, 30)),
    ("test", date(2024, 7, 1), date(2024, 8, 31)),
)


@dataclass(frozen=True)
class MtaObservation:
    station_id: str
    source_timestamp: str
    local_timestamp: datetime
    timestamp_utc: datetime
    passenger_count: float


class LocalTimeError(ValueError):
    """A naive source wall time is nonexistent or ambiguous in the source zone."""


@dataclass(frozen=True)
class MtaTimezoneMap:
    offsets_minutes: dict[datetime, int]
    ambiguous_local_times: frozenset[datetime]
    nonexistent_local_times: frozenset[datetime]

    def resolve(self, local: datetime) -> datetime:
        if local in self.nonexistent_local_times:
            raise LocalTimeError("NONEXISTENT_LOCAL_TIME")
        if local in self.ambiguous_local_times:
            raise LocalTimeError("AMBIGUOUS_LOCAL_TIME")
        offset = self.offsets_minutes.get(local)
        if offset is None:
            raise LocalTimeError("NO_TIMEZONE_MAPPING")
        return (local - timedelta(minutes=offset)).replace(tzinfo=UTC)


def load_mta_timezone_map(path: Path) -> MtaTimezoneMap:
    offsets: dict[datetime, int] = {}
    ambiguous: set[datetime] = set()
    nonexistent: set[datetime] = set()
    with path.open(encoding="utf-8", newline="") as handle:
        import csv

        for row in csv.DictReader(handle):
            local = datetime.fromisoformat(row["local_timestamp"])
            if row["is_ambiguous"].lower() == "true":
                ambiguous.add(local)
            elif row["is_invalid"].lower() == "true":
                nonexistent.add(local)
            else:
                offsets[local] = int(row["offset_minutes"])
    return MtaTimezoneMap(offsets, frozenset(ambiguous), frozenset(nonexistent))


def local_wall_to_instant(
    local: datetime,
    timezone_map: MtaTimezoneMap,
) -> datetime:
    """Resolve a naive local wall time from the archived per-hour timezone map.

    The source archive ends before the autumn fold. Any ambiguous label is rejected;
    an explicit offset in a future input is retained as a distinct UTC instant.
    """
    if local.tzinfo is not None:
        raise ValueError("local must be a timezone-free wall-clock value.")
    if local in timezone_map.ambiguous_local_times:
        raise LocalTimeError("AMBIGUOUS_LOCAL_TIME")
    return timezone_map.resolve(local)


def parse_mta_observation(
    row: dict[str, object], timezone_map: MtaTimezoneMap | None = None
) -> MtaObservation:
    source_timestamp = str(row.get("transit_timestamp", ""))
    station_id = str(row.get("station_complex_id", "")).strip()
    if not station_id:
        raise ValueError("Missing station_complex_id.")
    try:
        parsed = datetime.fromisoformat(source_timestamp.replace("Z", "+00:00"))
        count = float(row["passenger_count"])
    except (ValueError, TypeError, KeyError) as error:
        raise ValueError("Invalid MTA timestamp or passenger count.") from error
    if not math.isfinite(count) or count < 0:
        raise ValueError("Ridership must be a finite nonnegative count.")
    if parsed.minute or parsed.second or parsed.microsecond:
        raise ValueError("MTA source timestamp must be on an hourly boundary.")
    if parsed.utcoffset() is None:
        if timezone_map is None:
            raise ValueError("A verified per-hour timezone map is required for timezone-free MTA timestamps.")
        instant = local_wall_to_instant(parsed, timezone_map)
        local = parsed
    else:
        instant = parsed.astimezone(UTC)
        local = parsed.replace(tzinfo=None)
        if timezone_map is not None and local in timezone_map.offsets_minutes:
            expected = timezone_map.offsets_minutes[local]
            if int(parsed.utcoffset().total_seconds() // 60) != expected:
                raise ValueError("Timestamp offset does not match the archived timezone mapping.")
    return MtaObservation(station_id, source_timestamp, local, instant, count)


def load_verified_mta_archive(archive_path: Path, manifest_path: Path) -> tuple[list[MtaObservation], dict[str, object]]:
    """Load the archived API pages only after checking identity and all manifest hashes."""
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    required = {
        "dataset_id": MTA_DATASET_ID,
        "source_url": MTA_SOURCE_URL,
        "period_local_start_inclusive": "2024-01-01T00:00:00",
        "period_local_end_exclusive": "2024-09-01T00:00:00",
        "local_timezone": MTA_TIMEZONE,
        "aggregation": "transit_mode=subway; group by transit_timestamp and station_complex_id; sum(ridership) across fare classes; transfers excluded as subset.",
    }
    for key, expected in required.items():
        if manifest.get(key) != expected:
            raise ValueError(f"MTA manifest {key} does not match the approved experiment definition.")
    archive_digest = sha256(archive_path.read_bytes()).hexdigest()
    if archive_digest != manifest.get("archive_sha256"):
        raise ValueError("MTA archive SHA-256 does not match its manifest.")

    timezone_path = Path(str(manifest.get("timezone_map", "")))
    if not timezone_path.is_file():
        timezone_path = manifest_path.parent / "timezone-map.csv"
    if not timezone_path.is_file():
        raise ValueError("The preserved America/New_York timezone map is unavailable.")
    timezone_map = load_mta_timezone_map(timezone_path)
    manifest["verified_timezone_map_sha256"] = sha256(timezone_path.read_bytes()).hexdigest()
    manifest["_verified_manifest_path"] = str(manifest_path.resolve())
    manifest["_verified_archive_path"] = str(archive_path.resolve())
    raw_digest = sha256()
    canonical_digest = sha256()
    observations: list[MtaObservation] = []
    seen: set[tuple[str, datetime]] = set()
    with zipfile.ZipFile(archive_path) as archive:
        for name in archive.namelist():
            body = archive.read(name)
            raw_digest.update(body)
            raw_digest.update(b"\n")
            page = json.loads(body)
            if not isinstance(page, list):
                raise ValueError(f"Archive page {name} is not a JSON row array.")
            for row in page:
                if not isinstance(row, dict):
                    raise ValueError(f"Archive page {name} contains a malformed row.")
                source_ts = str(row.get("transit_timestamp", ""))
                parsed = datetime.fromisoformat(source_ts.replace("Z", "+00:00"))
                if parsed.utcoffset() is not None:
                    raise ValueError("Canonical archive rows are expected to preserve timezone-free local timestamps.")
                if parsed.strftime("%Y-%m-%d") < "2024-01-01" or parsed.strftime("%Y-%m-%d") >= "2024-09-01":
                    raise ValueError("An archived source timestamp is outside the manifested local date range.")
                station_id = str(row.get("station_complex_id", ""))
                count_text = str(row.get("passenger_count", ""))
                canonical_timestamp = parsed.strftime("%Y-%m-%dT%H:00:00")
                canonical_digest.update(f"{canonical_timestamp},{station_id},{count_text}\n".encode())
                observation = parse_mta_observation(row, timezone_map)
                key = (observation.station_id, observation.timestamp_utc)
                if key in seen:
                    raise ValueError("Duplicate station-complex instant found in the MTA archive.")
                seen.add(key)
                observations.append(observation)
    if raw_digest.hexdigest() != manifest.get("api_response_sha256"):
        raise ValueError("Archived API response hash does not match its manifest.")
    if canonical_digest.hexdigest() != manifest.get("canonical_aggregated_sha256"):
        raise ValueError("Canonical MTA row hash does not match its manifest.")
    quality = manifest.get("quality_report", {})
    if len(observations) != quality.get("rows_read"):
        raise ValueError("MTA row count does not match the manifest quality summary.")
    manifest["_timezone_map"] = timezone_map  # In-memory only; excluded from the serialized report.
    return sorted(observations, key=lambda item: (item.timestamp_utc, item.station_id)), manifest


def _reference_instant(
    target: MtaObservation, timezone_map: MtaTimezoneMap
) -> tuple[datetime | None, str | None]:
    previous_local = target.local_timestamp - timedelta(days=7)
    if previous_local.date() < date(2024, 1, 1):
        return None, "OUTSIDE_ARCHIVE_PERIOD"
    try:
        return local_wall_to_instant(previous_local, timezone_map), None
    except LocalTimeError as error:
        return None, str(error)


def _metric_rows(rows: list[tuple[float, float]]) -> dict[str, object]:
    metrics = asdict(compute_metrics(rows))
    for key, value in tuple(metrics.items()):
        if isinstance(value, float):
            metrics[key] = round(value, 8)
    return metrics


def _evaluate_group(targets: list[tuple[MtaObservation, float]], *, group_key: str) -> dict[str, object]:
    return {
        group_key: group_key,
        "observation_count": len(targets),
        "metrics": _metric_rows([(target.passenger_count, prediction) for target, prediction in targets]),
    }


def evaluate_mta_weekly_baseline(
    observations: list[MtaObservation],
    *,
    zone_name: str = MTA_TIMEZONE,
    timezone_map: MtaTimezoneMap | None = None,
    splits: tuple[tuple[str, date, date], ...] = SPLITS,
) -> dict[str, object]:
    """Score exact same-complex, same-local-hour observations from seven days earlier."""
    del zone_name  # Kept explicit in the public signature for report/config clarity.
    if timezone_map is None:
        raise ValueError("A verified per-hour timezone map is required for local-time baseline evaluation.")
    ordered = sorted(observations, key=lambda item: (item.timestamp_utc, item.station_id))
    lookup = {(row.station_id, row.timestamp_utc): row.passenger_count for row in ordered}
    if len(lookup) != len(ordered):
        raise ValueError("Duplicate station-complex instant in input observations.")

    results: dict[str, object] = {}
    for split_name, start, end in splits:
        targets = [row for row in ordered if start <= row.local_timestamp.date() <= end]
        available: list[tuple[MtaObservation, float]] = []
        excluded: Counter[str] = Counter()
        by_station: dict[str, list[tuple[MtaObservation, float]]] = defaultdict(list)
        by_weekpart: dict[str, list[tuple[MtaObservation, float]]] = defaultdict(list)
        by_hour: dict[str, list[tuple[MtaObservation, float]]] = defaultdict(list)
        for target in targets:
            ref_instant, failure = _reference_instant(target, timezone_map)
            if failure:
                excluded[f"REFERENCE_{failure}"] += 1
                continue
            assert ref_instant is not None
            if ref_instant >= target.timestamp_utc:
                excluded["REFERENCE_NOT_BEFORE_TARGET"] += 1
                continue
            prediction = lookup.get((target.station_id, ref_instant))
            if prediction is None:
                excluded["NO_PREVIOUS_WEEK_OBSERVATION"] += 1
                continue
            pair = (target, prediction)
            available.append(pair)
            by_station[target.station_id].append(pair)
            by_weekpart["weekend" if target.local_timestamp.weekday() >= 5 else "weekday"].append(pair)
            by_hour[f"{target.local_timestamp.hour:02d}"].append(pair)

        results[split_name] = {
            "period_local_inclusive": {"start": start.isoformat(), "end": end.isoformat()},
            "actual_target_observations": len(targets),
            "eligible_forecasts": len(available),
            "excluded_forecasts": sum(excluded.values()),
            "excluded_by_reason": dict(sorted(excluded.items())),
            "eligible_station_count": len(by_station),
            "forecast_reference_coverage_percent": round(len(available) / len(targets) * 100, 4) if targets else None,
            "metrics": _metric_rows([(target.passenger_count, prediction) for target, prediction in available]),
            "per_station": {
                station: {
                    "eligible_forecasts": len(rows),
                    "metrics": _metric_rows([(target.passenger_count, prediction) for target, prediction in rows]),
                }
                for station, rows in sorted(by_station.items())
            },
            "weekday_weekend": {
                key: {
                    "eligible_forecasts": len(rows),
                    "metrics": _metric_rows([(target.passenger_count, prediction) for target, prediction in rows]),
                }
                for key, rows in sorted(by_weekpart.items())
            },
            "local_hour_of_day": {
                key: {
                    "eligible_forecasts": len(rows),
                    "metrics": _metric_rows([(target.passenger_count, prediction) for target, prediction in rows]),
                }
                for key, rows in sorted(by_hour.items())
            },
            "limitations": [
                "Scores use observed target rows only; an absent target interval is unknown and is not scored as zero.",
                "A target is scored only when its exact previous-week local-time observation exists for the same station complex.",
                "Forecast reference availability does not establish an operating calendar or explain missing source rows.",
            ],
        }
    return results


def build_experiment_report(observations: list[MtaObservation], manifest: dict[str, object]) -> dict[str, object]:
    quality = manifest["quality_report"]
    timezone_map = manifest.get("_timezone_map")
    if not isinstance(timezone_map, MtaTimezoneMap):
        raise ValueError("Verified MTA timezone map is required to build the experiment report.")
    return {
        "experiment": {
            "name": "MTA previous-week local-time baseline diagnostic",
            "status": "COMPLETED_DIAGNOSTIC",
            "created_at_utc": datetime.now(UTC).isoformat(timespec="seconds"),
            "method": "previous observed value for the same station_complex_id and same local weekday/hour exactly seven local calendar days earlier",
            "model_training": False,
        },
        "dataset": {
            "name": "MTA Subway Hourly Ridership 2020–2024",
            "publisher": "Metropolitan Transportation Authority via New York State Open Data",
            "dataset_id": manifest["dataset_id"],
            "source_url": manifest["source_url"],
            "measurement": "hourly station-complex subway entries aggregated across fare classes",
            "scope": "New York City station complexes; not train onboard occupancy",
            "period_local_inclusive": {"start": "2024-01-01", "end": "2024-08-31"},
            "timezone": manifest["local_timezone"],
            "aggregation": manifest["aggregation"],
            "archive_sha256": manifest["archive_sha256"],
            "api_response_sha256": manifest["api_response_sha256"],
            "canonical_data_sha256": manifest["canonical_aggregated_sha256"],
            "timezone_map_sha256": manifest["verified_timezone_map_sha256"],
            "canonical_normalization": "Rows in archived API page order; timestamp normalized to YYYY-MM-DDTHH:00:00 local wall time, followed by station_complex_id and the source JSON passenger_count string, UTF-8, newline terminated.",
            "archive_manifest_reference": "Task 6.32/6.33 temporary archive manifest.json",
            "manifest_path_used": manifest["_verified_manifest_path"],
            "archive_path_used": manifest["_verified_archive_path"],
            "observed_rows": len(observations),
            "station_complex_count": len({row.station_id for row in observations}),
            "explicit_zero_observations": sum(row.passenger_count == 0 for row in observations),
            "quality_review_metadata": {
                "status": quality["quality_status"],
                "missing_intervals": quality["missing_intervals"],
                "coverage_percent": quality["coverage_percent"],
                "legacy_global_suspicious_observation_count": quality["suspicious_observations"],
                "legacy_flag_method": quality["suspicious_method"],
                "validation_scope": manifest.get("validator_scope"),
                "quality_reasons": quality.get("quality_reasons", []),
                "station_aware_row_flags_available_in_preserved_manifest": False,
                "anomalies_removed_or_changed": False,
                "operational_use_eligible": False,
            },
        },
        "split_policy": {
            "type": "fixed contiguous local-date partitions; no random split",
            "train": {"start": "2024-01-01", "end": "2024-04-30", "purpose": "initial history and prequential diagnostic scoring"},
            "validation": {"start": "2024-05-01", "end": "2024-06-30", "purpose": "later contiguous diagnostic period"},
            "test": {"start": "2024-07-01", "end": "2024-08-31", "purpose": "final contiguous held-out diagnostic period"},
            "availability_rule": "For each timestamp, only the exact prior-week observation can be referenced; its UTC instant is checked to be strictly earlier than the target.",
        },
        "dst_policy": {
            "current_period": "The period includes the spring-forward gap and ends before the autumn repeated-hour transition.",
            "nonexistent_local_hour": "Never synthesized; a previous-week lookup landing on a nonexistent local hour is excluded with an explicit reason.",
            "ambiguous_local_hour": "The archived source ends before the autumn repeated hour. Explicitly offset records remain distinct by UTC instant; a timezone-free ambiguous source label or lookup is rejected rather than assigned a guessed fold.",
            "station_key": "station_complex_id plus UTC instant; local labels alone are never used as record identity.",
        },
        "metrics_definition": {
            "mae_rmse": "passenger-entry count units",
            "wape_mape": "percent; zero-actual rows are excluded only from MAPE and counted in metric metadata",
            "wape_zero_denominator": "null when total absolute actual count is zero",
        },
        "quality_decision": {
            "baseline_diagnostic": "This experiment is descriptive diagnostic evaluation only.",
            "prototype_training_eligible": False,
            "operational_use_eligible": False,
            "train_allocation_connection": False,
        },
        "splits": evaluate_mta_weekly_baseline(observations, timezone_map=timezone_map),
    }
