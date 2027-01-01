"""Leakage-aware Hyderabad evaluation and descriptive error breakdowns."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
import math
from typing import Mapping, Sequence

from metroinduct_ml.evaluation.metrics import compute_metrics
from metroinduct_ml.features.schema import FeatureRecord

BASELINE_FEATURES = {
    "previous_hour": "lag_1",
    "previous_day_same_hour": "lag_24",
    "previous_week_same_hour": "lag_168",
}
SPLIT_ORDER = ("training", "validation", "test")


def _value(record: FeatureRecord, feature: str) -> float | None:
    result = getattr(record, feature)
    if result is None:
        return None
    value = float(result)
    if not math.isfinite(value) or value < 0:
        raise ValueError(f"{feature} is invalid at source row {record.source_row}.")
    return value


def _metric_payload(pairs: Sequence[tuple[float, float]]) -> dict[str, object]:
    metrics = compute_metrics(pairs)
    return {
        "evaluation_row_count": metrics.evaluation_row_count,
        "mae": metrics.mae,
        "rmse": metrics.rmse,
        "wape_percent": metrics.wape_percent,
        "mape_percent": metrics.mape_percent,
        "mape_zero_target_exclusion_count": metrics.mape_zero_target_exclusion_count,
        "mape_evaluation_row_count": metrics.mape_evaluation_row_count,
    }


def _relative_improvement(baseline: dict[str, object], xgboost_metrics: dict[str, object]) -> dict[str, object]:
    result: dict[str, object] = {}
    for metric in ("mae", "rmse", "wape_percent", "mape_percent"):
        base = baseline.get(metric)
        model = xgboost_metrics.get(metric)
        if isinstance(base, (int, float)) and isinstance(model, (int, float)) and base != 0:
            result[metric] = {
                "xgboost_minus_baseline": model - base,
                "percent_improvement_positive_is_better": (base - model) / abs(base) * 100,
            }
        else:
            result[metric] = {"xgboost_minus_baseline": None, "percent_improvement_positive_is_better": None}
    return result


def _group_metrics(
    selected_indices: Sequence[int],
    records: Sequence[FeatureRecord],
    predictions: Mapping[str, Sequence[float | None]],
) -> dict[str, object]:
    model_metrics: dict[str, object] = {}
    for name, values in predictions.items():
        pairs = [(records[index].passenger_count, values[index]) for index in selected_indices if values[index] is not None]
        model_metrics[name] = _metric_payload([(actual, float(predicted)) for actual, predicted in pairs])
    return {"sample_count": len(selected_indices), "models": model_metrics}


def evaluate_hyderabad_partitions(
    partitions: Mapping[str, tuple[Sequence[FeatureRecord], Sequence[float]]],
    *,
    validation_checks: Mapping[str, bool],
) -> tuple[dict[str, object], list[dict[str, object]]]:
    """Compare XGBoost with three exact-lag baselines for all chronological splits.

    Training predictions should be marked in-sample by the caller; validation
    predictions should come from the train-only early-stopping model; test
    predictions should come from the final train+validation model. All grouped
    comparisons use the same rows where XGBoost and every baseline are defined.
    """
    if tuple(partitions.keys()) != SPLIT_ORDER:
        raise ValueError("Hyderabad evaluation partitions must be ordered training, validation, test.")
    if not partitions["training"][0] or not partitions["validation"][0] or not partitions["test"][0]:
        raise ValueError("Training, validation, and held-out test partitions must each contain rows.")
    required_checks = {
        "source_provenance_verified", "quality_gate_passed", "chronological_boundaries_valid",
        "feature_schema_consistent", "model_artifact_compatible", "gtfs_identifiers_consistent",
        "predictions_finite", "predictions_nonnegative", "unseen_categories_reported", "missing_features_reported",
    }
    if set(validation_checks) != required_checks or any(type(value) is not bool for value in validation_checks.values()):
        raise ValueError("Evaluation validation checks are incomplete or malformed.")

    def timestamp(record: FeatureRecord) -> datetime:
        parsed = datetime.fromisoformat(record.timestamp_utc.replace("Z", "+00:00"))
        if parsed.utcoffset() is None or parsed.utcoffset() != timezone.utc.utcoffset(parsed):
            raise ValueError("Evaluation records require UTC-normalized canonical timestamps.")
        return parsed.astimezone(timezone.utc)

    split_ranges = [(min(timestamp(row) for row in partitions[name][0]), max(timestamp(row) for row in partitions[name][0])) for name in SPLIT_ORDER]
    if not (split_ranges[0][1] < split_ranges[1][0] and split_ranges[1][1] < split_ranges[2][0]):
        raise ValueError("Evaluation partitions overlap or are not strictly chronological.")
    seen_source_rows: set[int] = set()
    for name in SPLIT_ORDER:
        current_rows = {record.source_row for record in partitions[name][0]}
        if len(current_rows) != len(partitions[name][0]) or seen_source_rows & current_rows:
            raise ValueError("Evaluation source rows must be unique within and across chronological partitions.")
        seen_source_rows.update(current_rows)

    split_values: dict[str, object] = {}
    prediction_rows: list[dict[str, object]] = []
    for split_name, (records_seq, model_seq) in partitions.items():
        records = tuple(records_seq)
        model_predictions = tuple(float(value) for value in model_seq)
        if len(records) != len(model_predictions):
            raise ValueError(f"{split_name} prediction count does not match its target rows.")
        if any(not math.isfinite(value) for value in model_predictions):
            raise ValueError(f"{split_name} contains a non-finite XGBoost prediction.")
        negative_prediction_count = sum(value < 0 for value in model_predictions)
        baseline_values: dict[str, tuple[float | None, ...]] = {
            name: tuple(_value(record, feature) for record in records)
            for name, feature in BASELINE_FEATURES.items()
        }
        predictors: dict[str, tuple[float | None, ...]] = {
            **baseline_values,
            "xgboost": model_predictions,
        }
        shared = [index for index in range(len(records)) if all(values[index] is not None for values in predictors.values())]
        predictor_report: dict[str, object] = {}
        for name, values in predictors.items():
            available = [(records[index].passenger_count, float(value)) for index, value in enumerate(values) if value is not None]
            all_metrics = _metric_payload(available)
            common_metrics = _metric_payload([(records[index].passenger_count, float(values[index])) for index in shared])
            predictor_report[name] = {
                "available_row_count": len(available),
                "unavailable_row_count": len(records) - len(available),
                "available_row_metrics": all_metrics,
                "common_subset_metrics": common_metrics,
            }
        xgb_common = predictor_report["xgboost"]["common_subset_metrics"]
        comparisons = {
            name: _relative_improvement(report["common_subset_metrics"], xgb_common)
            for name, report in predictor_report.items() if name != "xgboost"
        }

        station_groups: dict[str, list[int]] = defaultdict(list)
        route_groups: dict[str, list[int]] = defaultdict(list)
        hour_groups: dict[str, list[int]] = defaultdict(list)
        for index in shared:
            record = records[index]
            station_groups[record.station_id or "UNSPECIFIED"].append(index)
            if record.route_id:
                route_groups[record.route_id].append(index)
            hour_groups[str(record.hour)].append(index)
        stationwise = {key: _group_metrics(indices, records, predictors) for key, indices in sorted(station_groups.items())}
        routewise = {key: _group_metrics(indices, records, predictors) for key, indices in sorted(route_groups.items())}
        hourly = {key: _group_metrics(indices, records, predictors) for key, indices in sorted(hour_groups.items(), key=lambda entry: int(entry[0]))}

        timestamps: dict[str, list[int]] = defaultdict(list)
        for index in shared:
            timestamps[records[index].timestamp_utc].append(index)
        aggregate_pairs: dict[str, list[tuple[float, float]]] = {name: [] for name in predictors}
        for indices in timestamps.values():
            actual_total = math.fsum(records[index].passenger_count for index in indices)
            for name, values in predictors.items():
                predicted_total = math.fsum(float(values[index]) for index in indices if values[index] is not None)
                aggregate_pairs[name].append((actual_total, predicted_total))
        aggregate_metrics = {name: _metric_payload(pairs) for name, pairs in aggregate_pairs.items()}

        for index, record in enumerate(records):
            row: dict[str, object] = {
                "split": split_name, "source_row": record.source_row, "timestamp_utc": record.timestamp_utc,
                "local_hour": record.hour, "station_id": record.station_id, "route_id": record.route_id,
                "actual_station_entries": record.passenger_count,
                "xgboost_predicted_station_entries": model_predictions[index],
            }
            row.update({f"{name}_prediction": values[index] for name, values in baseline_values.items()})
            row["shared_comparison_row"] = index in shared
            prediction_rows.append(row)

        split_values[split_name] = {
            "evaluation_role": {
                "training": "IN_SAMPLE_DIAGNOSTIC_ONLY",
                "validation": "OUT_OF_SAMPLE_EARLY_STOPPING_SELECTION",
                "test": "HELD_OUT_FINAL_MODEL_EVALUATION",
            }[split_name],
            "target_row_count": len(records),
            "negative_xgboost_prediction_count": negative_prediction_count,
            "common_comparison_row_count": len(shared),
            "common_comparison_excluded_row_count": len(records) - len(shared),
            "predictors": predictor_report,
            "xgboost_improvement_vs_baselines": comparisons,
            "stationwise": stationwise,
            "routewise": routewise,
            "local_hour": hourly,
            "observed_station_series_aggregate_by_timestamp": {
                "aggregation_semantics": "sum of observed station/route series represented by common rows at each timestamp; not guaranteed network-wide total",
                "metrics": aggregate_metrics,
            },
        }

    all_checks_passed = all(validation_checks.values())
    report = {
        "evaluation_status": "VALIDATED" if all_checks_passed else "NEEDS_REVIEW",
        "target_measurement": "STATION_ENTRIES",
        "target_unit": "passenger entries per canonical station/route series per hour",
        "forecast_horizon": "one hour ahead per station/route series; no recursion",
        "metric_definitions": {
            "mae": "mean absolute error on available actual/prediction pairs",
            "rmse": "root mean squared error on available actual/prediction pairs",
            "wape_percent": "sum absolute error / sum absolute actual * 100; unavailable for zero total actual",
            "mape_percent": "mean absolute percentage error on nonzero actuals only; zero actual exclusions are reported",
            "comparison": "Baseline/XGBoost differences are calculated on the exact shared row subset per split.",
        },
        "baseline_configuration": {
            "previous_hour": "exact one-hour lag from observations available before the target timestamp",
            "previous_day_same_hour": "exact 24-hour lag from observations available before the target timestamp",
            "previous_week_same_hour": "exact 168-hour lag from observations available before the target timestamp",
            "missing_lag_behavior": "Unavailable; not filled or interpolated.",
        },
        "validation_checks": dict(validation_checks),
        "partitions": split_values,
        "limitations": [
            "Training split scores are in-sample diagnostics; validation scores use the train-only model for early stopping; test scores use the final model trained on train plus validation.",
            "Grouped station, route, hour, and timestamp-aggregate results describe only recorded station-entry series and do not imply onboard loads or complete network totals.",
            "This evaluation does not establish operational suitability or connect forecasts to train allocation.",
        ],
    }
    return report, prediction_rows
