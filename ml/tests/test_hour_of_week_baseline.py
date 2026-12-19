from datetime import datetime, timedelta, timezone

import pytest

from metroinduct_ml.evaluation.baseline import (
    evaluate_hour_of_week_baseline,
    fit_hour_of_week_baseline,
    predict_hour_of_week_baseline,
)
from metroinduct_ml.features.pipeline import generate_features
from metroinduct_ml.data.contracts import CanonicalDemandRecord


def record(source_row: int, instant: datetime, actual: float, station: str | None = "A", route: str | None = "R"):
    return CanonicalDemandRecord(
        source_row=source_row,
        timestamp_utc=instant.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        passenger_count=actual,
        station_id=station,
        route_id=route,
        data_source=None,
        raw_timestamp="",
        raw_date="",
        raw_hour="",
        raw_values={},
    )


def feature_rows(rows):
    return generate_features(rows, timezone_offset_minutes=330).records


def test_baseline_uses_station_and_route_specific_local_weekday_hour_mean() -> None:
    # 2026-01-05 and 2026-01-12 are Mondays; UTC 03:30 is local 09:00.
    first = datetime(2026, 1, 5, 3, 30, tzinfo=timezone.utc)
    history = feature_rows([
        record(2, first, 300, "A", "Purple"),
        record(3, first + timedelta(days=7), 340, "A", "Purple"),
        record(4, first, 900, "A", "Green"),
        record(5, first, 700, "B", "Purple"),
        record(6, first, 0, "C", "Purple"),
    ])
    targets = feature_rows([
        record(7, first + timedelta(days=14), 320, "A", "Purple"),
        record(8, first + timedelta(days=14), 800, "A", "Green"),
        record(9, first + timedelta(days=14), 500, "B", "Purple"),
        record(10, first + timedelta(days=14), 0, "C", "Purple"),
    ])
    model = fit_hour_of_week_baseline(history)
    predictions = predict_hour_of_week_baseline(model, targets)
    assert [row.prediction for row in predictions] == [320, 900, 700, 0]
    assert [row.training_samples_for_pattern for row in predictions] == [2, 1, 1, 1]


def test_missing_bucket_and_missing_identity_are_explicitly_handled() -> None:
    history_time = datetime(2026, 1, 5, 3, 30, tzinfo=timezone.utc)
    target_time = datetime(2026, 1, 6, 3, 30, tzinfo=timezone.utc)
    history = feature_rows([record(2, history_time, 10, None, None)])
    targets = feature_rows([
        record(3, target_time, 12, None, None),
        record(4, target_time, 0, "unseen", None),
    ])
    result = evaluate_hour_of_week_baseline(history, targets)
    assert [(row.prediction, row.skip_reason) for row in result.predictions] == [
        (None, "NO_MATCHING_HISTORY"), (None, "NO_MATCHING_HISTORY")
    ]
    assert result.summary.evaluation_row_count == 2
    assert result.summary.prediction_row_count == 0
    assert result.summary.skipped_prediction_count == 2
    assert result.summary.skipped_by_reason == {"NO_MATCHING_HISTORY": 2}
    assert result.summary.series_count == 2
    assert result.summary.metrics.mae is None


def test_baseline_fits_only_explicit_history_and_accepts_train_plus_validation() -> None:
    base = datetime(2026, 1, 5, 3, 30, tzinfo=timezone.utc)
    train = feature_rows([record(2, base, 10)])
    validation = feature_rows([record(3, base + timedelta(days=7), 30)])
    target = feature_rows([record(4, base + timedelta(days=14), 999)])

    train_only = fit_hour_of_week_baseline(train)
    train_and_validation = fit_hour_of_week_baseline(train + validation)
    assert predict_hour_of_week_baseline(train_only, target)[0].prediction == 10
    assert predict_hour_of_week_baseline(train_and_validation, target)[0].prediction == 20
    # Evaluation targets are never added implicitly to the fit data.
    result = evaluate_hour_of_week_baseline(train + validation, target)
    assert result.predictions[0].prediction == 20
    assert result.predictions[0].actual == 999
    with pytest.raises(ValueError, match="strictly before"):
        predict_hour_of_week_baseline(train_and_validation, validation)


def test_local_timezone_changes_hour_of_week_bucket_and_invalid_offset_is_rejected() -> None:
    instant = datetime(2026, 1, 5, 3, 30, tzinfo=timezone.utc)
    history = feature_rows([record(2, instant, 50)])
    target = feature_rows([record(3, instant + timedelta(days=7), 60)])
    assert predict_hour_of_week_baseline(fit_hour_of_week_baseline(history, 330), target)[0].prediction == 50
    # With fit and target interpreted under the same fixed offset, the weekly bucket matches.
    assert predict_hour_of_week_baseline(fit_hour_of_week_baseline(history, 0), target)[0].prediction == 50
    with pytest.raises(ValueError, match="timezone"):
        fit_hour_of_week_baseline([], 900)


def test_bucket_uses_local_weekday_and_hour_after_timezone_conversion() -> None:
    # Sunday 20:30 UTC is Monday 02:00 at UTC+05:30.
    instant = datetime(2026, 1, 4, 20, 30, tzinfo=timezone.utc)
    model = fit_hour_of_week_baseline(feature_rows([record(2, instant, 5)]), 330)
    assert model.pattern_means == {("A", "R", 1, 2): 5}
