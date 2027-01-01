"""Internal record and report contracts for CSV validation."""

from dataclasses import dataclass, field
from typing import Literal


@dataclass(frozen=True)
class CanonicalDemandRecord:
    source_row: int
    timestamp_utc: str
    passenger_count: float
    station_id: str | None
    route_id: str | None
    data_source: str | None
    raw_timestamp: str
    raw_date: str
    raw_hour: str
    raw_values: dict[str, str]
    suspicious: bool = False
    statistical_outlier: bool = False
    sudden_change: bool = False
    station_statistical_outlier: bool = False
    station_mad_deviation: bool = False
    station_suspicious: bool = False
    anomaly_reasons: tuple[str, ...] = ()
    anomaly_evidence: str = "NOT_EVALUATED"


@dataclass(frozen=True)
class RejectedDemandRow:
    source_row: int
    reasons: tuple[str, ...]
    raw_values: dict[str, str]


@dataclass(frozen=True)
class CsvDocument:
    headers: tuple[str, ...]
    rows: tuple[tuple[str, ...], ...]


@dataclass
class DatasetValidationReport:
    dataset_id: str
    dataset_name: str | None
    validation_status: Literal["VALID", "INVALID", "NEEDS_REVIEW"]
    total_rows_read: int
    accepted_rows: int
    rejected_rows: int
    duplicate_count: int
    missing_passenger_counts: int
    invalid_passenger_counts: int
    missing_timestamps: int
    invalid_timestamps: int
    unexpected_interval_rows: int
    missing_station_identifiers: int
    suspicious_count: int
    statistical_outlier_count: int
    sudden_change_count: int
    date_range_start: str | None
    date_range_end: str | None
    timezone_offset_minutes: int
    sampling_interval_minutes: int
    station_count: int
    route_count: int
    observed_periods: int
    expected_periods: int
    observed_hourly_coverage_percent: float
    missing_hourly_intervals: int
    missing_interval_samples: list[str]
    completeness_percent: float
    outlier_method: str
    validation_warnings: list[str] = field(default_factory=list)
    validation_errors: list[str] = field(default_factory=list)
    accepted_sample: list[dict[str, object]] = field(default_factory=list)
    rejected_sample: list[dict[str, object]] = field(default_factory=list)
    legacy_global_suspicious_count: int = 0
    station_aware_statistical_outlier_count: int = 0
    station_aware_mad_deviation_count: int = 0
    station_aware_suspicious_count: int = 0
    insufficient_station_history_count: int = 0
    validation_scope: str = "input_dataset"
    threshold_set_id: str | None = None
    anomaly_threshold_parameters: dict[str, object] = field(default_factory=dict)
    missingness_classification: str = "UNKNOWN_UNRESOLVED"
    seasonal_evidence_status: str = "WEEKLY_PATTERN_ONLY_ANNUAL_UNASSESSED"
    stations_with_eight_weeks_of_observations: int = 0


class CsvInputError(ValueError):
    """CSV cannot be parsed into an unambiguous header and row table."""


class CsvRowLimitError(ValueError):
    """CSV exceeds the configured number of data rows."""
