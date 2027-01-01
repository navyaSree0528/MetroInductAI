import json
import hashlib

from metroinduct_ml.api.routes import benchmarks


def test_benchmark_api_returns_historical_metrics_and_preserves_run_identity(tmp_path, monkeypatch) -> None:
    study_root = tmp_path / "studies"
    runs_root = tmp_path / "runs"
    run = runs_root / "run_saved"
    run.mkdir(parents=True)
    monkeypatch.setattr(benchmarks, "STUDY_ROOT", study_root)
    monkeypatch.setattr(benchmarks, "HISTORICAL_MODEL_ROOT", runs_root)
    report = {
        "experiment": {"run_id": "run_saved", "created_at_utc": "2026-11-28T00:00:00Z"},
        "dataset": {"source_filename": "source.csv", "sha256": "a" * 64, "validation_status": "NEEDS_REVIEW", "coverage_percent": 77.8},
        "model": {"xgboost_version": "3.4.1"},
        "split": {"test": {"start_timestamp": "2025-01-01", "end_timestamp": "2025-01-02", "row_count": 12}},
        "evaluation": {
            "baseline_available_rows": {"metrics": {"mae": 2, "rmse": 3, "wape_percent": 10, "mape_percent": 12}},
            "xgboost_available_rows": {"metrics": {"mae": 1, "rmse": 2, "wape_percent": 8, "mape_percent": 14}},
        },
    }
    (run / "report.json").write_text(json.dumps(report), encoding="utf-8")
    body = benchmarks.get_ablation_benchmarks()
    assert body["current_source_status"] == "BLOCKED"
    assert body["historical_run"]["run_id"] == "run_saved"
    assert body["historical_run"]["xgboost_metrics"]["mae"] == 1
    assert body["historical_run"]["coverage_percent"] == 77.8


def test_benchmark_api_applies_verified_historical_metric_label_correction(tmp_path, monkeypatch) -> None:
    study_root = tmp_path / "studies"
    runs_root = tmp_path / "runs"
    run = runs_root / "run_saved"
    run.mkdir(parents=True)
    monkeypatch.setattr(benchmarks, "STUDY_ROOT", study_root)
    monkeypatch.setattr(benchmarks, "HISTORICAL_MODEL_ROOT", runs_root)
    baseline_metrics = {"evaluation_row_count": 2, "mae": 4.0, "rmse": 5.0, "wape_percent": 10.0, "mape_percent": 18.0, "mape_zero_target_exclusion_count": 0, "mape_evaluation_row_count": 2}
    xgboost_metrics = {"evaluation_row_count": 2, "mae": 3.0, "rmse": 4.0, "wape_percent": 8.0, "mape_percent": 21.0, "mape_zero_target_exclusion_count": 0, "mape_evaluation_row_count": 2}
    model = run / "xgboost_model.json"
    model.write_bytes(b"model")
    report = {
        "experiment": {"run_id": "run_saved", "created_at_utc": "2026-11-28T00:00:00Z"},
        "dataset": {"source_filename": "source.csv", "sha256": "a" * 64, "validation_status": "NEEDS_REVIEW", "coverage_percent": 77.8},
        "model": {"xgboost_version": "3.4.1", "model_artifact": model.name},
        "split": {"test": {"start_timestamp": "2025-01-01", "end_timestamp": "2025-01-02", "row_count": 2}},
        "evaluation": {
            "baseline_available_rows": {"evaluation_rows": 2, "prediction_rows": 2, "skipped_prediction_rows": 0, "metrics": baseline_metrics},
            "xgboost_available_rows": {"evaluation_rows": 2, "prediction_rows": 2, "skipped_prediction_rows": 0, "metrics": xgboost_metrics},
            "shared_subset": {"row_count": 2, "baseline_metrics": xgboost_metrics, "xgboost_metrics": baseline_metrics},
        },
    }
    report_path = run / "report.json"
    report_path.write_text(json.dumps(report), encoding="utf-8")
    correction = {
        "document_type": "REPORT_CORRECTION", "correction_scope": "shared_subset metric labels only",
        "original_run_id": "run_saved", "original_report_file": report_path.name,
        "original_report_sha256": hashlib.sha256(report_path.read_bytes()).hexdigest(),
        "original_model_file": model.name, "original_model_sha256": hashlib.sha256(model.read_bytes()).hexdigest(),
        "original_artifacts_modified": False,
        "shared_subset": {"row_count": 2, "baseline_metrics": baseline_metrics, "xgboost_metrics": xgboost_metrics},
    }
    (run / "report_correction.json").write_text(json.dumps(correction), encoding="utf-8")

    body = benchmarks.get_ablation_benchmarks()

    assert body["historical_run"]["baseline_metrics"]["mape_percent"] == 18.0
    assert body["historical_run"]["xgboost_metrics"]["mape_percent"] == 21.0
    assert body["historical_run"]["metric_label_correction"]["status"] == "APPLIED"
