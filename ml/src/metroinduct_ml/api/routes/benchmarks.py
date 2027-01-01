"""Read-only access to versioned local ablation-study reports."""

from pathlib import Path
from typing import Any

from fastapi import APIRouter

from metroinduct_ml.config import PROJECT_ROOT
from metroinduct_ml.evaluation.artifacts import EvaluationArtifactError, load_evaluation_report

router = APIRouter(prefix="/benchmarks", tags=["benchmarks"])
MAX_REPORT_BYTES = 2 * 1024 * 1024
STUDY_ROOT = PROJECT_ROOT / "ml" / "ablation_studies"
HISTORICAL_MODEL_ROOT = PROJECT_ROOT / "ml" / "experiments"


def _load_report(path: Path) -> dict[str, Any] | None:
    try:
        return load_evaluation_report(path, max_bytes=MAX_REPORT_BYTES)
    except (OSError, EvaluationArtifactError):
        return None


def _valid_metrics(value: Any) -> bool:
    return isinstance(value, dict) and all(
        key in value and (value[key] is None or isinstance(value[key], (int, float)) and not isinstance(value[key], bool))
        for key in ("mae", "rmse", "wape_percent", "mape_percent")
    )


def _valid_study(value: dict[str, Any]) -> bool:
    meta = value.get("study")
    rows = value.get("experiments")
    if not isinstance(meta, dict) or meta.get("status") not in {"BLOCKED", "COMPLETED"} or not isinstance(meta.get("study_id"), str):
        return False
    if not isinstance(rows, list) or not isinstance(value.get("dataset"), dict):
        return False
    return all(
        isinstance(row, dict) and row.get("status") in {"BLOCKED", "COMPLETED"}
        and isinstance(row.get("name"), str)
        and (row.get("metrics") is None or _valid_metrics(row.get("metrics")))
        for row in rows
    )


@router.get("/ablation")
def get_ablation_benchmarks() -> dict[str, Any]:
    """Return latest reproducible study plus the untouched historical XGBoost run."""
    studies = sorted(
        (p for p in STUDY_ROOT.glob("ablation_*/report.json") if not p.is_symlink()),
        key=lambda p: p.parent.name,
        reverse=True,
    ) if STUDY_ROOT.is_dir() else []
    study = next((item for path in studies if (item := _load_report(path)) is not None and _valid_study(item)), None)

    historical = None
    model_runs = sorted(
        (p for p in HISTORICAL_MODEL_ROOT.glob("run_*/report.json") if not p.is_symlink()),
        key=lambda p: p.parent.name,
        reverse=True,
    ) if HISTORICAL_MODEL_ROOT.is_dir() else []
    for path in model_runs:
        report = _load_report(path)
        if not report:
            continue
        experiment = report.get("experiment")
        evaluation = report.get("evaluation")
        dataset = report.get("dataset")
        model = report.get("model")
        if not all(isinstance(item, dict) for item in (experiment, evaluation, dataset, model)):
            continue
        baseline = evaluation.get("baseline_available_rows")
        full = evaluation.get("xgboost_available_rows")
        split = report.get("split")
        if not isinstance(baseline, dict) or not isinstance(full, dict) or not _valid_metrics(baseline.get("metrics")) or not _valid_metrics(full.get("metrics")):
            continue
        test_period = split.get("test", {}) if isinstance(split, dict) else {}
        correction = evaluation.get("metric_label_correction")
        historical = {
            "run_id": experiment.get("run_id"),
            "created_at_utc": experiment.get("created_at_utc"),
            "source_filename": dataset.get("source_filename"),
            "source_sha256": dataset.get("sha256"),
            "validation_status": dataset.get("validation_status"),
            "coverage_percent": dataset.get("coverage_percent"),
            "model_version": model.get("xgboost_version"),
            "test_start": test_period.get("start_timestamp"),
            "test_end": test_period.get("end_timestamp"),
            "test_row_count": test_period.get("row_count"),
            "baseline_metrics": baseline.get("metrics"),
            "xgboost_metrics": full.get("metrics"),
            "metric_label_correction": correction if isinstance(correction, dict) else None,
        }
        break

    study_meta = study.get("study") if isinstance(study, dict) and isinstance(study.get("study"), dict) else {}
    study_status = study_meta.get("status")
    return {
        "study": study,
        "historical_run": historical,
        "current_source_status": "BLOCKED" if study_status != "COMPLETED" else "COMPLETED",
        "message": None if study else "No ablation study has been run. Source CSV is not available in the repository; no new metrics were generated.",
    }
