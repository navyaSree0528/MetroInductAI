from dataclasses import asdict
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import shutil
import subprocess

import pytest

from metroinduct_ml.data.contracts import CanonicalDemandRecord
from metroinduct_ml.features.pipeline import generate_features
from metroinduct_ml.features.schema import FEATURE_SCHEMA_VERSION, MODEL_FEATURE_ORDER


def make_record(
    source_row: int,
    instant: datetime,
    count: float,
    station: str | None = "Central",
    route: str | None = None,
) -> CanonicalDemandRecord:
    return CanonicalDemandRecord(
        source_row=source_row,
        timestamp_utc=instant.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        passenger_count=count,
        station_id=station,
        route_id=route,
        data_source="fixture",
        raw_timestamp="",
        raw_date="",
        raw_hour="",
        raw_values={},
    )


def test_calendar_features_use_local_time_across_midnight_weekend_and_month() -> None:
    start = datetime(2025, 7, 31, 17, 30, tzinfo=timezone.utc)  # Local Thursday 23:00.
    records = [make_record(i + 2, start + timedelta(hours=i), 1) for i in (0, 1, 25, 49)]
    result = generate_features(records, timezone_offset_minutes=330)
    by_row = {row.source_row: row for row in result.records}

    assert (by_row[2].hour, by_row[2].day_of_week, by_row[2].is_weekend, by_row[2].month) == (23, 4, False, 7)
    assert (by_row[3].hour, by_row[3].day_of_week, by_row[3].is_weekend, by_row[3].month) == (0, 5, False, 8)
    assert (by_row[27].hour, by_row[27].day_of_week, by_row[27].is_weekend, by_row[27].month) == (0, 6, True, 8)
    assert (by_row[51].hour, by_row[51].day_of_week, by_row[51].is_weekend, by_row[51].month) == (0, 0, True, 8)
    assert by_row[3].timestamp_utc == "2025-07-31T18:30:00.000Z"  # Original UTC value is retained.


def test_exact_lags_and_zero_target_history_are_valid() -> None:
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    records = [make_record(i + 2, start + timedelta(hours=i), 0 if i == 0 else i + 10) for i in range(169)]
    rows = generate_features(records, timezone_offset_minutes=0).records

    assert rows[0].lag_1 is None
    assert rows[1].lag_1 == 0
    assert rows[24].lag_24 == 0
    assert rows[168].lag_168 == 0
    assert rows[168].passenger_count == 178  # Target remains a separate output field.


def test_missing_hours_use_exact_lags_and_available_values_in_partial_rolling_windows() -> None:
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    records = [make_record(index + 2, start + timedelta(hours=index), count) for index, count in ((0, 0), (1, 11), (3, 13), (4, 14))]
    rows = generate_features(records, timezone_offset_minutes=0).records

    target = next(row for row in rows if row.source_row == 5)  # Hour 3; hour 2 is absent.
    following = next(row for row in rows if row.source_row == 6)
    assert target.lag_1 is None
    assert target.rolling_mean_3 == 5.5  # Mean of the two available prior slots: 0 and 11.
    assert target.rolling_mean_24 == 5.5
    assert following.lag_1 == 13
    assert following.rolling_mean_3 == 12  # Mean of 11 and 13; missing hour 2 is not a zero.


def test_station_route_series_isolation_and_same_timestamp_across_series() -> None:
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    records = [
        make_record(2, start, 1, "Central", "Red"),
        make_record(3, start + timedelta(hours=1), 2, "Central", "Red"),
        make_record(4, start + timedelta(hours=2), 3, "Central", "Red"),
        make_record(5, start + timedelta(hours=3), 4, "North", "Red"),
        make_record(6, start + timedelta(hours=3), 40, "Central", "Blue"),
    ]
    rows = generate_features(records, timezone_offset_minutes=0).records
    by_row = {row.source_row: row for row in rows}

    assert by_row[5].lag_1 is None
    assert by_row[6].lag_1 is None
    assert len({(row.station_id, row.route_id) for row in rows}) == 3


def test_no_future_leakage_and_deterministic_sorting() -> None:
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    records = [make_record(i + 2, start + timedelta(hours=i), i) for i in range(8)]
    first = generate_features(records, timezone_offset_minutes=0)
    permuted = generate_features(list(reversed(records)), timezone_offset_minutes=0)
    changed_future = [record if record.source_row < 7 else make_record(record.source_row, start + timedelta(hours=record.source_row - 2), 99999) for record in records]
    changed = generate_features(changed_future, timezone_offset_minutes=0)

    assert first.records == permuted.records
    assert [row.timestamp_utc for row in first.records] == sorted(row.timestamp_utc for row in first.records)
    assert first.records[:5] == changed.records[:5]


def test_schema_order_version_and_missing_history_summary_are_stable() -> None:
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    result = generate_features([make_record(2, start, 0), make_record(3, start + timedelta(hours=1), 5)])

    assert FEATURE_SCHEMA_VERSION == "v1"
    assert result.summary.feature_schema_version == "v1"
    assert result.summary.total_records == 2
    assert result.summary.series_count == 1
    assert list(result.summary.missing_counts()) == ["lag_1", "lag_24", "lag_168", "rolling_mean_3", "rolling_mean_24"]
    assert result.summary.missing_counts() == {"lag_1": 1, "lag_24": 2, "lag_168": 2, "rolling_mean_3": 1, "rolling_mean_24": 1}
    assert MODEL_FEATURE_ORDER == (
        "hour", "day_of_week", "is_weekend", "month", "station_id", "route_id",
        "lag_1", "lag_24", "lag_168", "rolling_mean_3", "rolling_mean_24",
    )
    assert "passenger_count" not in MODEL_FEATURE_ORDER


def test_feature_pipeline_rejects_invalid_canonical_records_and_duplicate_series_periods() -> None:
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    original = make_record(2, start, 1)
    duplicate = make_record(3, start, 2)
    with pytest.raises(ValueError, match="Duplicate canonical series period"):
        generate_features([original, duplicate])
    with pytest.raises(ValueError, match="passenger_count"):
        generate_features([make_record(2, start, -1)])
    with pytest.raises(ValueError, match="normalized to UTC"):
        generate_features([CanonicalDemandRecord(**{**asdict(original), "timestamp_utc": "2026-01-01T05:30:00+05:30"})])


def _typescript_parity_records() -> list[CanonicalDemandRecord]:
    start = datetime(2025, 7, 31, 17, 30, tzinfo=timezone.utc)
    records = [
        make_record(index + 2, start + timedelta(hours=index), 0 if index == 0 else index + 10, "Central", "Purple")
        for index in range(169) if index != 2
    ]
    for station, route, base_row, multiplier in (("North", "Purple", 1000, 1000), ("Central", "Blue", 2000, 2000)):
        for index in (0, 1, 2, 24, 25, 49, 168):
            records.append(make_record(base_row + index, start + timedelta(hours=index), multiplier + index, station, route))
    return records


def test_live_typescript_feature_parity_for_fixed_synthetic_records() -> None:
    node = shutil.which("node")
    repo_root = Path(__file__).resolve().parents[2]
    if not node or not (repo_root / "node_modules" / "tsx").exists():
        pytest.skip("Live parity requires the repository's Node.js and tsx development dependency.")

    records = _typescript_parity_records()
    python_result = generate_features(records, timezone_offset_minutes=330)
    payload = {
        "offset": 330,
        "records": [
            {
                "source_row": record.source_row,
                "timestamp_utc": record.timestamp_utc,
                "passenger_count": record.passenger_count,
                "station_id": record.station_id,
                "route_id": record.route_id,
            }
            for record in records
        ],
    }
    script = r'''
import { prepareDemandFeatures } from './src/services/historicalDemandPipeline.ts';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const payload = JSON.parse(input);
const records = payload.records.map((row) => ({
  recordId: `csv-row-${String(row.source_row).padStart(8, '0')}`,
  timestamp: row.timestamp_utc,
  passengerCount: row.passenger_count,
  stationId: row.station_id ?? undefined,
  routeId: row.route_id ?? undefined,
  dataSource: 'parity-fixture',
  dataProvenance: 'IMPORTED',
  dataQualityStatus: 'VALID',
  sourceRow: row.source_row,
  rawValues: {},
}));
const features = prepareDemandFeatures(records, undefined, payload.offset);
console.log(JSON.stringify(features.map((row) => ({
  timestamp_utc: row.timestamp,
  station_id: row.stationId ?? null,
  route_id: row.routeId ?? null,
  source_row: row.sourceRow,
  passenger_count: row.passengerCount,
  hour: row.hour,
  day_of_week: row.dayOfWeek,
  is_weekend: row.isWeekend,
  month: row.month,
  lag_1: row.lag1Demand,
  lag_24: row.lag24Demand,
  lag_168: row.lag168Demand,
  rolling_mean_3: row.rollingMean3h,
  rolling_mean_24: row.rollingMean24h,
}))));
'''
    completed = subprocess.run(
        [node, "--import", "tsx", "--input-type=module", "-e", script],
        cwd=repo_root,
        input=json.dumps(payload),
        text=True,
        capture_output=True,
        check=True,
        timeout=30,
    )
    typescript_rows = json.loads(completed.stdout)
    python_rows = {row.source_row: asdict(row) for row in python_result.records}
    typescript_by_row = {row["source_row"]: row for row in typescript_rows}
    assert python_rows == typescript_by_row
