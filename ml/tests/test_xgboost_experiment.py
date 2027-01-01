from datetime import datetime, timedelta, timezone
import json
from pathlib import Path

import pytest
pytest.importorskip("numpy", reason="Install ml[experiment] to run model experiment tests")
pytest.importorskip("xgboost", reason="Install ml[experiment] to run model experiment tests")
import numpy as np

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.experiments.config import ExperimentConfig
from metroinduct_ml.experiments.encoding import TrainingCategoryEncoder
from metroinduct_ml.experiments import runner as runner_module
from metroinduct_ml.experiments.runner import (
    PrototypeTrainingBlockedError,
    _early_stopping_metadata,
    _require_prototype_training_eligibility,
    run_experiment,
)
from metroinduct_ml.features.schema import FeatureRecord


def feature(source_row: int, station: str | None, route: str | None, lag: float | None = None) -> FeatureRecord:
    return FeatureRecord(
        timestamp_utc="2026-01-01T00:00:00.000Z", station_id=station, route_id=route,
        source_row=source_row, passenger_count=float(source_row), hour=0, day_of_week=4,
        is_weekend=False, month=1, lag_1=lag, lag_24=None, lag_168=None,
        rolling_mean_3=None, rolling_mean_24=None,
    )


def _mock_model_fitting(monkeypatch) -> None:
    class MockBooster:
        best_iteration = 0

        def __init__(self, rounds: int) -> None:
            self.rounds = rounds

        def num_boosted_rounds(self) -> int:
            return self.rounds

        def predict(self, matrix):
            return np.full(matrix.num_row(), 12.0, dtype=np.float32)

        def save_model(self, path) -> None:
            Path(path).write_text("mock model artifact", encoding="utf-8")

        def get_score(self, importance_type: str = "gain"):
            return {}

    def fake_train(params, dtrain, *, num_boost_round, **kwargs):
        return MockBooster(num_boost_round)

    monkeypatch.setattr(runner_module.xgboost, "train", fake_train)


def _write_eligible_csv(path: Path) -> DatasetColumnMapping:
    start = datetime(2026, 1, 1)
    lines = ["Date,Hour,Station,Ridership"]
    for hour_index in range(24 * 56):
        instant = start + timedelta(hours=hour_index)
        lines.append(f"{instant:%Y-%m-%d},{instant.hour},A,100")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return DatasetColumnMapping(
        date="Date", hour="Hour", passenger_count="Ridership", station_id="Station",
    )


def test_training_category_encoder_one_hot_encodes_ids_and_handles_unknowns_as_zero() -> None:
    encoder = TrainingCategoryEncoder.fit([feature(2, "01", "Blue"), feature(3, None, "Blue")])
    transformed = encoder.transform([feature(4, "01", "Blue", 0), feature(5, "unseen", "Green")])
    assert transformed.feature_names[:9] == (
        "hour", "day_of_week", "is_weekend", "month", "lag_1", "lag_24", "lag_168",
        "rolling_mean_3", "rolling_mean_24",
    )
    assert "timestamp_utc" not in transformed.feature_names
    assert "passenger_count" not in transformed.feature_names
    assert all("station_id__" in name or "route_id__" in name or name in transformed.feature_names[:9] for name in transformed.feature_names)
    station_start = 9
    route_start = station_start + len(encoder.station_categories)
    assert transformed.matrix[0, station_start + encoder.station_categories.index("01")] == 1
    assert transformed.matrix[0, route_start] == 1
    assert transformed.matrix[1, station_start:route_start].sum() == 0
    assert transformed.matrix[1, route_start:].sum() == 0
    assert transformed.unknown_category_rows == 1


def test_missing_features_are_retained_as_native_missing_values_and_counted() -> None:
    encoder = TrainingCategoryEncoder.fit([feature(2, "A", "R")])
    transformed = encoder.transform([feature(3, "A", "R", 0)])
    assert transformed.matrix.shape == (1, len(transformed.feature_names))
    assert np.isnan(transformed.matrix[0, 5:9]).all()
    assert transformed.missing_feature_counts["lag_1"] == 0
    assert transformed.missing_feature_counts["lag_24"] == 1
    assert transformed.rows_with_missing_features == 1


def test_experiment_runs_chronologically_saves_local_artifacts_and_reports_isolation(tmp_path: Path, monkeypatch) -> None:
    _mock_model_fitting(monkeypatch)
    # The existing 28-day fixture exercises split/report behavior, not gate qualification.
    monkeypatch.setattr(runner_module, "evaluate_dataset_quality_gate", lambda report: {
        "status": "QUALITY_CHECKS_PASSED", "reasons": [], "prototype_training_eligible": True,
        "minimum_coverage_percent": 80.0, "operational_use_eligible": False,
        "exploratory_analysis_eligible": True, "baseline_forecast_eligible": True,
    })
    csv_path = tmp_path / "synthetic_fixture.csv"
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    lines = ["Date,Hour,Station,Ridership,Route"]
    source_row = 2
    for hour_index in range(24 * 28):
        instant = start + timedelta(hours=hour_index)
        for station, station_add in (("A", 0), ("B", 40)):
            demand = float((hour_index * 7 + station_add) % 300)
            # Large targets exist only at the end of test and must remain test targets.
            if hour_index >= 24 * 27 and station == "B":
                demand += 5000
            lines.append(f"{instant:%Y-%m-%d},{instant.hour},{station},{demand},Purple")
            source_row += 1
    csv_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    output_root = tmp_path / "local-runs"
    output_root.mkdir()
    sentinel = output_root / "keep.txt"
    sentinel.write_text("keep", encoding="utf-8")
    mapping = DatasetColumnMapping(
        date="Date", hour="Hour", passenger_count="Ridership", station_id="Station", route_id="Route"
    )
    config = ExperimentConfig(xgboost_parameters={
        "objective": "reg:squarederror", "eval_metric": "rmse", "n_estimators": 12,
        "learning_rate": 0.1, "max_depth": 3, "min_child_weight": 2, "subsample": 0.8,
        "colsample_bytree": 0.8, "reg_lambda": 1.0, "tree_method": "hist", "random_state": 42,
        "n_jobs": 1, "early_stopping_rounds": 3,
    })
    output = run_experiment(csv_path, mapping, output_root, config=config)
    run_dir = Path(output["run_directory"])
    report = json.loads((run_dir / "report.json").read_text(encoding="utf-8"))

    assert sentinel.read_text(encoding="utf-8") == "keep"
    assert (run_dir / "xgboost_model.json").is_file()
    assert (run_dir / "feature_importance.csv").is_file()
    assert report["dataset"]["source_filename"] == csv_path.name
    assert report["experiment"]["training_mode"] == "PROTOTYPE"
    assert report["geographic_provenance"]["geography"] == "UNKNOWN"
    assert report["geographic_provenance"]["transport_system"] == "UNKNOWN"
    assert report["geographic_provenance"]["source_sha256"] == report["dataset"]["sha256"]
    assert report["dataset"]["quality_gate"]["prototype_training_eligible"] is True
    assert report["dataset"]["accepted_rows"] == 24 * 28 * 2
    assert report["features"]["feature_schema_version"] == "v1"
    assert report["model"]["fit_rows"] == report["split"]["train"]["row_count"] + report["split"]["validation"]["row_count"]
    assert report["model"]["fit_rows"] + report["split"]["test"]["row_count"] == 24 * 28 * 2
    assert report["split"]["train"]["end_timestamp"] < report["split"]["validation"]["start_timestamp"]
    assert report["split"]["validation"]["end_timestamp"] < report["split"]["test"]["start_timestamp"]
    assert report["model"]["selected_boosting_rounds"] >= 1
    assert report["evaluation"]["shared_subset"]["row_count"] > 0
    assert report["evaluation"]["xgboost_available_rows"]["evaluation_rows"] == report["split"]["test"]["row_count"]
    assert report["evaluation"]["xgboost_available_rows"]["skipped_prediction_rows"] == 0
    shared = report["evaluation"]["shared_subset"]
    baseline_available = report["evaluation"]["baseline_available_rows"]["metrics"]
    xgboost_available = report["evaluation"]["xgboost_available_rows"]["metrics"]
    assert report["evaluation"]["baseline_available_rows"]["prediction_rows"] == shared["row_count"]
    assert report["evaluation"]["xgboost_available_rows"]["prediction_rows"] == shared["row_count"]
    assert shared["baseline_metrics"] == baseline_available
    assert shared["xgboost_metrics"] == xgboost_available
    assert baseline_available != xgboost_available
    differences = shared["difference_xgboost_minus_baseline"]
    for metric in ("mae", "rmse", "wape_percent", "mape_percent"):
        expected = xgboost_available[metric] - baseline_available[metric]
        assert differences[metric]["model_minus_baseline"] == pytest.approx(expected)
        if baseline_available[metric] != 0:
            improvement = (baseline_available[metric] - xgboost_available[metric]) / abs(baseline_available[metric]) * 100
            assert differences[metric]["percent_improvement"] == pytest.approx(improvement)
    assert report["feature_importance"]["method"] == "gain"
    assert report["limitations"]

    no_lag = run_experiment(
        csv_path, mapping, output_root / "no-lag", config=config,
        feature_groups=frozenset({"calendar", "rolling"}),
    )
    no_lag_report = no_lag["report"]
    assert no_lag_report["split"] == report["split"]
    assert no_lag_report["dataset"]["sha256"] == report["dataset"]["sha256"]
    assert "lag_1" not in no_lag_report["features"]["selected_numeric_features"]
    assert "lag_24" not in no_lag_report["features"]["selected_numeric_features"]
    assert no_lag_report["evaluation"]["xgboost_available_rows"]["evaluation_rows"] == report["split"]["test"]["row_count"]
    assert no_lag_report["model"]["fit_source_rows"] == "train + validation only"


def test_ineligible_dataset_never_fits_or_creates_run_and_preserves_existing_artifact(tmp_path: Path, monkeypatch) -> None:
    csv_path = tmp_path / "short_history.csv"
    start = datetime(2026, 1, 1)
    lines = ["Date,Hour,Station,Ridership"]
    for hour_index in range(48):
        instant = start + timedelta(hours=hour_index)
        lines.append(f"{instant:%Y-%m-%d},{instant.hour},A,100")
    csv_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    mapping = DatasetColumnMapping(
        date="Date", hour="Hour", passenger_count="Ridership", station_id="Station",
    )
    output_root = tmp_path / "runs"
    output_root.mkdir()
    sentinel = output_root / "existing-model.bin"
    sentinel.write_bytes(b"historical artifact")

    def forbidden_fit(*args, **kwargs):
        pytest.fail("Model fitting must not be reached for an ineligible dataset.")

    monkeypatch.setattr(runner_module.xgboost, "train", forbidden_fit)
    with pytest.raises(PrototypeTrainingBlockedError) as error:
        run_experiment(csv_path, mapping, output_root)

    assert error.value.code == "PROTOTYPE_TRAINING_BLOCKED"
    assert error.value.reasons
    assert "Prototype training blocked" in str(error.value)
    assert sentinel.read_bytes() == b"historical artifact"
    assert list(output_root.iterdir()) == [sentinel]


def test_missing_or_malformed_gate_metadata_fails_closed() -> None:
    malformed_gates = [
        None,
        {},
        {"status": "QUALITY_CHECKS_PASSED", "reasons": []},
        {"status": "QUALITY_CHECKS_PASSED", "prototype_training_eligible": 1, "reasons": []},
        {"status": "QUALITY_CHECKS_PASSED", "prototype_training_eligible": True, "reasons": "none"},
    ]
    for gate in malformed_gates:
        with pytest.raises(PrototypeTrainingBlockedError):
            _require_prototype_training_eligibility(gate)


@pytest.mark.parametrize("gate", [
    None,
    {},
    {"status": "QUALITY_CHECKS_PASSED", "reasons": []},
])
def test_run_experiment_fails_closed_on_missing_gate_metadata(tmp_path: Path, monkeypatch, gate) -> None:
    csv_path = tmp_path / "source.csv"
    csv_path.write_text(
        "Date,Hour,Station,Ridership\n2026-01-01,0,A,10\n2026-01-01,1,A,11\n",
        encoding="utf-8",
    )
    mapping = DatasetColumnMapping(
        date="Date", hour="Hour", passenger_count="Ridership", station_id="Station",
    )
    output_root = tmp_path / "runs"
    monkeypatch.setattr(runner_module, "evaluate_dataset_quality_gate", lambda report: gate)
    monkeypatch.setattr(
        runner_module.xgboost,
        "train",
        lambda *args, **kwargs: pytest.fail("Malformed gate metadata must block model fitting."),
    )

    with pytest.raises(PrototypeTrainingBlockedError):
        run_experiment(csv_path, mapping, output_root)
    assert not output_root.exists()


def test_actual_eligible_dataset_proceeds_with_mocked_model_fit(tmp_path: Path, monkeypatch) -> None:
    _mock_model_fitting(monkeypatch)
    csv_path = tmp_path / "eligible.csv"
    mapping = _write_eligible_csv(csv_path)
    output = run_experiment(csv_path, mapping, tmp_path / "runs")

    report = output["report"]
    assert report["experiment"]["training_mode"] == "PROTOTYPE"
    assert report["dataset"]["quality_gate"]["prototype_training_eligible"] is True
    assert report["geographic_provenance"]["geography"] == "UNKNOWN"
    assert Path(output["run_directory"], "xgboost_model.json").read_text(encoding="utf-8") == "mock model artifact"


def test_cli_returns_structured_error_without_fitting_or_artifact(tmp_path: Path, monkeypatch, capsys) -> None:
    csv_path = tmp_path / "short.csv"
    mapping = _write_eligible_csv(csv_path)
    lines = csv_path.read_text(encoding="utf-8").splitlines()[:4]
    csv_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    def forbidden_fit(*args, **kwargs):
        pytest.fail("CLI must enforce prototype eligibility before model fitting.")

    monkeypatch.setattr(runner_module.xgboost, "train", forbidden_fit)
    output_root = tmp_path / "blocked-cli-runs"
    result = runner_module.main([
        "--csv", str(csv_path), "--date-column", mapping.date,
        "--hour-column", mapping.hour, "--passenger-column", mapping.passenger_count,
        "--station-column", mapping.station_id, "--output-dir", str(output_root),
    ])

    assert result == 2
    error = json.loads(capsys.readouterr().err)
    assert error["error"]["code"] == "PROTOTYPE_TRAINING_BLOCKED"
    assert error["error"]["reasons"]
    assert not output_root.exists()


def test_early_stopping_metadata_distinguishes_round_cap_from_patience() -> None:
    capped = _early_stopping_metadata(maximum_rounds=500, completed_rounds=500, best_iteration=499, patience=30)
    assert capped["early_stopping_triggered"] is False
    assert capped["stopping_reason"] == "MAX_BOOSTING_ROUNDS_REACHED"
    stopped = _early_stopping_metadata(maximum_rounds=500, completed_rounds=470, best_iteration=439, patience=30)
    assert stopped["early_stopping_triggered"] is True
    assert stopped["stopping_reason"] == "EARLY_STOPPING_PATIENCE_EXHAUSTED"


def test_seed_and_split_defaults_are_reproducible() -> None:
    config = ExperimentConfig()
    assert config.random_seed == 42
    assert (config.train_proportion, config.validation_proportion, config.test_proportion) == (0.7, 0.15, 0.15)

