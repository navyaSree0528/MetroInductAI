"""CSV row validation, timestamp normalization, and bounded quality reporting."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import hashlib
from itertools import islice
import json
import math
import re
from statistics import median
from typing import Iterable
from uuid import uuid4

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.data.contracts import (
    CanonicalDemandRecord,
    CsvDocument,
    DatasetValidationReport,
    RejectedDemandRow,
)

ISO_DATE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
DD_MM_YYYY = re.compile(r"^(\d{2})-(\d{2})-(\d{4})$")
ISO_TIMESTAMP = re.compile(
    r"^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$"
)
OUTLIER_METHOD = "Station/route local-hour-of-week Tukey fences plus MAD score > 3.5; legacy global Tukey/MAD and adjacent-change flags retained for comparison"
SAMPLE_LIMIT = 5
MISSING_INTERVAL_SAMPLE_LIMIT = 20
MIN_STATION_HISTORY = 336  # Project assumption: four complete hourly weeks.
MIN_HOUR_OF_WEEK_SAMPLES = 8  # Project assumption: at least eight matching weekly observations.
ANOMALY_SCORE_LIMIT = 3.5


@dataclass(frozen=True)
class StationAwareThresholds:
    """Reusable thresholds fitted once on a declared training/reference period."""

    value_buckets: dict[tuple[str, str, int], tuple[int, float, float, float, float]]
    station_samples: dict[tuple[str, str], int]
    timezone_offset_minutes: int
    interval_minutes: int
    min_station_history: int
    min_bucket_samples: int
    threshold_set_id: str


def _series_key(record: CanonicalDemandRecord) -> tuple[str, str]:
    return record.station_id or "", record.route_id or ""


def _local_wall_time(record: CanonicalDemandRecord, timezone_offset_minutes: int) -> datetime:
    """Use the source offset when supplied; otherwise use configured local offset."""
    if record.raw_timestamp.strip():
        raw = record.raw_timestamp.strip()
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if parsed.utcoffset() is None:
            return parsed
        if raw.endswith("Z"):
            return parsed.astimezone(timezone(timedelta(minutes=timezone_offset_minutes))).replace(tzinfo=None)
        return parsed.replace(tzinfo=None)
    instant = datetime.fromisoformat(record.timestamp_utc.replace("Z", "+00:00"))
    return instant.astimezone(timezone(timedelta(minutes=timezone_offset_minutes))).replace(tzinfo=None)


def _hour_of_week(record: CanonicalDemandRecord, timezone_offset_minutes: int) -> int:
    local = _local_wall_time(record, timezone_offset_minutes)
    return local.weekday() * 24 + local.hour


def _robust_bucket(values: list[float]) -> tuple[int, float, float, float, float]:
    ordered = sorted(values)
    q1, q3 = _quartile(ordered, 0.25), _quartile(ordered, 0.75)
    center = median(values)
    mad = median([abs(value - center) for value in values])
    return len(values), q1, q3, center, mad


def fit_station_aware_thresholds(
    records: list[CanonicalDemandRecord],
    *,
    timezone_offset_minutes: int = 330,
    interval_minutes: int = 60,
    min_station_history: int = MIN_STATION_HISTORY,
    min_bucket_samples: int = MIN_HOUR_OF_WEEK_SAMPLES,
) -> StationAwareThresholds:
    """Fit deterministic station/route/hour-of-week thresholds; never pools stations."""
    if not -840 <= timezone_offset_minutes <= 840:
        raise ValueError("timezone_offset_minutes must be between -840 and 840.")
    if min_station_history < 1 or min_bucket_samples < 1:
        raise ValueError("Minimum anomaly sample counts must be positive.")
    values: dict[tuple[str, str, int], list[float]] = defaultdict(list)
    station_samples: dict[tuple[str, str], int] = defaultdict(int)
    for record in records:
        station = _series_key(record)
        station_samples[station] += 1
        slot = _hour_of_week(record, timezone_offset_minutes)
        values[(*station, slot)].append(record.passenger_count)

    value_buckets = {
        key: _robust_bucket(bucket) for key, bucket in values.items()
        if len(bucket) >= min_bucket_samples and station_samples[key[:2]] >= min_station_history
    }
    canonical = {
        "values": [(key, value) for key, value in sorted(value_buckets.items())],
        "station_samples": sorted(station_samples.items()),
        "timezone_offset_minutes": timezone_offset_minutes,
        "interval_minutes": interval_minutes,
        "minimums": [min_station_history, min_bucket_samples],
    }
    threshold_id = hashlib.sha256(json.dumps(canonical, separators=(",", ":")).encode()).hexdigest()
    return StationAwareThresholds(
        value_buckets=value_buckets,
        station_samples=dict(station_samples), timezone_offset_minutes=timezone_offset_minutes,
        interval_minutes=interval_minutes, min_station_history=min_station_history,
        min_bucket_samples=min_bucket_samples,
        threshold_set_id=threshold_id,
    )


def _outside_tukey_bucket(value: float, threshold: tuple[int, float, float, float, float]) -> bool:
    _, q1, q3, center, mad = threshold
    spread = q3 - q1
    return value < q1 - 1.5 * spread or value > q3 + 1.5 * spread


def _add_station_aware_flags(
    records: list[CanonicalDemandRecord], thresholds: StationAwareThresholds
) -> tuple[list[CanonicalDemandRecord], int]:
    result: list[CanonicalDemandRecord] = []
    insufficient = 0
    for index, record in enumerate(records):
        station = _series_key(record)
        slot = _hour_of_week(record, thresholds.timezone_offset_minutes)
        key = (*station, slot)
        reasons: list[str] = []
        if thresholds.station_samples.get(station, 0) < thresholds.min_station_history:
            evidence = "INSUFFICIENT_STATION_HISTORY"
            reasons.append("INSUFFICIENT_STATION_HISTORY")
        else:
            evidence = "SUFFICIENT_FOR_STATION_BUCKET" if key in thresholds.value_buckets else "INSUFFICIENT_HOUR_OF_WEEK_HISTORY"
            if key not in thresholds.value_buckets:
                reasons.append("INSUFFICIENT_HOUR_OF_WEEK_HISTORY")
        value_threshold = thresholds.value_buckets.get(key)
        statistical = bool(value_threshold and _outside_tukey_bucket(record.passenger_count, value_threshold))
        if statistical:
            reasons.append("STATION_HOUR_OF_WEEK_VALUE_OUTLIER")
        # A matching local-hour-of-week MAD deviation is chunk-invariant; raw adjacent
        # differences were dependent on the caller's chunk boundary and mixed schedules.
        _, _, _, center, mad = value_threshold if value_threshold else (0, 0, 0, 0, 0)
        sudden = bool(value_threshold and (abs(record.passenger_count - center) / mad > ANOMALY_SCORE_LIMIT if mad else record.passenger_count != center))
        if sudden:
            reasons.append("STATION_HOUR_OF_WEEK_MAD_DEVIATION")
        if evidence.startswith("INSUFFICIENT"):
            insufficient += 1
        result.append(CanonicalDemandRecord(**{
            **record.__dict__,
            "station_statistical_outlier": statistical,
            "station_mad_deviation": sudden,
            "station_suspicious": statistical or sudden,
            "anomaly_reasons": tuple(dict.fromkeys(reasons)),
            "anomaly_evidence": evidence,
        }))
    return result, insufficient


def _parse_date(value: str) -> date | None:
    value = value.strip()
    try:
        if ISO_DATE.fullmatch(value):
            return date.fromisoformat(value)
        if DD_MM_YYYY.fullmatch(value):
            return datetime.strptime(value, "%d-%m-%Y").date()
    except ValueError:
        return None
    return None


def _parse_hour(value: str) -> int | None:
    try:
        number = float(value.strip())
    except (ValueError, AttributeError):
        return None
    if not math.isfinite(number) or not number.is_integer() or not 0 <= number <= 23:
        return None
    return int(number)


def _format_utc(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _parse_timestamp(
    raw_timestamp: str,
    raw_date: str,
    raw_hour: str,
    offset_minutes: int,
    interval_minutes: int,
) -> tuple[datetime | None, str | None]:
    """Return a UTC instant and a row-level timestamp issue, if any."""
    source_timezone = timezone(timedelta(minutes=offset_minutes))
    timestamp_value = raw_timestamp.strip()
    if timestamp_value:
        if not ISO_TIMESTAMP.fullmatch(timestamp_value):
            return None, "INVALID_TIMESTAMP"
        try:
            parsed = datetime.fromisoformat(timestamp_value.replace("Z", "+00:00"))
        except ValueError:
            return None, "INVALID_TIMESTAMP"
        if parsed.utcoffset() is not None and abs(parsed.utcoffset().total_seconds()) > 14 * 60 * 60:
            return None, "INVALID_TIMESTAMP"
        # A timezone-free timestamp is a local wall-clock value, not UTC.
        local = parsed.replace(tzinfo=source_timezone) if parsed.tzinfo is None else parsed.astimezone(source_timezone)
        if local.second != 0 or local.microsecond != 0 or (local.hour * 60 + local.minute) % interval_minutes:
            return None, "UNEXPECTED_INTERVAL"
        normalized = parsed.replace(tzinfo=source_timezone) if parsed.tzinfo is None else parsed
        return normalized.astimezone(timezone.utc), None

    if not raw_date.strip() and not raw_hour.strip():
        return None, "MISSING_TIMESTAMP"
    parsed_date = _parse_date(raw_date)
    if parsed_date is None:
        return None, "INVALID_TIMESTAMP"
    hour = _parse_hour(raw_hour)
    if hour is None:
        return None, "INVALID_TIMESTAMP"
    if (hour * 60) % interval_minutes:
        return None, "UNEXPECTED_INTERVAL"
    local = datetime.combine(parsed_date, datetime.min.time(), tzinfo=source_timezone).replace(hour=hour)
    return local.astimezone(timezone.utc), None


def parse_source_timestamp(
    raw_timestamp: str,
    raw_date: str,
    raw_hour: str,
    timezone_offset_minutes: int,
    interval_minutes: int = 60,
) -> tuple[str | None, str | None]:
    """Expose the validator's exact timestamp rules for rejected-row auditing."""
    parsed, issue = _parse_timestamp(
        raw_timestamp, raw_date, raw_hour, timezone_offset_minutes, interval_minutes
    )
    return (_format_utc(parsed) if parsed is not None else None), issue


def _raw_row(headers: tuple[str, ...], values: tuple[str, ...]) -> dict[str, str]:
    raw = {header: values[index] if index < len(values) else "" for index, header in enumerate(headers)}
    raw.update({f"_extra_column_{index - len(headers) + 1}": value for index, value in enumerate(values[len(headers):], start=len(headers))})
    return raw


def _quartile(sorted_values: list[float], fraction: float) -> float:
    if len(sorted_values) == 1:
        return sorted_values[0]
    position = (len(sorted_values) - 1) * fraction
    lower, upper = math.floor(position), math.ceil(position)
    return sorted_values[lower] + (sorted_values[upper] - sorted_values[lower]) * (position - lower)


def _mad_flags(values: list[float], center: float | None = None) -> set[int]:
    if not values:
        return set()
    center = median(values) if center is None else center
    mad = median([abs(value - center) for value in values])
    if mad == 0:
        return set()
    return {index for index, value in enumerate(values) if abs(value - center) / mad > 3.5}


def _add_outlier_flags(records: list[CanonicalDemandRecord], interval_minutes: int) -> list[CanonicalDemandRecord]:
    if not records:
        return records
    counts = [record.passenger_count for record in records]
    sorted_counts = sorted(counts)
    q1, q3 = _quartile(sorted_counts, 0.25), _quartile(sorted_counts, 0.75)
    low_fence, high_fence = q1 - 1.5 * (q3 - q1), q3 + 1.5 * (q3 - q1)
    center = median(counts)
    mad_indices = _mad_flags(counts, center)
    statistical_indices = {
        index for index, count in enumerate(counts)
        if count < low_fence or count > high_fence or index in mad_indices
    }

    by_series: dict[tuple[str | None, str | None], list[int]] = defaultdict(list)
    for index, record in enumerate(records):
        by_series[(record.station_id, record.route_id)].append(index)
    sudden_indices: set[int] = set()
    interval_seconds = interval_minutes * 60
    for indices in by_series.values():
        indices.sort(key=lambda index: records[index].timestamp_utc)
        changes: list[tuple[int, float]] = []
        for prior_index, current_index in zip(indices, indices[1:]):
            prior = datetime.fromisoformat(records[prior_index].timestamp_utc.replace("Z", "+00:00"))
            current = datetime.fromisoformat(records[current_index].timestamp_utc.replace("Z", "+00:00"))
            if (current - prior).total_seconds() == interval_seconds:
                changes.append((current_index, records[current_index].passenger_count - records[prior_index].passenger_count))
        if not changes:
            continue
        change_values = [change for _, change in changes]
        change_center = median(change_values)
        mad = median([abs(change - change_center) for change in change_values])
        for record_index, change in changes:
            score = 0 if mad == 0 and change == change_center else math.inf if mad == 0 else abs(change - change_center) / mad
            if score > 3.5:
                sudden_indices.add(record_index)

    return [
        CanonicalDemandRecord(
            **{
                **record.__dict__,
                "statistical_outlier": index in statistical_indices,
                "sudden_change": index in sudden_indices,
                "suspicious": index in statistical_indices or index in sudden_indices,
            }
        )
        for index, record in enumerate(records)
    ]


def _bounded_samples(records: Iterable[CanonicalDemandRecord]) -> list[dict[str, object]]:
    return [
        {
            "source_row": record.source_row,
            "timestamp_utc": record.timestamp_utc,
            "passenger_count": record.passenger_count,
            "station_id": record.station_id,
            "route_id": record.route_id,
            "data_source": record.data_source,
            "suspicious": record.suspicious,
            "legacy_suspicious": record.suspicious,
            "station_suspicious": record.station_suspicious,
            "station_statistical_outlier": record.station_statistical_outlier,
            "station_mad_deviation": record.station_mad_deviation,
            "anomaly_reasons": list(record.anomaly_reasons),
            "anomaly_evidence": record.anomaly_evidence,
            "raw_values": record.raw_values,
        }
        for record in islice(records, SAMPLE_LIMIT)
    ]


def validate_dataset(
    document: CsvDocument,
    mapping: DatasetColumnMapping,
    *,
    dataset_id: str | None = None,
    timezone_offset_minutes: int = 330,
    interval_minutes: int = 60,
    dataset_name: str | None = None,
    fitted_thresholds: StationAwareThresholds | None = None,
    min_station_history: int = MIN_STATION_HISTORY,
    min_hour_of_week_samples: int = MIN_HOUR_OF_WEEK_SAMPLES,
) -> tuple[DatasetValidationReport, list[CanonicalDemandRecord], list[RejectedDemandRow]]:
    """Validate an in-memory CSV document without persisting or returning all rows."""
    if not -840 <= timezone_offset_minutes <= 840:
        raise ValueError("timezone_offset_minutes must be between -840 and 840.")
    if not 1 <= interval_minutes <= 1440:
        raise ValueError("interval_minutes must be between 1 and 1440.")
    dataset_id = dataset_id or str(uuid4())
    rows_read = len(document.rows)
    headers = set(document.headers)
    timestamp_column_available = bool(mapping.timestamp and mapping.timestamp in headers)
    date_hour_available = bool(mapping.date and mapping.hour and mapping.date in headers and mapping.hour in headers)
    missing_columns: list[str] = []
    if not timestamp_column_available and not date_hour_available:
        missing_columns.append("timestamp or both date and hour")
    if mapping.passenger_count not in headers:
        missing_columns.append(mapping.passenger_count)
    if mapping.station_level and (not mapping.station_id or mapping.station_id not in headers):
        missing_columns.append(mapping.station_id or "station_id")

    warnings: list[str] = []
    errors: list[str] = []
    if mapping.route_id and mapping.route_id not in headers:
        warnings.append(f'Optional route column "{mapping.route_id}" was not found; route identifiers will be unavailable.')
    if mapping.data_source and mapping.data_source not in headers:
        warnings.append(f'Optional source metadata column "{mapping.data_source}" was not found.')
    if missing_columns:
        errors.extend(f'Required CSV column "{column}" was not found.' for column in dict.fromkeys(missing_columns))
        rejected = [
            RejectedDemandRow(index + 2, ("MISSING_REQUIRED_COLUMN",), _raw_row(document.headers, values))
            for index, values in enumerate(document.rows[:SAMPLE_LIMIT])
        ]
        if rows_read == 0:
            errors.append("CSV contains headers but no data rows.")
        report = DatasetValidationReport(
            dataset_id=dataset_id, dataset_name=dataset_name, validation_status="INVALID", total_rows_read=rows_read,
            accepted_rows=0, rejected_rows=rows_read, duplicate_count=0,
            missing_passenger_counts=rows_read if mapping.passenger_count not in headers else 0,
            invalid_passenger_counts=0,
            missing_timestamps=rows_read if not timestamp_column_available and not date_hour_available else 0,
            invalid_timestamps=0, unexpected_interval_rows=0,
            missing_station_identifiers=rows_read if mapping.station_level and (not mapping.station_id or mapping.station_id not in headers) else 0,
            suspicious_count=0, statistical_outlier_count=0, sudden_change_count=0,
            date_range_start=None, date_range_end=None, timezone_offset_minutes=timezone_offset_minutes,
            sampling_interval_minutes=interval_minutes, station_count=0, route_count=0,
            observed_periods=0, expected_periods=0, observed_hourly_coverage_percent=0,
            missing_hourly_intervals=0, missing_interval_samples=[], completeness_percent=0,
            outlier_method=OUTLIER_METHOD, validation_warnings=warnings, validation_errors=errors,
            rejected_sample=[{"source_row": row.source_row, "reasons": list(row.reasons), "raw_values": row.raw_values} for row in rejected],
        )
        return report, [], []

    header_index = {header: index for index, header in enumerate(document.headers)}

    def value(values: tuple[str, ...], column: str | None) -> str:
        if column is None or column not in header_index:
            return ""
        index = header_index[column]
        return values[index] if index < len(values) else ""

    accepted: list[CanonicalDemandRecord] = []
    rejected_rows: list[RejectedDemandRow] = []
    rejected_count = 0
    reason_counts: dict[str, int] = defaultdict(int)
    first_by_key: dict[tuple[str | None, str | None, str], int] = {}
    duplicate_count = missing_counts = invalid_counts = missing_ts = invalid_ts = unexpected_intervals = missing_stations = 0
    for index, values in enumerate(document.rows):
        source_row = index + 2
        raw = _raw_row(document.headers, values)
        reasons: list[str] = []
        if len(values) != len(document.headers):
            reasons.append("MALFORMED_ROW")
        raw_timestamp = value(values, mapping.timestamp)
        raw_date, raw_hour = value(values, mapping.date), value(values, mapping.hour)
        timestamp, timestamp_issue = _parse_timestamp(
            raw_timestamp, raw_date, raw_hour, timezone_offset_minutes, interval_minutes
        )
        if timestamp_issue:
            reasons.append(timestamp_issue)
            if timestamp_issue == "MISSING_TIMESTAMP":
                missing_ts += 1
            elif timestamp_issue == "INVALID_TIMESTAMP":
                invalid_ts += 1
            else:
                unexpected_intervals += 1

        raw_count = value(values, mapping.passenger_count)
        count_text = raw_count.strip()
        passenger_count: float | None = None
        if not count_text:
            missing_counts += 1
            reasons.append("MISSING_PASSENGER_COUNT")
        else:
            try:
                parsed_count = float(count_text)
            except ValueError:
                parsed_count = math.nan
            if not math.isfinite(parsed_count):
                invalid_counts += 1
                reasons.append("INVALID_PASSENGER_COUNT")
            elif parsed_count < 0:
                invalid_counts += 1
                reasons.append("NEGATIVE_PASSENGER_COUNT")
            else:
                passenger_count = parsed_count

        raw_station = value(values, mapping.station_id)
        station_id = raw_station.strip() or None
        if mapping.station_level and station_id is None:
            missing_stations += 1
            reasons.append("MISSING_STATION_IDENTIFIER")
        route_id = value(values, mapping.route_id).strip() or None
        data_source = value(values, mapping.data_source).strip() or (dataset_name.strip() if dataset_name and dataset_name.strip() else None)

        if not reasons and timestamp is not None and passenger_count is not None and not (mapping.station_level and station_id is None):
            timestamp_utc = _format_utc(timestamp)
            key = (station_id, route_id, timestamp_utc)
            duplicate_of = first_by_key.get(key)
            if duplicate_of is not None:
                duplicate_count += 1
                reasons.append("DUPLICATE_STATION_PERIOD")
            else:
                first_by_key[key] = source_row
                accepted.append(CanonicalDemandRecord(
                    source_row=source_row, timestamp_utc=timestamp_utc, passenger_count=passenger_count,
                    station_id=station_id, route_id=route_id, raw_timestamp=raw_timestamp,
                    data_source=data_source,
                    raw_date=raw_date, raw_hour=raw_hour,
                    raw_values=raw if len(accepted) < SAMPLE_LIMIT else {},
                ))

        if reasons:
            rejected_count += 1
            unique_reasons = tuple(dict.fromkeys(reasons))
            for reason in unique_reasons:
                reason_counts[reason] += 1
            if len(rejected_rows) < SAMPLE_LIMIT:
                rejected_rows.append(RejectedDemandRow(source_row, unique_reasons, raw))

    accepted = _add_outlier_flags(accepted, interval_minutes)
    thresholds = fitted_thresholds or fit_station_aware_thresholds(
        accepted,
        timezone_offset_minutes=timezone_offset_minutes,
        interval_minutes=interval_minutes,
        min_station_history=min_station_history,
        min_bucket_samples=min_hour_of_week_samples,
    )
    if thresholds.timezone_offset_minutes != timezone_offset_minutes or thresholds.interval_minutes != interval_minutes:
        raise ValueError("Fitted thresholds must use the same timezone and sampling interval as validation.")
    accepted, insufficient_station_history_count = _add_station_aware_flags(accepted, thresholds)
    group_times: dict[tuple[str | None, str | None], list[datetime]] = defaultdict(list)
    for record in accepted:
        group_times[(record.station_id, record.route_id)].append(
            datetime.fromisoformat(record.timestamp_utc.replace("Z", "+00:00"))
        )
    expected_periods = observed_periods = 0
    missing_intervals: list[str] = []
    interval = timedelta(minutes=interval_minutes)
    for instants in group_times.values():
        ordered = sorted(set(instants))
        if not ordered:
            continue
        expected = int((ordered[-1] - ordered[0]) / interval) + 1
        expected_periods += expected
        observed_periods += len(ordered)
        observed = set(ordered)
        current = ordered[0] + interval
        while current < ordered[-1]:
            if current not in observed:
                if len(missing_intervals) < MISSING_INTERVAL_SAMPLE_LIMIT:
                    missing_intervals.append(_format_utc(current))
            current += interval
    missing_interval_count = max(0, expected_periods - observed_periods)
    coverage = observed_periods / expected_periods * 100 if expected_periods else 0.0
    completeness = len(accepted) / rows_read * 100 if rows_read else 0.0
    if missing_interval_count:
        warnings.append(f"{missing_interval_count} expected time interval(s) are missing within observed series spans.")
    legacy_suspicious_count = sum(record.suspicious for record in accepted)
    station_suspicious_count = sum(record.station_suspicious for record in accepted)
    statistical_count = sum(record.statistical_outlier for record in accepted)
    sudden_count = sum(record.sudden_change for record in accepted)
    station_statistical_count = sum(record.station_statistical_outlier for record in accepted)
    station_mad_count = sum(record.station_mad_deviation for record in accepted)
    if legacy_suspicious_count:
        warnings.append(f"Legacy cross-station/per-series comparison flagged {legacy_suspicious_count} accepted observation(s); retained for comparison only.")
    if station_suspicious_count:
        warnings.append(f"Station-aware review flagged {station_suspicious_count} accepted observation(s); no observations were removed or changed.")
    if insufficient_station_history_count:
        warnings.append(f"Station-specific anomaly evidence was insufficient for {insufficient_station_history_count} observation(s); no global fallback was used.")
    if not rows_read:
        warnings.append("The CSV contains headers but no data rows.")
    errors = [f"{reason}: {count} row(s)." for reason, count in sorted(reason_counts.items())]
    station_ids = {record.station_id for record in accepted if record.station_id is not None}
    route_ids = {record.route_id for record in accepted if record.route_id is not None}
    station_observation_counts: dict[str, int] = defaultdict(int)
    for record in accepted:
        if record.station_id is not None:
            station_observation_counts[record.station_id] += 1
    stations_with_eight_weeks = sum(count >= 8 * 7 * 24 for count in station_observation_counts.values())
    local_dates = [
        datetime.fromisoformat(record.timestamp_utc.replace("Z", "+00:00"))
        .astimezone(timezone(timedelta(minutes=timezone_offset_minutes))).date()
        for record in accepted
    ]
    if not accepted:
        status = "INVALID"
    elif rejected_count:
        status = "NEEDS_REVIEW"
    else:
        status = "VALID"
    report = DatasetValidationReport(
        dataset_id=dataset_id, dataset_name=dataset_name.strip() if dataset_name and dataset_name.strip() else None,
        validation_status=status, total_rows_read=rows_read,
        accepted_rows=len(accepted), rejected_rows=rejected_count, duplicate_count=duplicate_count,
        missing_passenger_counts=missing_counts, invalid_passenger_counts=invalid_counts,
        missing_timestamps=missing_ts, invalid_timestamps=invalid_ts, unexpected_interval_rows=unexpected_intervals,
        missing_station_identifiers=missing_stations, suspicious_count=station_suspicious_count,
        statistical_outlier_count=statistical_count, sudden_change_count=sudden_count,
        date_range_start=min(local_dates).isoformat() if local_dates else None,
        date_range_end=max(local_dates).isoformat() if local_dates else None,
        timezone_offset_minutes=timezone_offset_minutes, sampling_interval_minutes=interval_minutes,
        station_count=len(station_ids), route_count=len(route_ids), observed_periods=observed_periods,
        expected_periods=expected_periods, observed_hourly_coverage_percent=round(coverage, 2),
        missing_hourly_intervals=missing_interval_count, missing_interval_samples=missing_intervals,
        completeness_percent=round(completeness, 2), outlier_method=OUTLIER_METHOD,
        validation_warnings=warnings, validation_errors=errors,
        accepted_sample=_bounded_samples(accepted),
        rejected_sample=[
            {"source_row": row.source_row, "reasons": list(row.reasons), "raw_values": row.raw_values}
            for row in rejected_rows[:SAMPLE_LIMIT]
        ],
        legacy_global_suspicious_count=legacy_suspicious_count,
        station_aware_statistical_outlier_count=station_statistical_count,
        station_aware_mad_deviation_count=station_mad_count,
        station_aware_suspicious_count=station_suspicious_count,
        insufficient_station_history_count=insufficient_station_history_count,
        validation_scope="fitted_reference_thresholds" if fitted_thresholds else "input_dataset_reference_thresholds",
        threshold_set_id=thresholds.threshold_set_id,
        anomaly_threshold_parameters={
            "method": "station_route_local_hour_of_week_tukey_and_mad_deviation",
            "minimum_station_history_rows": thresholds.min_station_history,
            "minimum_station_hour_of_week_samples": thresholds.min_bucket_samples,
            "mad_score_limit": ANOMALY_SCORE_LIMIT,
            "timezone_offset_minutes": timezone_offset_minutes,
            "sampling_interval_minutes": interval_minutes,
            "seasonal_pattern_scope": "weekly_hour_of_week; annual_or_multi_year_seasonality_not_established",
            "project_assumptions_not_railway_standards": True,
        },
        missingness_classification="UNKNOWN_UNRESOLVED",
        seasonal_evidence_status="WEEKLY_PATTERN_ONLY_ANNUAL_UNASSESSED",
        stations_with_eight_weeks_of_observations=stations_with_eight_weeks,
    )
    return report, accepted, rejected_rows
