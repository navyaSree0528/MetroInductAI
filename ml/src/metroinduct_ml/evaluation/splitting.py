"""Leakage-safe chronological splitting that keeps timestamp groups intact."""

from datetime import datetime, timezone
import math
from typing import Sequence

from metroinduct_ml.features.schema import FeatureRecord
from metroinduct_ml.evaluation.schema import (
    ChronologicalSplitResult,
    SplitMetadata,
    SplitPartMetadata,
)

DEFAULT_TRAIN_PROPORTION = 0.7
DEFAULT_VALIDATION_PROPORTION = 0.15
DEFAULT_TEST_PROPORTION = 0.15


def _instant(record: FeatureRecord) -> datetime:
    try:
        value = datetime.fromisoformat(record.timestamp_utc.replace("Z", "+00:00"))
    except (AttributeError, ValueError) as error:
        raise ValueError(f"Invalid canonical timestamp for source row {record.source_row}.") from error
    if value.utcoffset() is None or value.utcoffset() != timezone.utc.utcoffset(value):
        raise ValueError(f"Timestamp for source row {record.source_row} must be normalized to UTC.")
    return value.astimezone(timezone.utc)


def _canonical_timestamp(instant: datetime) -> str:
    return instant.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _validate_proportions(train: float, validation: float, test: float) -> None:
    proportions = (train, validation, test)
    if any(not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or value <= 0 for value in proportions):
        raise ValueError("Train, validation, and test proportions must be finite positive numbers.")
    if abs(sum(proportions) - 1.0) > 1e-9:
        raise ValueError("Train, validation, and test proportions must sum to 1.")


def split_chronologically(
    records: Sequence[FeatureRecord],
    *,
    train_proportion: float = DEFAULT_TRAIN_PROPORTION,
    validation_proportion: float = DEFAULT_VALIDATION_PROPORTION,
    test_proportion: float = DEFAULT_TEST_PROPORTION,
) -> ChronologicalSplitResult:
    """Split ordered unique-time groups using TypeScript's floor-boundary rule.

    For N unique timestamps, the first boundary is max(1, floor(N * train));
    the second is max(first + 1, floor(N * (train + validation))). If this
    leaves an empty partition, a clear ValueError is raised.
    """
    _validate_proportions(train_proportion, validation_proportion, test_proportion)
    grouped: dict[datetime, list[FeatureRecord]] = {}
    for record in records:
        instant = _instant(record)
        grouped.setdefault(instant, []).append(record)
    timestamps = sorted(grouped)
    unique_count = len(timestamps)
    if unique_count < 3:
        raise ValueError(
            f"At least 3 unique timestamps are required for train/validation/test; received {unique_count}."
        )

    train_end = max(1, math.floor(unique_count * train_proportion))
    validation_end = max(train_end + 1, math.floor(unique_count * (train_proportion + validation_proportion)))
    if validation_end >= unique_count:
        raise ValueError(
            f"Split proportions leave an empty validation or test partition for {unique_count} unique timestamps. "
            "Use more timestamps or adjust the proportions."
        )

    def flatten(selected: Sequence[datetime]) -> tuple[FeatureRecord, ...]:
        # Preserve timestamp-group chronology; only make rows within one instant deterministic.
        return tuple(
            row
            for instant in selected
            for row in sorted(grouped[instant], key=lambda item: (item.source_row, item.station_id or "", item.route_id or ""))
        )

    train_times = timestamps[:train_end]
    validation_times = timestamps[train_end:validation_end]
    test_times = timestamps[validation_end:]
    train_rows, validation_rows, test_rows = map(flatten, (train_times, validation_times, test_times))
    total_rows = len(records)

    def part(rows: tuple[FeatureRecord, ...], periods: Sequence[datetime]) -> SplitPartMetadata:
        return SplitPartMetadata(
            row_count=len(rows),
            unique_timestamp_count=len(periods),
            start_timestamp=_canonical_timestamp(periods[0]) if periods else None,
            end_timestamp=_canonical_timestamp(periods[-1]) if periods else None,
            actual_row_proportion=len(rows) / total_rows if total_rows else 0.0,
            actual_timestamp_proportion=len(periods) / unique_count if unique_count else 0.0,
        )

    metadata = SplitMetadata(
        total_row_count=total_rows,
        total_unique_timestamp_count=unique_count,
        requested_train_proportion=float(train_proportion),
        requested_validation_proportion=float(validation_proportion),
        requested_test_proportion=float(test_proportion),
        train=part(train_rows, train_times),
        validation=part(validation_rows, validation_times),
        test=part(test_rows, test_times),
    )
    return ChronologicalSplitResult(train_rows, validation_rows, test_rows, metadata)
