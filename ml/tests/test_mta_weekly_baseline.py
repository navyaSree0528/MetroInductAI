from datetime import date, datetime, timedelta

import pytest

from metroinduct_ml.evaluation.mta_baseline import (
    MtaObservation,
    LocalTimeError,
    MtaTimezoneMap,
    SPLITS,
    build_experiment_report,
    evaluate_mta_weekly_baseline,
    parse_mta_observation,
)


def observation(station: str, local: str, count: float) -> MtaObservation:
    return parse_mta_observation({
        "transit_timestamp": local,
        "station_complex_id": station,
        "passenger_count": count,
    }, MtaTimezoneMap({datetime.fromisoformat(local): -300}, frozenset(), frozenset()))


def timezone_map_for(rows: list[MtaObservation], *, nonexistent: set[datetime] | None = None) -> MtaTimezoneMap:
    times = {row.local_timestamp for row in rows}
    times.update(row.local_timestamp - timedelta(days=7) for row in rows)
    invalid = nonexistent or set()
    return MtaTimezoneMap({value: -300 for value in times if value not in invalid}, frozenset(), frozenset(invalid))


def evaluate(rows: list[MtaObservation], **kwargs):
    return evaluate_mta_weekly_baseline(rows, timezone_map=timezone_map_for(rows), **kwargs)


def test_exact_previous_week_local_hour_reference() -> None:
    rows = [observation("101", "2024-01-01T08:00:00.000", 12), observation("101", "2024-01-08T08:00:00.000", 18)]
    result = evaluate(rows, splits=(("test", date(2024, 1, 8), date(2024, 1, 8)),))
    split = result["test"]
    assert split["eligible_forecasts"] == 1
    assert split["excluded_forecasts"] == 0
    assert split["metrics"]["mae"] == 6


def test_future_observations_are_never_used() -> None:
    rows = [observation("101", "2024-01-08T08:00:00", 18)]
    result = evaluate(rows, splits=(("test", date(2024, 1, 8), date(2024, 1, 8)),))
    assert result["test"]["eligible_forecasts"] == 0
    assert result["test"]["excluded_by_reason"] == {"NO_PREVIOUS_WEEK_OBSERVATION": 1}


def test_missing_reference_is_excluded_without_zero_filling() -> None:
    rows = [observation("101", "2024-01-08T08:00:00", 18)]
    result = evaluate(rows, splits=(("test", date(2024, 1, 8), date(2024, 1, 8)),))
    assert result["test"]["eligible_forecasts"] == 0
    assert result["test"]["excluded_forecasts"] == 1


def test_explicit_zero_reference_is_a_valid_prediction() -> None:
    rows = [observation("101", "2024-01-01T08:00:00", 0), observation("101", "2024-01-08T08:00:00", 3)]
    result = evaluate(rows, splits=(("test", date(2024, 1, 8), date(2024, 1, 8)),))
    assert result["test"]["eligible_forecasts"] == 1
    assert result["test"]["metrics"]["mape_zero_target_exclusion_count"] == 0
    assert result["test"]["metrics"]["mae"] == 3


def test_station_complexes_are_never_mixed() -> None:
    rows = [
        observation("A", "2024-01-01T08:00:00", 0), observation("A", "2024-01-08T08:00:00", 10),
        observation("B", "2024-01-01T08:00:00", 100), observation("B", "2024-01-08T08:00:00", 80),
    ]
    result = evaluate(rows, splits=(("test", date(2024, 1, 8), date(2024, 1, 8)),))
    split = result["test"]
    assert split["eligible_station_count"] == 2
    assert split["per_station"]["A"]["metrics"]["mae"] == 10
    assert split["per_station"]["B"]["metrics"]["mae"] == 20


def test_weekday_weekend_and_local_hour_groups_are_reported() -> None:
    rows = [
        observation("A", "2024-01-01T08:00:00", 1), observation("A", "2024-01-08T08:00:00", 2),
        observation("A", "2024-01-06T09:00:00", 1), observation("A", "2024-01-13T09:00:00", 3),
    ]
    result = evaluate(rows, splits=(("test", date(2024, 1, 8), date(2024, 1, 13)),))
    split = result["test"]
    assert set(split["weekday_weekend"]) == {"weekday", "weekend"}
    assert split["local_hour_of_day"]["08"]["eligible_forecasts"] == 1
    assert split["local_hour_of_day"]["09"]["eligible_forecasts"] == 1


def test_timezone_aware_repeated_local_hours_remain_distinct_instants() -> None:
    daylight = parse_mta_observation({"transit_timestamp": "2024-11-03T01:00:00-04:00", "station_complex_id": "A", "passenger_count": 2})
    standard = parse_mta_observation({"transit_timestamp": "2024-11-03T01:00:00-05:00", "station_complex_id": "A", "passenger_count": 3})
    assert daylight.local_timestamp == standard.local_timestamp
    assert daylight.timestamp_utc != standard.timestamp_utc
    assert len({(row.station_id, row.timestamp_utc) for row in (daylight, standard)}) == 2


def test_repeated_hour_targets_score_as_two_distinct_forecasts() -> None:
    history = parse_mta_observation({
        "transit_timestamp": "2024-10-27T01:00:00-04:00",
        "station_complex_id": "A",
        "passenger_count": 2,
    })
    first_fold = parse_mta_observation({
        "transit_timestamp": "2024-11-03T01:00:00-04:00",
        "station_complex_id": "A",
        "passenger_count": 3,
    })
    second_fold = parse_mta_observation({
        "transit_timestamp": "2024-11-03T01:00:00-05:00",
        "station_complex_id": "A",
        "passenger_count": 6,
    })
    reference_map = MtaTimezoneMap(
        {datetime.fromisoformat("2024-10-27T01:00:00"): -240},
        frozenset(),
        frozenset(),
    )
    result = evaluate_mta_weekly_baseline(
        [history, first_fold, second_fold],
        timezone_map=reference_map,
        splits=(("test", date(2024, 11, 3), date(2024, 11, 3)),),
    )
    assert result["test"]["eligible_forecasts"] == 2
    assert result["test"]["metrics"]["mae"] == 2.5


def test_timezone_free_ambiguous_and_nonexistent_local_hours_are_rejected() -> None:
    ambiguous = datetime.fromisoformat("2024-11-03T01:00:00")
    with pytest.raises(LocalTimeError, match="AMBIGUOUS_LOCAL_TIME"):
        parse_mta_observation(
            {"transit_timestamp": ambiguous.isoformat(), "station_complex_id": "A", "passenger_count": 1},
            MtaTimezoneMap({}, frozenset({ambiguous}), frozenset()),
        )
    nonexistent = datetime.fromisoformat("2024-03-10T02:00:00")
    with pytest.raises(LocalTimeError, match="NONEXISTENT_LOCAL_TIME"):
        parse_mta_observation(
            {"transit_timestamp": nonexistent.isoformat(), "station_complex_id": "A", "passenger_count": 1},
            MtaTimezoneMap({}, frozenset(), frozenset({nonexistent})),
        )


def test_fixed_splits_are_contiguous_and_non_overlapping() -> None:
    assert SPLITS == (
        ("train", date(2024, 1, 1), date(2024, 4, 30)),
        ("validation", date(2024, 5, 1), date(2024, 6, 30)),
        ("test", date(2024, 7, 1), date(2024, 8, 31)),
    )


def test_metrics_zero_safe_and_repeatable_with_same_input() -> None:
    rows = [observation("A", "2024-01-01T08:00:00", 0), observation("A", "2024-01-08T08:00:00", 0)]
    first = evaluate(rows, splits=(("test", date(2024, 1, 8), date(2024, 1, 8)),))
    second = evaluate(rows, splits=(("test", date(2024, 1, 8), date(2024, 1, 8)),))
    metrics = first["test"]["metrics"]
    assert first == second
    assert metrics["mae"] == 0
    assert metrics["wape_percent"] is None
    assert metrics["mape_percent"] is None
    assert metrics["mape_zero_target_exclusion_count"] == 1


def test_spring_forward_reference_is_counted_as_nonexistent_not_zero() -> None:
    rows = [observation("A", "2024-03-17T02:00:00", 4)]
    missing_reference = datetime.fromisoformat("2024-03-10T02:00:00")
    result = evaluate_mta_weekly_baseline(
        rows,
        timezone_map=timezone_map_for(rows, nonexistent={missing_reference}),
        splits=(("test", date(2024, 3, 17), date(2024, 3, 17)),),
    )
    assert result["test"]["excluded_by_reason"] == {"REFERENCE_NONEXISTENT_LOCAL_TIME": 1}

