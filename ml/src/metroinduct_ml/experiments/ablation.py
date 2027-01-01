"""Versioned, quality-gated feature ablation studies using identical chronological splits."""

from datetime import datetime, timezone
import argparse
import hashlib
import json
from pathlib import Path
from typing import Any
from uuid import uuid4

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.data.loader import load_csv_text
from metroinduct_ml.data.quality_gate import evaluate_dataset_quality_gate
from metroinduct_ml.data.validation import validate_dataset
from metroinduct_ml.experiments.config import ExperimentConfig
from metroinduct_ml.experiments.runner import (
    PrototypeTrainingBlockedError,
    _require_prototype_training_eligibility,
    run_experiment,
)

EXPERIMENTS = (
    ("baseline", None),
    ("xgboost_without_lag", frozenset({"calendar", "rolling"})),
    ("xgboost_without_rolling", frozenset({"calendar", "lag"})),
    ("xgboost_without_calendar", frozenset({"lag", "rolling"})),
    ("xgboost_full", frozenset({"calendar", "lag", "rolling"})),
)


def _write_versioned(report: dict[str, Any], output_root: Path) -> Path:
    output_root.mkdir(parents=True, exist_ok=True)
    run_dir = output_root / str(report["study"]["study_id"])
    run_dir.mkdir(exist_ok=False)
    report_path = run_dir / "report.json"
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    return report_path


def run_ablation_study(
    csv_path: str | Path,
    mapping: DatasetColumnMapping,
    output_dir: str | Path = "ml/ablation_studies",
    *,
    config: ExperimentConfig | None = None,
) -> dict[str, Any]:
    """Run baseline and feature ablations, or persist an explicit BLOCKED report.

    The source CSV is read only. The preflight quality gate runs before any training.
    Each variant uses the same configuration and deterministic timestamp-grouped split.
    """
    config = config or ExperimentConfig()
    config.validate()
    source_path = Path(csv_path).expanduser()
    created_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    study_id = f"ablation_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}_{uuid4().hex[:8]}"
    report: dict[str, Any] = {
        "schema_version": "1",
        "study": {"study_id": study_id, "created_at_utc": created_at, "status": "BLOCKED"},
        "dataset": {"source_filename": source_path.name, "sha256": None, "quality_gate_status": "BLOCKED"},
        "configuration": {
            "split_proportions": {"train": config.train_proportion, "validation": config.validation_proportion, "test": config.test_proportion},
            "random_seed": config.random_seed,
            "feature_schema_version": "v1",
        },
        "experiments": [{"name": name, "status": "BLOCKED", "feature_groups": sorted(groups) if groups else [], "metrics": None,
                         "reason": "The source dataset did not pass the quality gate; no model was trained."}
                        for name, groups in EXPERIMENTS],
        "reasons": [],
        "limitations": ["Station-level passenger entries are not train onboard-load demand."],
    }
    if not source_path.is_file():
        report["reasons"] = ["Source CSV is unavailable; no experiment was executed and no metrics were generated."]
        path = _write_versioned(report, Path(output_dir).expanduser().resolve())
        return {"report": report, "report_path": str(path)}

    source_bytes = source_path.read_bytes()
    report["dataset"]["sha256"] = hashlib.sha256(source_bytes).hexdigest()
    try:
        document = load_csv_text(source_bytes.decode("utf-8-sig"), max_rows=config.max_rows)
        validation, canonical, _ = validate_dataset(
            document, mapping, timezone_offset_minutes=config.timezone_offset_minutes,
            interval_minutes=config.interval_minutes, dataset_name=source_path.name,
        )
        gate = evaluate_dataset_quality_gate(validation)
        report["dataset"].update({
            "rows_read": validation.total_rows_read, "accepted_rows": validation.accepted_rows,
            "rejected_rows": validation.rejected_rows, "duplicate_count": validation.duplicate_count,
            "suspicious_rows": validation.suspicious_count,
            "coverage_percent": validation.observed_hourly_coverage_percent,
            "validation_status": validation.validation_status,
            "quality_gate_status": gate["status"],
            "prototype_training_eligible": gate.get("prototype_training_eligible") is True,
        })
        report["reasons"] = list(gate["reasons"])
        try:
            _require_prototype_training_eligibility(gate)
        except PrototypeTrainingBlockedError as error:
            report["study"]["status"] = "BLOCKED"
            report["reasons"] = error.reasons
            report["experiments"] = [{**item, "reason": "; ".join(error.reasons)} for item in report["experiments"]]
            path = _write_versioned(report, Path(output_dir).expanduser().resolve())
            return {"report": report, "report_path": str(path)}
        if not canonical:
            raise ValueError("No accepted dataset observations are available.")
    except (UnicodeDecodeError, ValueError) as error:
        report["study"]["status"] = "BLOCKED"
        report["reasons"] = [f"Dataset could not be validated: {type(error).__name__}."]
        path = _write_versioned(report, Path(output_dir).expanduser().resolve())
        return {"report": report, "report_path": str(path)}

    study_dir = Path(output_dir).expanduser().resolve() / study_id
    model_root = study_dir / "model_runs"
    completed: list[dict[str, Any]] = []
    shared_split: dict[str, Any] | None = None
    for name, groups in EXPERIMENTS:
        if groups is None:
            # Baseline-only evaluation uses the same full historical training pipeline's
            # baseline from the full XGBoost run; it is recorded once below.
            continue
        result = run_experiment(csv_path, mapping, model_root / name, config=config, feature_groups=groups)
        run_report = result["report"]
        split = run_report["split"]
        if shared_split is None:
            shared_split = split
        elif split != shared_split:
            raise RuntimeError("Ablation variants did not produce identical chronological splits.")
        evaluation = run_report["evaluation"]
        completed.append({
            "name": name, "status": "COMPLETED", "feature_groups": sorted(groups),
            "run_id": run_report["experiment"]["run_id"], "model_version": run_report["model"]["xgboost_version"],
            "metrics": evaluation["xgboost_available_rows"]["metrics"],
            "baseline_metrics": evaluation["baseline_available_rows"]["metrics"],
            "training_duration_seconds": run_report["model"]["training_duration_seconds"],
            "inference_duration_seconds": run_report["model"]["inference_duration_seconds"],
            "baseline_evaluation_duration_seconds": run_report["model"]["baseline_evaluation_duration_seconds"],
            "evaluation_duration_seconds": run_report["model"]["inference_duration_seconds"],
            "evaluation_row_count": evaluation["xgboost_available_rows"]["evaluation_rows"],
            "model_artifact_directory": str(Path(result["run_directory"]).relative_to(Path(output_dir).expanduser().resolve())),
        })
    full = next(item for item in completed if item["name"] == "xgboost_full")
    completed.insert(0, {
        "name": "baseline", "status": "COMPLETED", "feature_groups": [], "run_id": None,
        "model_version": "station/route hour-of-week mean",
        "metrics": full["baseline_metrics"], "baseline_metrics": full["baseline_metrics"],
        "training_duration_seconds": None,
        "inference_duration_seconds": None,
        "evaluation_duration_seconds": full["baseline_evaluation_duration_seconds"],
        "evaluation_row_count": full["evaluation_row_count"],
    })
    report["study"]["status"] = "COMPLETED"
    report["dataset"]["quality_gate_status"] = "QUALITY_CHECKS_PASSED"
    report["split"] = shared_split
    report["experiments"] = completed
    report["reasons"] = []
    path = _write_versioned(report, Path(output_dir).expanduser().resolve())
    return {"report": report, "report_path": str(path)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Run a quality-gated chronological ablation study.")
    parser.add_argument("--csv", required=True, help="Original source CSV path; the file is read only.")
    parser.add_argument("--passenger-column", required=True)
    parser.add_argument("--station-column", required=True)
    parser.add_argument("--timestamp-column")
    parser.add_argument("--date-column")
    parser.add_argument("--hour-column")
    parser.add_argument("--route-column")
    parser.add_argument("--timezone-offset-minutes", type=int, default=330)
    parser.add_argument("--output-dir", default="ml/ablation_studies")
    args = parser.parse_args()
    mapping = DatasetColumnMapping(
        timestamp=args.timestamp_column, date=args.date_column, hour=args.hour_column,
        passenger_count=args.passenger_column, station_id=args.station_column,
        route_id=args.route_column, station_level=True,
    )
    result = run_ablation_study(
        args.csv, mapping, args.output_dir,
        config=ExperimentConfig(timezone_offset_minutes=args.timezone_offset_minutes),
    )
    print(json.dumps({"status": result["report"]["study"]["status"], "report_path": result["report_path"]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
