"""Deterministic historical-demand feature generation from validated records."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import math
from typing import Sequence

from metroinduct_ml.data.contracts import CanonicalDemandRecord
from metroinduct_ml.features.calendar import calendar_features
from metroinduct_ml.features.lags import SeriesKey, lag_and_rolling_features, series_key
from metroinduct_ml.features.schema import FEATURE_SCHEMA_VERSION, FeatureRecord, FeatureSummary, InferenceFeatureRecord


@dataclass(frozen=True)
class FeatureGenerationResult:
    records: tuple[FeatureRecord, ...]
    summary: FeatureSummary


def _canonical_instant(record: CanonicalDemandRecord) -> datetime:
    try:
        instant = datetime.fromisoformat(record.timestamp_utc.replace("Z", "+00:00"))
    except (AttributeError, ValueError) as error:
        raise ValueError(f"Record at source row {record.source_row} has an invalid canonical timestamp.") from error
    if instant.utcoffset() is None or instant.utcoffset() != timezone.utc.utcoffset(instant):
        raise ValueError(f"Record at source row {record.source_row} timestamp is not normalized to UTC.")
    return instant.astimezone(timezone.utc)


def _validate_records(records: Sequence[CanonicalDemandRecord], timezone_offset_minutes: int) -> list[tuple[CanonicalDemandRecord, datetime]]:
    if type(timezone_offset_minutes) is not int or abs(timezone_offset_minutes) > 14 * 60:
        raise ValueError("timezone_offset_minutes must be a whole-minute UTC offset within 14 hours.")
    prepared: list[tuple[CanonicalDemandRecord, datetime]] = []
    seen_periods: set[tuple[SeriesKey, datetime]] = set()
    for record in records:
        if not isinstance(record, CanonicalDemandRecord):
            raise TypeError("Feature generation requires CanonicalDemandRecord inputs.")
        if not isinstance(record.source_row, int) or record.source_row < 1:
            raise ValueError("Every canonical record must have a positive source_row.")
        if not math.isfinite(record.passenger_count) or record.passenger_count < 0:
            raise ValueError(f"Record at source row {record.source_row} has an invalid passenger_count target.")
        for name, value in (("station_id", record.station_id), ("route_id", record.route_id)):
            if value is not None and (not isinstance(value, str) or not value.strip()):
                raise ValueError(f"Record at source row {record.source_row} has a blank {name}; use None when unavailable.")
        instant = _canonical_instant(record)
        calendar_features(record.timestamp_utc, timezone_offset_minutes)
        key = (series_key(record), instant)
        if key in seen_periods:
            raise ValueError(
                f"Duplicate canonical series period at source row {record.source_row}; run dataset validation before feature generation."
            )
        seen_periods.add(key)
        prepared.append((record, instant))
    return prepared


def generate_features(
    records: Sequence[CanonicalDemandRecord],
    timezone_offset_minutes: int = 330,
) -> FeatureGenerationResult:
    """Build v1 features while preserving each target and canonical timestamp.

    Lags look up exact earlier instants (not previous available rows). Rolling
    means use only available observations among the preceding hourly slots.
    """
    prepared = _validate_records(records, timezone_offset_minutes)
    ordered = sorted(prepared, key=lambda item: (item[1], item[0].source_row))
    history: dict[tuple[SeriesKey, datetime], float] = {}
    for record, instant in ordered:
        # Canonical records from the validation API are unique by series + time.
        history[(series_key(record), instant)] = record.passenger_count

    feature_rows: list[FeatureRecord] = []
    for record, instant in ordered:
        hour, day_of_week, is_weekend, month = calendar_features(record.timestamp_utc, timezone_offset_minutes)
        lag_1, lag_24, lag_168, rolling_mean_3, rolling_mean_24 = lag_and_rolling_features(
            record, instant, history
        )
        feature_rows.append(FeatureRecord(
            timestamp_utc=record.timestamp_utc,
            station_id=record.station_id,
            route_id=record.route_id,
            source_row=record.source_row,
            passenger_count=record.passenger_count,
            hour=hour,
            day_of_week=day_of_week,
            is_weekend=is_weekend,
            month=month,
            lag_1=lag_1,
            lag_24=lag_24,
            lag_168=lag_168,
            rolling_mean_3=rolling_mean_3,
            rolling_mean_24=rolling_mean_24,
        ))

    summary = FeatureSummary(
        feature_schema_version=FEATURE_SCHEMA_VERSION,
        total_records=len(feature_rows),
        series_count=len({series_key(record) for record, _ in ordered}),
        missing_lag_1=sum(row.lag_1 is None for row in feature_rows),
        missing_lag_24=sum(row.lag_24 is None for row in feature_rows),
        missing_lag_168=sum(row.lag_168 is None for row in feature_rows),
        missing_rolling_mean_3=sum(row.rolling_mean_3 is None for row in feature_rows),
        missing_rolling_mean_24=sum(row.rolling_mean_24 is None for row in feature_rows),
    )
    return FeatureGenerationResult(records=tuple(feature_rows), summary=summary)


def generate_next_hour_features(
    records: Sequence[CanonicalDemandRecord],
    timezone_offset_minutes: int = 330,
) -> tuple[InferenceFeatureRecord, ...]:
    """Create one future-target feature vector per series without inventing its target value.

    All lag/rolling values are taken from validated records strictly before each
    series' next-hour target timestamp. Missing historical periods remain None.
    """
    prepared = _validate_records(records, timezone_offset_minutes)
    ordered = sorted(prepared, key=lambda item: (item[1], item[0].source_row))
    history = {(series_key(record), instant): record.passenger_count for record, instant in ordered}
    latest_by_series: dict[SeriesKey, tuple[CanonicalDemandRecord, datetime]] = {}
    for record, instant in ordered:
        latest_by_series[series_key(record)] = (record, instant)

    predictions: list[InferenceFeatureRecord] = []
    for record, latest_instant in latest_by_series.values():
        target_instant = latest_instant + timedelta(hours=1)
        timestamp_utc = target_instant.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        hour, day_of_week, is_weekend, month = calendar_features(timestamp_utc, timezone_offset_minutes)
        lag_1, lag_24, lag_168, rolling_mean_3, rolling_mean_24 = lag_and_rolling_features(
            record, target_instant, history
        )
        predictions.append(InferenceFeatureRecord(
            timestamp_utc=timestamp_utc,
            station_id=record.station_id,
            route_id=record.route_id,
            source_row=record.source_row,
            hour=hour,
            day_of_week=day_of_week,
            is_weekend=is_weekend,
            month=month,
            lag_1=lag_1,
            lag_24=lag_24,
            lag_168=lag_168,
            rolling_mean_3=rolling_mean_3,
            rolling_mean_24=rolling_mean_24,
        ))
    return tuple(sorted(predictions, key=lambda row: (row.timestamp_utc, row.station_id or "", row.route_id or "")))
