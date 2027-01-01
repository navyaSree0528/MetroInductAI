"""Typed API contracts for future dataset, training, and forecast endpoints.

These models validate request/response shapes only; they do not perform ML work.
"""

from datetime import datetime
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator


class ApiModel(BaseModel):
    """Base schema with strict field names and useful generated API docs."""

    model_config = ConfigDict(extra="forbid")


class DatasetColumnMapping(ApiModel):
    timestamp: str | None = Field(default=None, min_length=1)
    date: str | None = Field(default=None, min_length=1)
    hour: str | None = Field(default=None, min_length=1)
    passenger_count: str = Field(min_length=1)
    station_id: str | None = Field(default=None, min_length=1)
    route_id: str | None = Field(default=None, min_length=1)
    data_source: str | None = Field(default=None, min_length=1)
    station_level: bool = True

    @model_validator(mode="after")
    def require_timestamp_or_date_and_hour(self) -> "DatasetColumnMapping":
        if self.timestamp is None and (self.date is None or self.hour is None):
            raise ValueError("Provide a timestamp column or both date and hour columns.")
        return self


class DatasetValidationRequest(ApiModel):
    """Reference to a future uploaded or already registered CSV dataset."""

    dataset_id: str | None = Field(default=None, min_length=1)
    upload_ref: str | None = Field(default=None, min_length=1)
    timezone_offset_minutes: int = Field(default=330, ge=-840, le=840)
    column_mapping: DatasetColumnMapping

    @model_validator(mode="after")
    def require_exactly_one_dataset_reference(self) -> "DatasetValidationRequest":
        if (self.dataset_id is None) == (self.upload_ref is None):
            raise ValueError("Provide exactly one of dataset_id or upload_ref.")
        return self


class AcceptedRowSample(ApiModel):
    source_row: int = Field(ge=2)
    timestamp_utc: str
    passenger_count: float = Field(ge=0)
    station_id: str | None = None
    route_id: str | None = None
    data_source: str | None = None
    suspicious: bool = False
    legacy_suspicious: bool = False
    station_suspicious: bool = False
    station_statistical_outlier: bool = False
    station_mad_deviation: bool = False
    anomaly_reasons: list[str] = Field(default_factory=list)
    anomaly_evidence: str = "NOT_EVALUATED"
    raw_values: dict[str, str]


class RejectedRowSample(ApiModel):
    source_row: int = Field(ge=2)
    reasons: list[str]
    raw_values: dict[str, str]


class DatasetValidationReport(ApiModel):
    dataset_name: str | None = None
    total_rows_read: int = Field(ge=0)
    accepted_rows: int = Field(ge=0)
    rejected_rows: int = Field(ge=0)
    duplicate_count: int = Field(ge=0)
    missing_passenger_counts: int = Field(ge=0)
    invalid_passenger_counts: int = Field(ge=0)
    missing_timestamps: int = Field(ge=0)
    invalid_timestamps: int = Field(ge=0)
    unexpected_interval_rows: int = Field(ge=0)
    missing_station_identifiers: int = Field(ge=0)
    suspicious_count: int = Field(ge=0)
    statistical_outlier_count: int = Field(ge=0)
    sudden_change_count: int = Field(ge=0)
    date_range_start: str | None = None
    date_range_end: str | None = None
    timezone_offset_minutes: int = Field(ge=-840, le=840)
    sampling_interval_minutes: int = Field(gt=0)
    station_count: int = Field(ge=0)
    route_count: int = Field(ge=0)
    observed_periods: int = Field(ge=0)
    expected_periods: int = Field(ge=0)
    observed_hourly_coverage_percent: float = Field(ge=0, le=100)
    missing_hourly_intervals: int = Field(ge=0)
    missing_interval_samples: list[str] = Field(default_factory=list)
    completeness_percent: float = Field(ge=0, le=100)
    outlier_method: str
    validation_warnings: list[str] = Field(default_factory=list)
    validation_errors: list[str] = Field(default_factory=list)
    accepted_sample: list[AcceptedRowSample] = Field(default_factory=list, max_length=10)
    rejected_sample: list[RejectedRowSample] = Field(default_factory=list, max_length=10)
    legacy_global_suspicious_count: int = Field(default=0, ge=0)
    station_aware_statistical_outlier_count: int = Field(default=0, ge=0)
    station_aware_mad_deviation_count: int = Field(default=0, ge=0)
    station_aware_suspicious_count: int = Field(default=0, ge=0)
    insufficient_station_history_count: int = Field(default=0, ge=0)
    validation_scope: str = "input_dataset"
    threshold_set_id: str | None = None
    anomaly_threshold_parameters: dict[str, object] = Field(default_factory=dict)
    missingness_classification: str = "UNKNOWN_UNRESOLVED"
    seasonal_evidence_status: str = "WEEKLY_PATTERN_ONLY_ANNUAL_UNASSESSED"
    stations_with_eight_weeks_of_observations: int = Field(default=0, ge=0)


class DatasetQualityGate(ApiModel):
    """Quality review outcome; passing does not establish forecast or operational readiness."""

    status: Literal["BLOCKED", "NEEDS_REVIEW", "QUALITY_CHECKS_PASSED"] = "NEEDS_REVIEW"
    minimum_coverage_percent: float = Field(default=80.0, ge=0, le=100)
    reasons: list[str] = Field(default_factory=lambda: ["Quality-gate metadata was not supplied; readiness is not established."])
    operational_use_eligible: Literal[False] = False
    exploratory_analysis_eligible: bool = False
    baseline_forecast_eligible: bool = False
    prototype_training_eligible: bool = False


class DatasetValidationResponse(ApiModel):
    dataset_id: str = Field(min_length=1)
    dataset_status: Literal["VALID", "INVALID", "NEEDS_REVIEW"]
    quality_gate: DatasetQualityGate = Field(default_factory=DatasetQualityGate)
    report: DatasetValidationReport


class ForecastRunSource(ApiModel):
    source_filename: str = Field(min_length=1)
    source_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    dataset_designation: str = Field(min_length=1)
    dataset_identity_verified_by_pipeline: Literal[False] = False
    validation_status: Literal["VALID", "INVALID", "NEEDS_REVIEW"]
    quality_gate: DatasetQualityGate
    total_rows_read: int = Field(ge=0)
    accepted_rows: int = Field(ge=0)
    rejected_rows: int = Field(ge=0)
    missing_passenger_counts: int = Field(ge=0)
    observed_hourly_coverage_percent: float = Field(ge=0, le=100)
    missing_hourly_intervals: int = Field(ge=0)
    suspicious_count: int = Field(ge=0)
    timezone_offset_minutes: int = Field(ge=-840, le=840)
    validation_warnings: list[str] = Field(default_factory=list)


class ForecastRunModel(ApiModel):
    run_id: str = Field(min_length=1)
    artifact: str = Field(min_length=1)
    feature_schema_version: str = Field(min_length=1)
    timezone_offset_minutes: int = Field(ge=-840, le=840)


class ForecastRegressionMetrics(ApiModel):
    evaluation_row_count: int = Field(ge=0)
    mae: float | None = Field(ge=0)
    rmse: float | None = Field(ge=0)
    wape_percent: float | None = Field(ge=0)
    mape_percent: float | None = Field(ge=0)
    mape_zero_target_exclusion_count: int = Field(ge=0)
    mape_evaluation_row_count: int = Field(ge=0)


class ForecastModelEvaluation(ApiModel):
    """Saved chronological test metrics for the model's training dataset."""

    model_run_id: str = Field(min_length=1)
    source_filename: str = Field(min_length=1)
    source_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    source_validation_status: Literal["VALID", "NEEDS_REVIEW"]
    feature_schema_version: str = Field(min_length=1)
    test_period_start_timestamp_utc: str = Field(min_length=1)
    test_period_end_timestamp_utc: str = Field(min_length=1)
    test_unique_timestamp_count: int = Field(ge=1)
    test_row_count: int = Field(ge=1)
    same_rows_for_both_predictors: Literal[True] = True
    baseline_method: Literal["station_route_specific_hour_of_week_mean"]
    baseline_metrics: ForecastRegressionMetrics
    xgboost_metrics: ForecastRegressionMetrics
    actual_prediction_pairs_included: Literal[False] = False


class ForecastSeriesResult(ApiModel):
    station_id: str = Field(min_length=1)
    route_id: str | None = None
    latest_observed_timestamp_utc: str = Field(min_length=1)
    predicted_timestamp_utc: str = Field(min_length=1)
    predicted_passenger_entries: float = Field(ge=0)


class ForecastRunResponse(ApiModel):
    status: Literal["FORECASTED", "FORECASTED_NEEDS_REVIEW", "NO_PREDICTIONS"]
    prediction_run_id: str = Field(min_length=1)
    run_created_at_utc: str = Field(min_length=1)
    source: ForecastRunSource
    model: ForecastRunModel
    model_evaluation: ForecastModelEvaluation | None = None
    prediction_scope: Literal["single next-hour prediction per station/route series; no recursion"]
    demand_measure: Literal["PREDICTED_PASSENGER_ENTRIES_PER_STATION_ROUTE_SERIES_PER_HOUR"]
    demand_scope: Literal["STATION_ROUTE_SERIES"]
    series_discovered: int = Field(ge=0)
    series_predicted: int = Field(ge=0)
    series_skipped: int = Field(ge=0)
    forecasts: list[ForecastSeriesResult] = Field(default_factory=list, max_length=10)
    forecasts_truncated: bool = False
    warnings: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


class ChronologicalSplit(ApiModel):
    """Positive chronological split fractions that must add up to one."""

    train: float = Field(gt=0, le=1)
    validation: float = Field(gt=0, le=1)
    test: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def fractions_sum_to_one(self) -> "ChronologicalSplit":
        if abs(self.train + self.validation + self.test - 1.0) > 1e-9:
            raise ValueError("Train, validation, and test fractions must sum to 1.")
        return self


class TrainingRequest(ApiModel):
    dataset_id: str = Field(min_length=1)
    feature_schema_version: str = Field(min_length=1)
    target: str = Field(min_length=1)
    split: ChronologicalSplit
    timezone_offset_minutes: int = Field(ge=-840, le=840)


class TrainingJobResponse(ApiModel):
    job_id: str = Field(min_length=1)
    dataset_id: str = Field(min_length=1)
    status: Literal["QUEUED", "RUNNING", "SUCCEEDED", "FAILED"]
    model_version: str | None = None
    message: str | None = None


class ForecastRequest(ApiModel):
    model_version: str = Field(min_length=1)
    forecast_timestamp: AwareDatetime
    horizon_hours: int = Field(default=1, ge=1, le=168)
    station_ids: list[str] = Field(min_length=1)


class StationForecast(ApiModel):
    station_id: str = Field(min_length=1)
    predicted_passengers: float = Field(ge=0)


class ForecastResponse(ApiModel):
    model_version: str = Field(min_length=1)
    forecast_timestamp: AwareDatetime
    station_forecasts: list[StationForecast]
    aggregate_predicted_demand: float = Field(ge=0)
    warnings: list[str] = Field(default_factory=list)
