"""Explicitly train an offline XGBoost experiment on synthetic Dataset 03."""

from pathlib import Path
import argparse
import json
from datetime import datetime, timezone

from metroinduct_ml.mmts_synthetic.forecasting import run_mmts_synthetic_experiment, validate_mmts_synthetic_training_eligibility
from metroinduct_ml.experiments.runner import PrototypeTrainingBlockedError, SyntheticPipelineTrainingBlockedError


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATASET = ROOT / "data" / "processed" / "passenger_demand" / "synthetic" / "synthetic_station_demand.csv"
DEFAULT_OUTPUT = ROOT / "ml" / "experiments" / "mmts_synthetic"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--validate-only", action="store_true", help="Evaluate the synthetic-only integrity policy without fitting a model.")
    args = parser.parse_args()
    if args.validate_only:
        preflight = validate_mmts_synthetic_training_eligibility(args.dataset)
        gate = preflight["synthetic_pipeline_gate"]
        status = {
            "dataset_id": "DATASET_03", "data_provenance": "SYNTHETIC",
            "training_mode": "MMTS_SYNTHETIC_STATION_ACTIVITY_EXPERIMENTAL",
            "eligibility_policy": "SYNTHETIC_PIPELINE_DEVELOPMENT",
            "status": gate["status"], "model_trained": False,
            "synthetic_pipeline_training_eligible": gate["synthetic_pipeline_training_eligible"],
            "prototype_training_eligible": False,
            "station_aware_flags_retained": gate["station_aware_flags_retained"],
            "genuine_quality_gate": preflight["genuine_data_quality_gate"],
            "blocking_reasons": list(gate["reasons"]),
            "dataset_sha256": preflight["station_csv_sha256"],
            "reported_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        status_path = args.dataset.resolve().parent / "dataset_03_xgboost_integration_status.json"
        status_path.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")
        public_path = ROOT / "public" / "datasets" / "mmts_dataset_03_xgboost_status.json"
        public_path.parent.mkdir(parents=True, exist_ok=True)
        public_path.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")
        print(f"Synthetic pipeline eligibility: {gate['status']}; model_trained=false; prototype_training_eligible=false")
        print(f"Station-aware flags retained for diagnostics: {gate['station_aware_flags_retained']}")
        for reason in gate["reasons"]:
            print(f"- {reason}")
        return 0 if gate["synthetic_pipeline_training_eligible"] else 2
    try:
        result = run_mmts_synthetic_experiment(args.dataset, args.output)
    except (PrototypeTrainingBlockedError, SyntheticPipelineTrainingBlockedError) as error:
        status = {
            "dataset_id": "DATASET_03",
            "data_provenance": "SYNTHETIC",
            "training_mode": "MMTS_SYNTHETIC_STATION_ACTIVITY_EXPERIMENTAL",
            "status": "BLOCKED_BY_EXISTING_QUALITY_GATE" if isinstance(error, PrototypeTrainingBlockedError) else "BLOCKED_BY_SYNTHETIC_INTEGRITY_POLICY",
            "eligibility_policy": "SYNTHETIC_PIPELINE_DEVELOPMENT",
            "model_trained": False,
            "prototype_training_eligible": False,
            "blocking_reasons": error.reasons,
            "gate_status": getattr(error, "gate_status", None),
            "reported_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        status_path = args.dataset.resolve().parent / "dataset_03_xgboost_integration_status.json"
        status_path.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")
        public_path = ROOT / "public" / "datasets" / "mmts_dataset_03_xgboost_status.json"
        public_path.parent.mkdir(parents=True, exist_ok=True)
        public_path.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")
        print("Synthetic XGBoost training was blocked by the existing quality gate; no model was fitted.")
        for reason in error.reasons:
            print(f"- {reason}")
        print(f"Status report: {status_path}")
        return 2
    report = result.get("report") if isinstance(result, dict) else None
    evaluation = report.get("evaluation", {}) if isinstance(report, dict) else {}
    shared = evaluation.get("shared_subset", {}) if isinstance(evaluation, dict) else {}
    dataset_report = report.get("dataset", {}) if isinstance(report, dict) else {}
    domain = report.get("domain_metadata", {}) if isinstance(report, dict) else {}
    experiment = report.get("experiment", {}) if isinstance(report, dict) else {}
    model = report.get("model", {}) if isinstance(report, dict) else {}
    run_relative = Path(str(result.get("run_directory"))).resolve().relative_to(ROOT.resolve()).as_posix()
    status = {
        "dataset_id": "DATASET_03",
        "data_provenance": "SYNTHETIC",
        "training_mode": "MMTS_SYNTHETIC_STATION_ACTIVITY_EXPERIMENTAL",
        "eligibility_policy": "SYNTHETIC_PIPELINE_DEVELOPMENT",
        "status": "SYNTHETIC_PIPELINE_TRAINING_COMPLETED",
        "model_trained": True,
        "prototype_training_eligible": False,
        "run_directory": run_relative,
        "run_id": experiment.get("run_id"),
        "report_path": f"{run_relative}/report.json",
        "target": "total_station_activity",
        "target_unit": domain.get("target_unit"),
        "forecast_horizon": domain.get("forecast_horizon"),
        "dataset_sha256": dataset_report.get("sha256"),
        "dataset_table_sha256": domain.get("dataset_table_sha256"),
        "random_seed": model.get("random_seed"),
        "model_artifact": model.get("model_artifact"),
        "split": report.get("split") if isinstance(report, dict) else None,
        "evaluation_details_artifact": "synthetic_evaluation_details.json",
        "synthetic_pipeline_gate": report.get("dataset", {}).get("synthetic_pipeline_gate") if isinstance(report, dict) and isinstance(report.get("dataset"), dict) else None,
        "metrics": {
            "evaluation_rows": shared.get("row_count"),
            "baseline": shared.get("baseline_metrics"),
            "xgboost": shared.get("xgboost_metrics"),
            "difference_xgboost_minus_baseline": shared.get("difference_xgboost_minus_baseline"),
            "zero_actual_rows_excluded_from_mape": (shared.get("xgboost_metrics") or {}).get("mape_zero_target_exclusion_count") if isinstance(shared.get("xgboost_metrics"), dict) else None,
        },
        "reported_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    status_path = args.dataset.resolve().parent / "dataset_03_xgboost_integration_status.json"
    status_path.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")
    public_path = ROOT / "public" / "datasets" / "mmts_dataset_03_xgboost_status.json"
    public_path.parent.mkdir(parents=True, exist_ok=True)
    public_path.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")
    print(f"Synthetic-only experiment completed in {result.get('run_directory')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

