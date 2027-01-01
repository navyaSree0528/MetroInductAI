"""Synthetic labelled unit fixtures for the Hyderabad evaluation mechanics only."""

from datetime import datetime, timedelta, timezone
import csv
import json
from pathlib import Path

import pytest

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.experiments.config import ExperimentConfig
from metroinduct_ml.experiments import runner as runner_module
from metroinduct_ml.experiments.runner import run_experiment
from metroinduct_ml.features.schema import FeatureRecord
from metroinduct_ml.hyderabad.evaluation import evaluate_hyderabad_partitions

CHECKS = {
    "source_provenance_verified": True,
    "quality_gate_passed": True,
    "chronological_boundaries_valid": True,
    "feature_schema_consistent": True,
    "model_artifact_compatible": True,
    "gtfs_identifiers_consistent": True,
    "predictions_finite": True,
    "predictions_nonnegative": True,
    "unseen_categories_reported": True,
    "missing_features_reported": True,
}


def _record(row: int, instant: datetime, station: str, actual: float) -> FeatureRecord:
    return FeatureRecord(
        timestamp_utc=instant.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        station_id=station, route_id="RED", source_row=row, passenger_count=actual,
        hour=(instant.hour + 5) % 24, day_of_week=instant.weekday(), is_weekend=instant.weekday() >= 5,
        month=instant.month, lag_1=actual - 1 if actual > 0 else 0,
        lag_24=actual - 2 if actual > 1 else 0, lag_168=actual - 3 if actual > 2 else 0,
        rolling_mean_3=actual, rolling_mean_24=actual,
    )


def _partitions():
    start = datetime(2026, 1, 5, 18, 30, tzinfo=timezone.utc)
    result = {}
    source_row = 2
    for name, day, values, predictions in (
        ("training", 0, (0.0, 20.0), (1.0, 19.0)),
        ("validation", 1, (10.0, 30.0), (9.0, 31.0)),
        ("test", 2, (0.0, 40.0), (2.0, 38.0)),
    ):
        moment = start + timedelta(days=day)
        records = (_record(source_row, moment, "MMTS-01", values[0]), _record(source_row + 1, moment, "MMTS-02", values[1]))
        result[name] = (records, predictions)
        source_row += 2
    return result


def test_split_metrics_compare_all_baselines_on_identical_rows_and_report_zero_mape_exclusion() -> None:
    report, rows = evaluate_hyderabad_partitions(_partitions(), validation_checks=CHECKS)
    test = report["partitions"]["test"]
    assert report["evaluation_status"] == "VALIDATED"
    assert test["common_comparison_row_count"] == 2
    assert set(test["predictors"]) == {"previous_hour", "previous_day_same_hour", "previous_week_same_hour", "xgboost"}
    assert test["predictors"]["xgboost"]["common_subset_metrics"]["mape_zero_target_exclusion_count"] == 1
    assert test["predictors"]["xgboost"]["common_subset_metrics"]["mape_evaluation_row_count"] == 1
    assert len(rows) == 6


def test_station_route_hour_and_same_timestamp_aggregation_are_reported() -> None:
    report, _ = evaluate_hyderabad_partitions(_partitions(), validation_checks=CHECKS)
    test = report["partitions"]["test"]
    assert set(test["stationwise"]) == {"MMTS-01", "MMTS-02"}
    assert set(test["routewise"]) == {"RED"}
    assert set(test["local_hour"]) == {"23"}
    aggregate = test["observed_station_series_aggregate_by_timestamp"]
    assert aggregate["metrics"]["xgboost"]["evaluation_row_count"] == 1
    assert "not guaranteed network-wide total" in aggregate["aggregation_semantics"]


def test_incomplete_baseline_history_is_excluded_from_shared_comparison() -> None:
    partitions = _partitions()
    test_records, test_predictions = partitions["test"]
    altered = list(test_records)
    altered[0] = FeatureRecord(**{**altered[0].__dict__, "lag_168": None})
    partitions["test"] = (tuple(altered), test_predictions)
    report, _ = evaluate_hyderabad_partitions(partitions, validation_checks=CHECKS)
    test = report["partitions"]["test"]
    assert test["predictors"]["previous_week_same_hour"]["unavailable_row_count"] == 1
    assert test["common_comparison_row_count"] == 1


def test_chronological_overlap_and_nonfinite_predictions_fail_closed() -> None:
    partitions = _partitions()
    train, _ = partitions["training"]
    validation, validation_predictions = partitions["validation"]
    # Reusing a later timestamp in training must not silently become a held-out comparison.
    partitions["training"] = ((train[0], FeatureRecord(**{**train[1].__dict__, "timestamp_utc": validation[0].timestamp_utc})), (1.0, 2.0))
    with pytest.raises(ValueError, match="strictly chronological"):
        evaluate_hyderabad_partitions(partitions, validation_checks=CHECKS)
    partitions = _partitions()
    records, _ = partitions["test"]
    partitions["test"] = (records, (float("nan"), 1.0))
    with pytest.raises(ValueError, match="non-finite"):
        evaluate_hyderabad_partitions(partitions, validation_checks=CHECKS)


def test_failed_validation_checks_never_mark_evaluation_validated() -> None:
    checks = {**CHECKS, "source_provenance_verified": False}
    report, _ = evaluate_hyderabad_partitions(_partitions(), validation_checks=checks)
    assert report["evaluation_status"] == "NEEDS_REVIEW"


def test_hyderabad_runner_writes_split_report_and_row_artifact_with_mocked_fitting(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    pytest.importorskip("numpy")

    class MockBooster:
        best_iteration = 2

        def num_boosted_rounds(self):
            return 3

        def predict(self, matrix, **_kwargs):
            import numpy as np
            return np.full(matrix.num_row(), 15.0, dtype="float32")

        def save_model(self, path):
            Path(path).write_text("labelled mock model used only by this unit test", encoding="utf-8")

        def get_score(self, importance_type="gain"):
            return {}

    monkeypatch.setattr(runner_module.xgboost, "train", lambda *_args, num_boost_round, **_kwargs: MockBooster())
    monkeypatch.setattr(runner_module, "evaluate_dataset_quality_gate", lambda _report: {
        "status": "QUALITY_CHECKS_PASSED", "reasons": [], "prototype_training_eligible": True,
        "minimum_coverage_percent": 80.0, "operational_use_eligible": False,
        "exploratory_analysis_eligible": True, "baseline_forecast_eligible": True,
    })
    source = tmp_path / "synthetic_unit_fixture.csv"
    start = datetime(2026, 1, 1)
    lines = ["Date,Hour,Station,Ridership,Route"]
    for offset in range(24 * 10):
        instant = start + timedelta(hours=offset)
        lines.append(f"{instant:%Y-%m-%d},{instant.hour},MMTS-01,{offset % 40},RED")
    source.write_text("\n".join(lines) + "\n", encoding="utf-8")
    result = run_experiment(
        source,
        DatasetColumnMapping(date="Date", hour="Hour", passenger_count="Ridership", station_id="Station", route_id="Route"),
        tmp_path / "hyderabad_runs",
        config=ExperimentConfig(xgboost_parameters={
            "objective": "reg:squarederror", "eval_metric": "rmse", "n_estimators": 3,
            "learning_rate": 0.1, "max_depth": 2, "min_child_weight": 1, "subsample": 1.0,
            "colsample_bytree": 1.0, "reg_lambda": 1.0, "tree_method": "hist", "random_state": 42,
            "n_jobs": 1, "early_stopping_rounds": 1,
        }),
        run_id_prefix="hyderabad_run_", training_mode="HYDERABAD_STATION_ENTRIES_EXPERIMENTAL",
        domain_metadata={
            "geography": "HYDERABAD", "transport_system": "HYDERABAD_MMTS", "data_provenance": "OBSERVED", "network_snapshot_system": "HYDERABAD_MMTS", "dataset_id": "synthetic-unit-fixture", "target_measurement": "STATION_ENTRIES",
            "source_verification_status": "VERIFIED", "verification_reference": "unit fixture only",
            "network_snapshot_reference": "test-snapshot", "canonical_station_ids": ["MMTS-01"], "canonical_route_ids": ["RED"],
        },
    )
    run_dir = Path(result["run_directory"])
    evaluation = json.loads((run_dir / "hyderabad_evaluation.json").read_text(encoding="utf-8"))
    assert result["report"]["experiment"]["training_mode"] == "HYDERABAD_STATION_ENTRIES_EXPERIMENTAL"
    assert evaluation["partitions"]["training"]["evaluation_role"] == "IN_SAMPLE_DIAGNOSTIC_ONLY"
    assert evaluation["partitions"]["validation"]["evaluation_role"] == "OUT_OF_SAMPLE_EARLY_STOPPING_SELECTION"
    assert evaluation["partitions"]["test"]["evaluation_role"] == "HELD_OUT_FINAL_MODEL_EVALUATION"
    assert evaluation["evaluation_status"] == "NEEDS_REVIEW"  # wrapper must independently reload/validate saved artifact
    with (run_dir / "evaluation_rows.csv").open("r", encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    assert {row["split"] for row in rows} == {"training", "validation", "test"}
    assert all(row["shared_comparison_row"] in {"True", "False"} for row in rows)
