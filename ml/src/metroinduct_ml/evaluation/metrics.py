"""Reusable regression metrics and exact shared-row predictor comparisons."""

import math
from typing import Sequence

from metroinduct_ml.evaluation.schema import (
    EvaluationPrediction,
    EvaluationResult,
    RegressionMetrics,
    SharedEvaluationComparison,
)


def compute_metrics(observations: Sequence[tuple[float, float]]) -> RegressionMetrics:
    """Calculate passenger-count errors; WAPE/MAPE values are percentages.

    Each pair is (actual, predicted). MAPE excludes zero actuals, and WAPE is
    unavailable when the total absolute actual demand is zero. No rounding is
    performed here.
    """
    if not observations:
        return RegressionMetrics(0, None, None, None, None, 0, 0)
    errors: list[float] = []
    absolute_errors: list[float] = []
    actuals: list[float] = []
    for actual, predicted in observations:
        if not math.isfinite(actual) or actual < 0:
            raise ValueError("Actual passenger demand must be finite and nonnegative.")
        if not math.isfinite(predicted):
            raise ValueError("Predicted passenger demand must be finite.")
        actuals.append(actual)
        error = predicted - actual
        errors.append(error)
        absolute_errors.append(abs(error))
    row_count = len(observations)
    mae = math.fsum(absolute_errors) / row_count
    rmse = math.sqrt(math.fsum(error * error for error in errors) / row_count)
    actual_total = math.fsum(abs(actual) for actual in actuals)
    wape = math.fsum(absolute_errors) / actual_total * 100 if actual_total else None
    non_zero_pairs = [(actual, predicted) for actual, predicted in observations if actual != 0]
    mape = (
        math.fsum(abs(predicted - actual) / abs(actual) * 100 for actual, predicted in non_zero_pairs) / len(non_zero_pairs)
        if non_zero_pairs else None
    )
    return RegressionMetrics(
        evaluation_row_count=row_count,
        mae=mae,
        rmse=rmse,
        wape_percent=wape,
        mape_percent=mape,
        mape_zero_target_exclusion_count=row_count - len(non_zero_pairs),
        mape_evaluation_row_count=len(non_zero_pairs),
    )


def compare_shared_predictions(
    left: EvaluationResult,
    right: EvaluationResult,
) -> SharedEvaluationComparison:
    """Compare predictors only on identical source rows with both predictions."""
    left_rows = {row.source_row: row for row in left.predictions}
    right_rows = {row.source_row: row for row in right.predictions}
    if len(left_rows) != len(left.predictions) or len(right_rows) != len(right.predictions):
        raise ValueError("Each evaluation result must contain at most one prediction row per source_row.")
    if left_rows.keys() != right_rows.keys():
        raise ValueError("Predictors must be evaluated against the same target source rows before comparison.")
    for source_row in left_rows:
        a, b = left_rows[source_row], right_rows[source_row]
        if (a.timestamp_utc, a.station_id, a.route_id, a.actual) != (b.timestamp_utc, b.station_id, b.route_id, b.actual):
            raise ValueError(f"Predictor target metadata differs for source row {source_row}.")

    shared = [
        source_row for source_row in sorted(left_rows)
        if left_rows[source_row].prediction is not None and right_rows[source_row].prediction is not None
    ]
    left_only = sum(left_rows[row].prediction is not None and right_rows[row].prediction is None for row in left_rows)
    right_only = sum(left_rows[row].prediction is None and right_rows[row].prediction is not None for row in left_rows)
    neither = sum(left_rows[row].prediction is None and right_rows[row].prediction is None for row in left_rows)
    left_metrics = compute_metrics([(left_rows[row].actual, left_rows[row].prediction) for row in shared])  # type: ignore[arg-type]
    right_metrics = compute_metrics([(right_rows[row].actual, right_rows[row].prediction) for row in shared])  # type: ignore[arg-type]
    warnings = ("No common rows had predictions from both predictors.",) if not shared else ()
    return SharedEvaluationComparison(
        left_predictor_name=left.summary.predictor_name,
        right_predictor_name=right.summary.predictor_name,
        shared_evaluation_row_count=len(shared),
        shared_source_rows=tuple(shared),
        left_metrics=left_metrics,
        right_metrics=right_metrics,
        left_unavailable_prediction_count=left.summary.skipped_prediction_count,
        right_unavailable_prediction_count=right.summary.skipped_prediction_count,
        left_only_prediction_count=left_only,
        right_only_prediction_count=right_only,
        neither_prediction_count=neither,
        warnings=warnings,
    )
