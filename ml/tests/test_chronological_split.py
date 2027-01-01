from dataclasses import replace
from datetime import datetime, timedelta, timezone

import pytest

from metroinduct_ml.evaluation.splitting import split_chronologically
from metroinduct_ml.features.pipeline import generate_features
from metroinduct_ml.data.contracts import CanonicalDemandRecord


def make_record(source_row: int, instant: datetime, station: str, route: str | None = None):
    return CanonicalDemandRecord(
        source_row=source_row,
        timestamp_utc=instant.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        passenger_count=float(source_row), station_id=station, route_id=route, data_source=None,
        raw_timestamp="", raw_date="", raw_hour="", raw_values={},
    )


def features_for_periods(periods: int, stations_per_period: int = 2):
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    records = [
        make_record(period * 10 + station + 2, start + timedelta(hours=period), f"Station-{station}")
        for period in range(periods)
        for station in range(stations_per_period)
    ]
    return generate_features(records, timezone_offset_minutes=0).records


def test_shared_timestamps_stay_in_one_split_and_parts_are_strictly_chronological() -> None:
    records = features_for_periods(20, stations_per_period=3)
    split = split_chronologically(records, train_proportion=0.5, validation_proportion=0.25, test_proportion=0.25)

    assert split.metadata.total_row_count == 60
    assert split.metadata.total_unique_timestamp_count == 20
    assert [split.metadata.train.unique_timestamp_count, split.metadata.validation.unique_timestamp_count, split.metadata.test.unique_timestamp_count] == [10, 5, 5]
    assert [split.metadata.train.row_count, split.metadata.validation.row_count, split.metadata.test.row_count] == [30, 15, 15]
    assert split.train[-1].timestamp_utc < split.validation[0].timestamp_utc
    assert split.validation[-1].timestamp_utc < split.test[0].timestamp_utc
    labels = {}
    for part_name, rows in (("train", split.train), ("validation", split.validation), ("test", split.test)):
        for row in rows:
            labels.setdefault(row.timestamp_utc, set()).add(part_name)
    assert all(len(partitions) == 1 for partitions in labels.values())
    assert split.train[0] is records[0]


def test_default_split_rounding_matches_typescript_floor_boundaries_and_reports_actual_ratios() -> None:
    split = split_chronologically(features_for_periods(20))
    assert [split.metadata.train.unique_timestamp_count, split.metadata.validation.unique_timestamp_count, split.metadata.test.unique_timestamp_count] == [14, 3, 3]
    assert split.metadata.train.actual_timestamp_proportion == pytest.approx(0.7)
    assert split.metadata.validation.actual_timestamp_proportion == pytest.approx(0.15)
    assert split.metadata.test.actual_timestamp_proportion == pytest.approx(0.15)
    assert split.metadata.train.actual_row_proportion == pytest.approx(0.7)
    assert split.metadata.train.start_timestamp == features_for_periods(20)[0].timestamp_utc


def test_uneven_group_sizes_report_actual_record_proportions() -> None:
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    records = []
    source_row = 2
    for period, group_size in enumerate((1, 1, 1, 1, 4, 5, 5, 2)):
        for station in range(group_size):
            records.append(make_record(source_row, start + timedelta(hours=period), f"S{station}"))
            source_row += 1
    split = split_chronologically(generate_features(records, 0).records)
    assert split.metadata.total_row_count == 20
    assert split.metadata.total_unique_timestamp_count == 8
    assert split.metadata.train.actual_timestamp_proportion == pytest.approx(0.625)
    assert split.metadata.train.actual_row_proportion == pytest.approx(0.4)


@pytest.mark.parametrize("fractions", [
    (0.7, 0.2, 0.2), (0, 0.5, 0.5), (-0.1, 0.6, 0.5), (float("nan"), 0.5, 0.5),
])
def test_split_rejects_invalid_proportions(fractions) -> None:
    with pytest.raises(ValueError, match="proportion"):
        split_chronologically(features_for_periods(10), train_proportion=fractions[0], validation_proportion=fractions[1], test_proportion=fractions[2])


def test_small_data_requires_three_unique_times_and_nonempty_partitions() -> None:
    with pytest.raises(ValueError, match="At least 3 unique timestamps"):
        split_chronologically(features_for_periods(2))
    with pytest.raises(ValueError, match="leave an empty"):
        split_chronologically(features_for_periods(3))
    split = split_chronologically(features_for_periods(3), train_proportion=0.34, validation_proportion=0.33, test_proportion=0.33)
    assert [split.metadata.train.unique_timestamp_count, split.metadata.validation.unique_timestamp_count, split.metadata.test.unique_timestamp_count] == [1, 1, 1]


def test_split_is_deterministic_and_keeps_original_rows() -> None:
    records = features_for_periods(12)
    forward = split_chronologically(records)
    backward = split_chronologically(list(reversed(records)))
    assert forward == backward
    assert {row.source_row for row in forward.train + forward.validation + forward.test} == {row.source_row for row in records}


def test_split_output_remains_chronological_when_source_rows_are_not_time_ordered() -> None:
    records = features_for_periods(12)
    scrambled = [replace(row, source_row=10_000 - row.source_row) for row in reversed(records)]
    split = split_chronologically(scrambled)
    for rows in (split.train, split.validation, split.test):
        assert [row.timestamp_utc for row in rows] == sorted(row.timestamp_utc for row in rows)
