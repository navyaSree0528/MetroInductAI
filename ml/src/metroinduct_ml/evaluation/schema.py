"""Result contracts for chronological splits and predictor evaluation."""

from dataclasses import dataclass, field

from metroinduct_ml.features.schema import FeatureRecord


@dataclass(frozen=True)
class SplitPartMetadata:
    row_count: int
    unique_timestamp_count: int
    start_timestamp: str | None
    end_timestamp: str | None
    actual_row_proportion: float
    actual_timestamp_proportion: float


@dataclass(frozen=True)
class SplitMetadata:
    total_row_count: int
    total_unique_timestamp_count: int
    requested_train_proportion: float
    requested_validation_proportion: float
    requested_test_proportion: float
    train: SplitPartMetadata
    validation: SplitPartMetadata
    test: SplitPartMetadata


@dataclass(frozen=True)
class ChronologicalSplitResult:
    train: tuple[FeatureRecord, ...]
    validation: tuple[FeatureRecord, ...]
    test: tuple[FeatureRecord, ...]
    metadata: SplitMetadata


@dataclass(frozen=True)
class RegressionMetrics:
    evaluation_row_count: int
    mae: float | None
    rmse: float | None
    wape_percent: float | None
    mape_percent: float | None
    mape_zero_target_exclusion_count: int
    mape_evaluation_row_count: int


@dataclass(frozen=True)
class EvaluationPrediction:
    source_row: int
    timestamp_utc: str
    station_id: str | None
    route_id: str | None
    actual: float
    prediction: float | None
    training_samples_for_pattern: int = 0
    skip_reason: str | None = None


@dataclass(frozen=True)
class EvaluationSummary:
    predictor_name: str
    evaluation_row_count: int
    prediction_row_count: int
    skipped_prediction_count: int
    metrics: RegressionMetrics
    timestamp_start: str | None
    timestamp_end: str | None
    series_count: int
    skipped_by_reason: dict[str, int] = field(default_factory=dict)
    warnings: tuple[str, ...] = ()


@dataclass(frozen=True)
class EvaluationResult:
    predictions: tuple[EvaluationPrediction, ...]
    summary: EvaluationSummary


@dataclass(frozen=True)
class SharedEvaluationComparison:
    left_predictor_name: str
    right_predictor_name: str
    shared_evaluation_row_count: int
    shared_source_rows: tuple[int, ...]
    left_metrics: RegressionMetrics
    right_metrics: RegressionMetrics
    left_unavailable_prediction_count: int
    right_unavailable_prediction_count: int
    left_only_prediction_count: int
    right_only_prediction_count: int
    neither_prediction_count: int
    warnings: tuple[str, ...] = ()
