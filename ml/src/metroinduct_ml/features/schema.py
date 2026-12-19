"""Stable feature schema and output record types for schema v1."""

from dataclasses import dataclass

FEATURE_SCHEMA_VERSION = "v1"
TARGET_COLUMN = "passenger_count"
CALENDAR_FEATURE_ORDER = ("hour", "day_of_week", "is_weekend", "month")
SERIES_IDENTITY_ORDER = ("station_id", "route_id")
LAG_FEATURE_ORDER = ("lag_1", "lag_24", "lag_168")
ROLLING_FEATURE_ORDER = ("rolling_mean_3", "rolling_mean_24")
MODEL_FEATURE_ORDER = (
    *CALENDAR_FEATURE_ORDER,
    *SERIES_IDENTITY_ORDER,
    *LAG_FEATURE_ORDER,
    *ROLLING_FEATURE_ORDER,
)


@dataclass(frozen=True)
class FeatureRecord:
    """Feature-enriched observation; passenger_count is the target, not an input feature."""

    timestamp_utc: str
    station_id: str | None
    route_id: str | None
    source_row: int
    passenger_count: float
    hour: int
    day_of_week: int
    is_weekend: bool
    month: int
    lag_1: float | None
    lag_24: float | None
    lag_168: float | None
    rolling_mean_3: float | None
    rolling_mean_24: float | None


@dataclass(frozen=True)
class InferenceFeatureRecord:
    """Schema-v1 model inputs for a future target; intentionally has no passenger target."""

    timestamp_utc: str
    station_id: str | None
    route_id: str | None
    source_row: int
    hour: int
    day_of_week: int
    is_weekend: bool
    month: int
    lag_1: float | None
    lag_24: float | None
    lag_168: float | None
    rolling_mean_3: float | None
    rolling_mean_24: float | None


@dataclass(frozen=True)
class FeatureSummary:
    feature_schema_version: str
    total_records: int
    series_count: int
    missing_lag_1: int
    missing_lag_24: int
    missing_lag_168: int
    missing_rolling_mean_3: int
    missing_rolling_mean_24: int

    def missing_counts(self) -> dict[str, int]:
        """Return missing feature counts in the stable schema order."""
        return {
            "lag_1": self.missing_lag_1,
            "lag_24": self.missing_lag_24,
            "lag_168": self.missing_lag_168,
            "rolling_mean_3": self.missing_rolling_mean_3,
            "rolling_mean_24": self.missing_rolling_mean_24,
        }
