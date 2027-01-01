"""Train-only one-hot encoding for station and route identifiers."""

from dataclasses import dataclass
import math
from typing import Sequence

import numpy as np

from metroinduct_ml.features.schema import FeatureRecord, InferenceFeatureRecord

NUMERIC_FEATURES = (
    "hour", "day_of_week", "is_weekend", "month", "lag_1", "lag_24", "lag_168",
    "rolling_mean_3", "rolling_mean_24",
)
@dataclass(frozen=True)
class EncodedFeatures:
    matrix: np.ndarray
    feature_names: tuple[str, ...]
    unknown_category_rows: int
    missing_feature_counts: dict[str, int]
    rows_with_missing_features: int


@dataclass(frozen=True)
class TrainingCategoryEncoder:
    """One-hot vocabulary learned from training rows only; unknowns become all-zero columns."""

    station_categories: tuple[str | None, ...]
    route_categories: tuple[str | None, ...]

    @classmethod
    def fit(cls, records: Sequence[FeatureRecord]) -> "TrainingCategoryEncoder":
        if not records:
            raise ValueError("Cannot fit category vocabularies without training records.")
        return cls(
            station_categories=tuple(sorted({row.station_id for row in records}, key=lambda value: (value is not None, value or ""))),
            route_categories=tuple(sorted({row.route_id for row in records}, key=lambda value: (value is not None, value or ""))),
        )

    @property
    def feature_names(self) -> tuple[str, ...]:
        names = [*NUMERIC_FEATURES]
        for field, categories in (("station_id", self.station_categories), ("route_id", self.route_categories)):
            names.extend(f"{field}__category_{index}" for index, _ in enumerate(categories))
        return tuple(names)

    def transform(self, records: Sequence[FeatureRecord | InferenceFeatureRecord]) -> EncodedFeatures:
        feature_names = self.feature_names
        station_positions = {value: index for index, value in enumerate(self.station_categories)}
        route_positions = {value: index for index, value in enumerate(self.route_categories)}
        station_offset = len(NUMERIC_FEATURES)
        route_offset = station_offset + len(self.station_categories)
        matrix = np.zeros((len(records), len(feature_names)), dtype=np.float32)
        missing_counts = {name: 0 for name in NUMERIC_FEATURES}
        rows_with_missing = 0
        unknown_rows = 0

        for row_index, record in enumerate(records):
            numeric_values = (
                float(record.hour), float(record.day_of_week), float(record.is_weekend), float(record.month),
                record.lag_1, record.lag_24, record.lag_168, record.rolling_mean_3, record.rolling_mean_24,
            )
            row_has_missing = False
            for column_index, (name, value) in enumerate(zip(NUMERIC_FEATURES, numeric_values)):
                if value is None:
                    matrix[row_index, column_index] = np.nan
                    missing_counts[name] += 1
                    row_has_missing = True
                else:
                    if not math.isfinite(value):
                        raise ValueError(f"Feature {name} is non-finite at source row {record.source_row}.")
                    matrix[row_index, column_index] = value

            unknown = False
            station_position = station_positions.get(record.station_id)
            if station_position is None:
                unknown = True
            else:
                matrix[row_index, station_offset + station_position] = 1.0
            route_position = route_positions.get(record.route_id)
            if route_position is None:
                unknown = True
            else:
                matrix[row_index, route_offset + route_position] = 1.0
            unknown_rows += int(unknown)
            rows_with_missing += int(row_has_missing)

        return EncodedFeatures(matrix, feature_names, unknown_rows, missing_counts, rows_with_missing)
