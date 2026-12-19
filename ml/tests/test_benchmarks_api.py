import json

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
