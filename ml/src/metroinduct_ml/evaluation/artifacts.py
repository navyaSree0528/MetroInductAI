"""Read saved evaluation reports and apply hash-bound metric-label corrections."""

from copy import deepcopy
import hashlib
import json
import math
from pathlib import Path
from typing import Any


MAX_CORRECTION_BYTES = 256 * 1024
METRIC_KEYS = (
    "evaluation_row_count",
    "mae",
    "rmse",
    "wape_percent",
    "mape_percent",
    "mape_zero_target_exclusion_count",
    "mape_evaluation_row_count",
)


class EvaluationArtifactError(ValueError):
    """A saved report or its correction cannot be verified safely."""


def _same_metrics(left: object, right: object) -> bool:
    if not isinstance(left, dict) or not isinstance(right, dict):
        return False
    for key in METRIC_KEYS:
        if key not in left or key not in right:
            return False
        a, b = left.get(key), right.get(key)
        if isinstance(a, bool) or isinstance(b, bool):
            return False
        if isinstance(a, (int, float)) and isinstance(b, (int, float)):
            if not math.isfinite(a) or not math.isfinite(b) or not math.isclose(a, b, rel_tol=0, abs_tol=1e-12):
                return False
        elif a != b:
            return False
    return True


def _metric_differences(baseline: dict[str, Any], xgboost: dict[str, Any]) -> dict[str, dict[str, float | None]]:
    differences: dict[str, dict[str, float | None]] = {}
    for key in ("mae", "rmse", "wape_percent", "mape_percent"):
        baseline_value = baseline.get(key)
        xgboost_value = xgboost.get(key)
        if baseline_value is None or xgboost_value is None:
            delta = improvement = None
        else:
            delta = float(xgboost_value) - float(baseline_value)
            improvement = (
                (float(baseline_value) - float(xgboost_value)) / abs(float(baseline_value)) * 100
                if baseline_value != 0 else None
            )
        differences[key] = {"model_minus_baseline": delta, "percent_improvement": improvement}
    return differences


def load_evaluation_report(path: str | Path, *, max_bytes: int) -> dict[str, Any] | None:
    """Load a report and apply a correction only when hashes and metric provenance match.

    The source report and model are never rewritten. An absent correction is normal;
    a present but invalid correction fails closed with ``EvaluationArtifactError``.
    """
    report_path = Path(path)
    if report_path.is_symlink() or report_path.stat().st_size > max_bytes:
        return None
    report_bytes = report_path.read_bytes()
    try:
        report = json.loads(report_bytes)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise EvaluationArtifactError("Saved evaluation report is not valid UTF-8 JSON.") from error
    if not isinstance(report, dict):
        return None

    correction_path = report_path.with_name("report_correction.json")
    if not correction_path.exists():
        return report
    if correction_path.is_symlink() or correction_path.stat().st_size > MAX_CORRECTION_BYTES:
        raise EvaluationArtifactError("Saved report correction is unsafe or exceeds its size limit.")
    try:
        correction = json.loads(correction_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise EvaluationArtifactError("Saved report correction could not be read.") from error
    if not isinstance(correction, dict):
        raise EvaluationArtifactError("Saved report correction is malformed.")

    experiment = report.get("experiment")
    model = report.get("model")
    evaluation = report.get("evaluation")
    if not all(isinstance(value, dict) for value in (experiment, model, evaluation)):
        raise EvaluationArtifactError("Corrected report is missing required artifact metadata.")
    if (
        correction.get("document_type") != "REPORT_CORRECTION"
        or correction.get("original_report_file") != report_path.name
        or correction.get("original_run_id") != experiment.get("run_id")
        or correction.get("original_report_sha256") != hashlib.sha256(report_bytes).hexdigest()
        or correction.get("original_artifacts_modified") is not False
    ):
        raise EvaluationArtifactError("Report correction does not match the original report identity or hash.")

    model_filename = model.get("model_artifact")
    if not isinstance(model_filename, str) or Path(model_filename).name != model_filename:
        raise EvaluationArtifactError("Corrected report has an unsafe model artifact path.")
    model_path = report_path.parent / model_filename
    if model_path.is_symlink() or not model_path.is_file():
        raise EvaluationArtifactError("Original model artifact referenced by the correction is unavailable.")
    if correction.get("original_model_file") != model_filename:
        raise EvaluationArtifactError("Report correction references a different model artifact.")
    model_digest = hashlib.sha256(model_path.read_bytes()).hexdigest()
    if correction.get("original_model_sha256") != model_digest:
        raise EvaluationArtifactError("Report correction model hash does not match the saved model.")

    shared = evaluation.get("shared_subset")
    baseline = evaluation.get("baseline_available_rows")
    xgboost = evaluation.get("xgboost_available_rows")
    corrected_shared = correction.get("shared_subset")
    if not all(isinstance(value, dict) for value in (shared, baseline, xgboost, corrected_shared)):
        raise EvaluationArtifactError("Report correction or saved comparison is missing metric objects.")
    row_count = shared.get("row_count")
    corrected_row_count = corrected_shared.get("row_count")
    if type(row_count) is not int or corrected_row_count != row_count:
        raise EvaluationArtifactError("Report correction row count does not match the saved shared subset.")

    corrected_baseline = corrected_shared.get("baseline_metrics")
    corrected_xgboost = corrected_shared.get("xgboost_metrics")
    if (
        not _same_metrics(corrected_baseline, baseline.get("metrics"))
        or not _same_metrics(corrected_xgboost, xgboost.get("metrics"))
        or baseline.get("evaluation_rows") != row_count
        or baseline.get("prediction_rows") != row_count
        or baseline.get("skipped_prediction_rows") != 0
        or xgboost.get("evaluation_rows") != row_count
        or xgboost.get("prediction_rows") != row_count
        or xgboost.get("skipped_prediction_rows") != 0
    ):
        raise EvaluationArtifactError("Correction does not reconcile with complete same-row available metrics.")

    corrected_report = deepcopy(report)
    corrected_evaluation = corrected_report["evaluation"]
    corrected_comparison = corrected_evaluation["shared_subset"]
    corrected_comparison["baseline_metrics"] = deepcopy(baseline["metrics"])
    corrected_comparison["xgboost_metrics"] = deepcopy(xgboost["metrics"])
    corrected_differences = _metric_differences(baseline["metrics"], xgboost["metrics"])
    corrected_comparison["difference_xgboost_minus_baseline"] = corrected_differences
    corrected_comparison["percent_improvement_positive_is_better"] = {
        key: values["percent_improvement"] for key, values in corrected_differences.items()
    }
    corrected_evaluation["metric_label_correction"] = {
        "status": "APPLIED",
        "correction_file": correction_path.name,
        "scope": correction.get("correction_scope"),
        "original_report_sha256": correction.get("original_report_sha256"),
        "original_model_sha256": correction.get("original_model_sha256"),
    }
    return corrected_report
