"""Station/route-specific chronological hour-of-week mean baseline."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
import math
from typing import Sequence

from metroinduct_ml.evaluation.metrics import compute_metrics
from metroinduct_ml.evaluation.schema import (
    EvaluationPrediction,
    EvaluationResult,
    EvaluationSummary,
)
from metroinduct_ml.features.calendar import calendar_features
from metroinduct_ml.features.lags import series_key
from metroinduct_ml.features.schema import FeatureRecord

PatternKey = tuple[str | None, str | None, int, int]


@dataclass(frozen=True)
class HourOfWeekBaselineModel:
    pattern_means: dict[PatternKey, float]
    pattern_sample_counts: dict[PatternKey, int]
    fit_record_count: int
    fit_through: str | None
    timezone_offset_minutes: int


def _parse_instant(record: FeatureRecord) -> datetime:
    try:
        parsed = datetime.fromisoformat(record.timestamp_utc.replace("Z", "+00:00"))
    except (AttributeError, ValueError) as error:
        raise ValueError(f"Invalid canonical timestamp for source row {record.source_row}.") from error
    if parsed.utcoffset() is None or parsed.utcoffset() != timezone.utc.utcoffset(parsed):
        raise ValueError(f"Timestamp for source row {record.source_row} must be normalized to UTC.")
    if not math.isfinite(record.passenger_count) or record.passenger_count < 0:
        raise ValueError(f"Invalid actual passenger target for source row {record.source_row}.")
    return parsed.astimezone(timezone.utc)


def _pattern(record: FeatureRecord, offset: int) -> PatternKey:
    hour, weekday, _, _ = calendar_features(record.timestamp_utc, offset)
    identity = series_key(record)
    return identity[0], identity[1], weekday, hour


def fit_hour_of_week_baseline(
    history_records: Sequence[FeatureRecord],
    timezone_offset_minutes: int = 330,
) -> HourOfWeekBaselineModel:
    """Fit means from only the supplied historical records; zero counts are included."""
    if type(timezone_offset_minutes) is not int or abs(timezone_offset_minutes) > 14 * 60:
        raise ValueError("timezone_offset_minutes must be a whole-minute UTC offset within 14 hours.")
    grouped: dict[PatternKey, list[float]] = defaultdict(list)
    ordered = sorted(history_records, key=lambda record: (_parse_instant(record), record.source_row))
    for record in ordered:
        grouped[_pattern(record, timezone_offset_minutes)].append(record.passenger_count)
    means = {key: sum(values) / len(values) for key, values in grouped.items()}
    counts = {key: len(values) for key, values in grouped.items()}
    fit_through = ordered[-1].timestamp_utc if ordered else None
    return HourOfWeekBaselineModel(
        pattern_means=means,
        pattern_sample_counts=counts,
        fit_record_count=len(ordered),
        fit_through=fit_through,
        timezone_offset_minutes=timezone_offset_minutes,
    )


def predict_hour_of_week_baseline(
    model: HourOfWeekBaselineModel,
    target_records: Sequence[FeatureRecord],
) -> tuple[EvaluationPrediction, ...]:
    """Predict each target or retain it with an explicit unavailable reason."""
    ordered_targets = sorted(target_records, key=lambda record: (_parse_instant(record), record.source_row))
    if model.fit_through is not None and ordered_targets:
        fit_end = datetime.fromisoformat(model.fit_through.replace("Z", "+00:00"))
        first_target = _parse_instant(ordered_targets[0])
        if fit_end >= first_target:
            raise ValueError("Baseline history must end strictly before the earliest evaluation target.")
    predictions: list[EvaluationPrediction] = []
    for target in ordered_targets:
        key = _pattern(target, model.timezone_offset_minutes)
        predicted = model.pattern_means.get(key)
        predictions.append(EvaluationPrediction(
            source_row=target.source_row,
            timestamp_utc=target.timestamp_utc,
            station_id=target.station_id,
            route_id=target.route_id,
            actual=target.passenger_count,
            prediction=predicted,
            training_samples_for_pattern=model.pattern_sample_counts.get(key, 0),
            skip_reason=None if predicted is not None else "NO_MATCHING_HISTORY",
        ))
    return tuple(predictions)


def summarize_predictions(
    predictor_name: str,
    predictions: Sequence[EvaluationPrediction],
) -> EvaluationSummary:
    """Summarize every target row while calculating metrics on available predictions."""
    available = [row for row in predictions if row.prediction is not None]
    skipped = [row for row in predictions if row.prediction is None]
    reasons: dict[str, int] = defaultdict(int)
    for row in skipped:
        reasons[row.skip_reason or "PREDICTION_UNAVAILABLE"] += 1
    metrics = compute_metrics([(row.actual, row.prediction) for row in available])  # type: ignore[arg-type]
    ordered_times = sorted(row.timestamp_utc for row in predictions)
    warnings: list[str] = []
    if skipped:
        warnings.append(f"{len(skipped)} target row(s) had no prediction; metrics use only rows with available predictions.")
    if not available:
        warnings.append("No predictions were available; evaluation metrics are unavailable.")
    return EvaluationSummary(
        predictor_name=predictor_name,
        evaluation_row_count=len(predictions),
        prediction_row_count=len(available),
        skipped_prediction_count=len(skipped),
        metrics=metrics,
        timestamp_start=ordered_times[0] if ordered_times else None,
        timestamp_end=ordered_times[-1] if ordered_times else None,
        series_count=len({(row.station_id, row.route_id) for row in predictions}),
        skipped_by_reason=dict(reasons),
        warnings=tuple(warnings),
    )


def evaluate_hour_of_week_baseline(
    history_records: Sequence[FeatureRecord],
    target_records: Sequence[FeatureRecord],
    timezone_offset_minutes: int = 330,
    predictor_name: str = "hour_of_week_mean",
) -> EvaluationResult:
    """Fit on supplied history (normally train + validation), then evaluate targets."""
    model = fit_hour_of_week_baseline(history_records, timezone_offset_minutes)
    predictions = predict_hour_of_week_baseline(model, target_records)
    return EvaluationResult(predictions, summarize_predictions(predictor_name, predictions))
