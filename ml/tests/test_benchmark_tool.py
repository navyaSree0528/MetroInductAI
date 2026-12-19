from copy import deepcopy

import pytest

from metroinduct_ml.api import benchmark_tool
from metroinduct_ml.api.benchmark_tool import BenchmarkToolError, ModelEvaluationBenchmarkTool


def _metrics(mae: float) -> dict[str, object]:
    return {
        "evaluation_row_count": 2, "mae": mae, "rmse": mae, "wape_percent": 10.0,
        "mape_percent": 12.0, "mape_zero_target_exclusion_count": 1,
        "mape_evaluation_row_count": 1,
    }


def _artifacts() -> dict[str, object]:
    return {
        "historical_run": {
            "run_id": "run_saved", "created_at_utc": "2026-11-28T00:00:00Z",
            "source_filename": "station-hourly.csv", "source_sha256": "a" * 64,
            "validation_status": "NEEDS_REVIEW", "coverage_percent": 77.8,
            "model_version": "3.4.1", "test_start": "2025-09-01", "test_end": "2025-09-02",
            "test_row_count": 2, "baseline_metrics": _metrics(2), "xgboost_metrics": _metrics(1),
        },
        "study": {"study": {"study_id": "ablation_saved", "status": "BLOCKED"}, "dataset": {"quality_gate_status": "NEEDS_REVIEW"},
                  "experiments": [{"name": "xgboost_without_lag", "status": "BLOCKED", "feature_groups": ["calendar", "rolling"], "metrics": None}]},
    }


def test_tool_returns_saved_metrics_with_proxy_and_quality_provenance(monkeypatch) -> None:
    monkeypatch.setattr(benchmark_tool, "get_ablation_benchmarks", _artifacts)
    result = ModelEvaluationBenchmarkTool().execute({"scope": "latest_saved"})
    historical = result["historical_evaluation"]
    assert result["status"] == "AVAILABLE"
    assert historical["run_id"] == "run_saved"
    assert historical["source"]["validation_status"] == "NEEDS_REVIEW"
    assert historical["source"]["identity_verified_by_pipeline"] is False
    assert historical["xgboost_metrics"]["mae"] == 1.0
    assert result["latest_ablation_study"]["status"] == "BLOCKED"
    assert result["latest_ablation_study"]["experiments"][0]["metrics"] is None


def test_tool_does_not_invent_evaluation_when_no_saved_artifacts_exist(monkeypatch) -> None:
    monkeypatch.setattr(benchmark_tool, "get_ablation_benchmarks", lambda: {"historical_run": None, "study": None})
    result = ModelEvaluationBenchmarkTool().execute({"scope": "latest_saved"})
    assert result["status"] == "NOT_AVAILABLE"
    assert result["historical_evaluation"] is None
    assert result["latest_ablation_study"] is None


def test_tool_rejects_arguments_and_malformed_artifact_values(monkeypatch) -> None:
    with pytest.raises(BenchmarkToolError) as invalid:
        ModelEvaluationBenchmarkTool().execute({"dataset_id": "invented"})
    assert invalid.value.code == "INVALID_ARGUMENTS"

    bad = _artifacts()
    bad["historical_run"] = deepcopy(bad["historical_run"])
    bad["historical_run"]["xgboost_metrics"]["mae"] = float("nan")
    monkeypatch.setattr(benchmark_tool, "get_ablation_benchmarks", lambda: bad)
    with pytest.raises(BenchmarkToolError) as malformed:
        ModelEvaluationBenchmarkTool().execute({"scope": "latest_saved"})
    assert malformed.value.code == "BENCHMARK_ARTIFACT_INVALID"
