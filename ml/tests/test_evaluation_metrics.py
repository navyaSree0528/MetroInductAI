from dataclasses import asdict

import pytest

from metroinduct_ml.evaluation.metrics import compare_shared_predictions, compute_metrics
from metroinduct_ml.evaluation.schema import EvaluationPrediction, EvaluationResult, EvaluationSummary, RegressionMetrics


def test_metrics_match_manual_passenger_count_calculations() -> None:
    metrics = compute_metrics([(10, 8), (20, 25), (0, 1)])
    assert metrics.evaluation_row_count == 3
    assert metrics.mae == pytest.approx(8 / 3)
    assert metrics.rmse == pytest.approx(10 ** 0.5)
    assert metrics.wape_percent == pytest.approx(8 / 30 * 100)
    assert metrics.mape_percent == pytest.approx(22.5)
    assert metrics.mape_zero_target_exclusion_count == 1
    assert metrics.mape_evaluation_row_count == 2


def test_zero_total_demand_makes_wape_unavailable_and_mape_excludes_all_zero_rows() -> None:
    metrics = compute_metrics([(0, 0), (0, 12)])
    assert metrics.mae == 6
    assert metrics.rmse == pytest.approx((144 / 2) ** 0.5)
    assert metrics.wape_percent is None
    assert metrics.mape_percent is None
    assert metrics.mape_zero_target_exclusion_count == 2
    assert metrics.mape_evaluation_row_count == 0


def test_empty_evaluation_subset_has_unavailable_metrics() -> None:
    metrics = compute_metrics([])
    assert metrics == RegressionMetrics(0, None, None, None, None, 0, 0)


def prediction(source_row: int, actual: float, predicted: float | None, timestamp: str | None = None) -> EvaluationPrediction:
    return EvaluationPrediction(source_row, timestamp or f"2026-01-01T{source_row:02d}:00:00.000Z", "A", "R", actual, predicted, 1, None if predicted is not None else "NO_MATCHING_HISTORY")


def result(name: str, rows: list[EvaluationPrediction]) -> EvaluationResult:
    available = [row for row in rows if row.prediction is not None]
    metrics = compute_metrics([(row.actual, row.prediction) for row in available])  # type: ignore[arg-type]
    skipped = [row for row in rows if row.prediction is None]
    summary = EvaluationSummary(
        name, len(rows), len(available), len(skipped), metrics,
        min((row.timestamp_utc for row in rows), default=None),
        max((row.timestamp_utc for row in rows), default=None), 1,
    )
    return EvaluationResult(tuple(rows), summary)


def test_shared_subset_uses_exact_same_target_rows_and_reports_availability() -> None:
    left = result("left", [prediction(2, 10, 11), prediction(3, 20, 22), prediction(4, 30, None)])
    right = result("right", [prediction(2, 10, 9), prediction(3, 20, None), prediction(4, 30, 35)])
    comparison = compare_shared_predictions(left, right)

    assert comparison.shared_source_rows == (2,)
    assert comparison.shared_evaluation_row_count == 1
    assert comparison.left_metrics.mae == 1
    assert comparison.right_metrics.mae == 1
    assert comparison.left_only_prediction_count == 1
    assert comparison.right_only_prediction_count == 1
    assert comparison.neither_prediction_count == 0
    assert comparison.left_unavailable_prediction_count == 1
    assert comparison.right_unavailable_prediction_count == 1


def test_shared_subset_rejects_different_targets_or_duplicate_row_keys() -> None:
    with pytest.raises(ValueError, match="same target source rows"):
        compare_shared_predictions(result("left", [prediction(1, 10, 10)]), result("right", [prediction(2, 10, 10)]))
    duplicated = result("duplicate", [prediction(1, 10, 10), prediction(1, 10, 12)])
    with pytest.raises(ValueError, match="at most one prediction row"):
        compare_shared_predictions(duplicated, result("right", [prediction(1, 10, 10)]))


def test_shared_subset_requires_matching_target_metadata() -> None:
    left = result("left", [prediction(1, 10, 10)])
    right = result("right", [EvaluationPrediction(1, "2026-01-01T01:00:00.000Z", "A", "OTHER", 10, 10)])
    with pytest.raises(ValueError, match="metadata differs"):
        compare_shared_predictions(left, right)
