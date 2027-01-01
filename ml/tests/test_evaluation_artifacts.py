"""Tests for immutable, hash-bound historical evaluation corrections."""

import hashlib
import json

import pytest

from metroinduct_ml.evaluation.artifacts import EvaluationArtifactError, load_evaluation_report


def _metrics(mae: float, mape: float) -> dict[str, object]:
    return {
        "evaluation_row_count": 4,
        "mae": mae,
        "rmse": mae + 1,
        "wape_percent": mae / 10,
        "mape_percent": mape,
        "mape_zero_target_exclusion_count": 1,
        "mape_evaluation_row_count": 3,
    }


def _write_run(tmp_path):
    run = tmp_path / "run_saved"
    run.mkdir()
    model = run / "xgboost_model.json"
    model.write_bytes(b"unchanged saved model bytes")
    baseline = _metrics(43.84, 18.53)
    xgboost = _metrics(36.98, 21.07)
    report = {
        "experiment": {"run_id": "run_saved"},
        "model": {"model_artifact": model.name},
        "evaluation": {
            "baseline_available_rows": {"evaluation_rows": 4, "prediction_rows": 4, "skipped_prediction_rows": 0, "metrics": baseline},
            "xgboost_available_rows": {"evaluation_rows": 4, "prediction_rows": 4, "skipped_prediction_rows": 0, "metrics": xgboost},
            "shared_subset": {
                "row_count": 4,
                "baseline_metrics": xgboost,
                "xgboost_metrics": baseline,
                "difference_xgboost_minus_baseline": {},
            },
        },
    }
    report_path = run / "report.json"
    report_path.write_text(json.dumps(report), encoding="utf-8")
    correction = {
        "document_type": "REPORT_CORRECTION",
        "correction_scope": "shared_subset metric labels only",
        "original_run_id": "run_saved",
        "original_report_file": report_path.name,
        "original_report_sha256": hashlib.sha256(report_path.read_bytes()).hexdigest(),
        "original_model_file": model.name,
        "original_model_sha256": hashlib.sha256(model.read_bytes()).hexdigest(),
        "original_artifacts_modified": False,
        "shared_subset": {
            "row_count": 4,
            "baseline_metrics": baseline,
            "xgboost_metrics": xgboost,
            "difference_xgboost_minus_baseline": {
                "mae": {"model_minus_baseline": -6.86, "percent_improvement": 15.65}
            },
        },
    }
    (run / "report_correction.json").write_text(json.dumps(correction), encoding="utf-8")
    return report_path, model, report


def test_hash_verified_correction_normalizes_shared_labels_without_mutating_artifacts(tmp_path) -> None:
    report_path, model_path, original = _write_run(tmp_path)
    source_bytes = report_path.read_bytes()
    model_bytes = model_path.read_bytes()

    corrected = load_evaluation_report(report_path, max_bytes=1_000_000)

    assert corrected is not None
    evaluation = corrected["evaluation"]
    assert evaluation["shared_subset"]["baseline_metrics"] == evaluation["baseline_available_rows"]["metrics"]
    assert evaluation["shared_subset"]["xgboost_metrics"] == evaluation["xgboost_available_rows"]["metrics"]
    assert evaluation["shared_subset"]["baseline_metrics"]["mape_percent"] == 18.53
    assert evaluation["shared_subset"]["xgboost_metrics"]["mape_percent"] == 21.07
    assert evaluation["metric_label_correction"]["status"] == "APPLIED"
    assert evaluation["metric_label_correction"]["correction_file"] == "report_correction.json"
    assert report_path.read_bytes() == source_bytes
    assert model_path.read_bytes() == model_bytes
    assert original["evaluation"]["shared_subset"]["baseline_metrics"]["mape_percent"] == 21.07


def test_correction_is_rejected_if_original_report_changes(tmp_path) -> None:
    report_path, _, _ = _write_run(tmp_path)
    report_path.write_text(report_path.read_text(encoding="utf-8") + "\n", encoding="utf-8")

    with pytest.raises(EvaluationArtifactError, match="hash"):
        load_evaluation_report(report_path, max_bytes=1_000_000)


def test_correction_is_rejected_if_saved_model_changes(tmp_path) -> None:
    report_path, model_path, _ = _write_run(tmp_path)
    model_path.write_bytes(b"changed model")

    with pytest.raises(EvaluationArtifactError, match="model hash"):
        load_evaluation_report(report_path, max_bytes=1_000_000)


def test_report_without_correction_remains_unchanged(tmp_path) -> None:
    run = tmp_path / "run_saved"
    run.mkdir()
    report_path = run / "report.json"
    report = {"experiment": {"run_id": "run_saved"}}
    report_path.write_text(json.dumps(report), encoding="utf-8")

    assert load_evaluation_report(report_path, max_bytes=1_000_000) == report
