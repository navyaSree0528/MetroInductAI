"""Explicit offline adapter from Dataset 03 into the shared XGBoost runner."""

from __future__ import annotations

from dataclasses import asdict, replace
import csv
from datetime import datetime
import hashlib
import json
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.data.loader import load_csv_text
from metroinduct_ml.data.quality_gate import evaluate_dataset_quality_gate
from metroinduct_ml.data.validation import validate_dataset
from metroinduct_ml.experiments.config import ExperimentConfig
from metroinduct_ml.evaluation.metrics import compute_metrics


class SyntheticMmtsForecastError(ValueError):
    """Dataset 03 metadata or station-entry contract is not satisfied."""


def _prediction_group(rows: list[dict[str, str]]) -> dict[str, Any]:
    baseline = [(float(row["actual"]), float(row["baseline_prediction"])) for row in rows]
    xgboost = [(float(row["actual"]), float(row["xgboost_prediction"])) for row in rows]
    baseline_metrics = asdict(compute_metrics(baseline))
    xgboost_metrics = asdict(compute_metrics(xgboost))
    return {
        "row_count": len(rows),
        "baseline_metrics": baseline_metrics,
        "xgboost_metrics": xgboost_metrics,
        "difference_xgboost_minus_baseline": {
            name: (None if baseline_metrics[name] is None or xgboost_metrics[name] is None
                   else xgboost_metrics[name] - baseline_metrics[name])
            for name in ("mae", "rmse", "wape_percent", "mape_percent")
        },
    }


def _write_synthetic_evaluation_details(run_directory: Path, report: dict[str, Any]) -> dict[str, Any]:
    artifact_name = report.get("evaluation", {}).get("predictions_artifact")
    if artifact_name != "evaluation_predictions.csv":
        raise SyntheticMmtsForecastError("The experiment did not produce the required held-out prediction artifact.")
    artifact_path = run_directory / artifact_name
    try:
        with artifact_path.open("r", encoding="utf-8", newline="") as stream:
            rows = list(csv.DictReader(stream))
    except OSError as error:
        raise SyntheticMmtsForecastError("Held-out prediction artifact is unavailable.") from error
    local_zone = ZoneInfo("Asia/Kolkata")
    by_station: dict[str, list[dict[str, str]]] = {}
    by_hour: dict[str, list[dict[str, str]]] = {}
    by_weekday: dict[str, list[dict[str, str]]] = {}
    for row in rows:
        station = row.get("station_id", "")
        timestamp = datetime.fromisoformat(row["timestamp_utc"].replace("Z", "+00:00")).astimezone(local_zone)
        by_station.setdefault(station, []).append(row)
        by_hour.setdefault(f"{timestamp.hour:02d}", []).append(row)
        by_weekday.setdefault(timestamp.strftime("%A"), []).append(row)
    details = {
        "designation": "SYNTHETIC",
        "dataset_id": "DATASET_03",
        "target": "total_station_activity",
        "target_unit": "simulated station passenger activity per station-hour; not onboard occupancy",
        "forecast_horizon": "one hour ahead per station series; rolling evaluation",
        "evaluation_rows": len(rows),
        "zero_actual_rows_excluded_from_mape": sum(float(row["actual"]) == 0 for row in rows),
        "grouping_timezone": "Asia/Kolkata",
        "by_station": {key: _prediction_group(group) for key, group in sorted(by_station.items())},
        "by_local_hour": {key: _prediction_group(group) for key, group in sorted(by_hour.items())},
        "by_local_weekday": {key: _prediction_group(by_weekday[key]) for key in (
            "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"
        ) if key in by_weekday},
        "limitations": [
            "All targets and results are generated from synthetic simulation assumptions, not observed MMTS passenger counts.",
            "MAPE excludes zero actual targets; MAE, RMSE and WAPE include them.",
            "The one-hour-ahead test is chronological and rolling: prior observed synthetic targets are available as time advances.",
            "The test period is a held-out chronological time interval, not independent real-world service scenarios.",
        ],
    }
    output_path = run_directory / "synthetic_evaluation_details.json"
    output_path.write_text(json.dumps(details, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    report["synthetic_evaluation_details"] = {
        "artifact": output_path.name,
        "prediction_rows_artifact": artifact_path.name,
        "grouping_timezone": details["grouping_timezone"],
        "evaluation_rows": details["evaluation_rows"],
        "zero_actual_rows_excluded_from_mape": details["zero_actual_rows_excluded_from_mape"],
    }
    report_path = run_directory / "report.json"
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    return details


def validate_mmts_synthetic_training_eligibility(csv_path: str | Path) -> dict[str, Any]:
    """Run both gates without fitting a model or writing an experiment artifact."""
    source = Path(csv_path).expanduser().resolve(strict=True)
    manifest_path = source.parent / "dataset_03_summary.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise SyntheticMmtsForecastError("Dataset 03 summary manifest is unreadable.") from error
    if not isinstance(manifest, dict) or manifest.get("dataset_id") != "DATASET_03" or manifest.get("data_provenance") != "SYNTHETIC":
        raise SyntheticMmtsForecastError("Only explicitly synthetic Dataset 03 may use this training entry point.")
    raw = source.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    expected = manifest.get("files", {}).get(source.name) if isinstance(manifest.get("files"), dict) else None
    if digest != expected:
        raise SyntheticMmtsForecastError("Station CSV SHA-256 does not match the Dataset 03 manifest.")
    output_hashes = manifest.get("files") if isinstance(manifest.get("files"), dict) else {}
    required_tables = ("synthetic_station_demand.csv", "synthetic_od_demand.csv", "synthetic_section_loads.csv")
    tables_hash_verified = all(
        isinstance(output_hashes.get(name), str)
        and (source.parent / name).is_file()
        and hashlib.sha256((source.parent / name).read_bytes()).hexdigest() == output_hashes.get(name)
        for name in required_tables
    )
    mapping = DatasetColumnMapping(timestamp="timestamp_local", passenger_count="total_station_activity", station_id="station_id", data_source="data_provenance")
    document = load_csv_text(raw.decode("utf-8-sig"), max_rows=int(manifest["station_hour_records"]) + 1)
    report, accepted, _ = validate_dataset(
        document, mapping, dataset_id="DATASET_03", timezone_offset_minutes=330,
        interval_minutes=60, dataset_name=source.name,
    )
    from metroinduct_ml.mmts_synthetic.quality_gate import evaluate_synthetic_pipeline_gate

    synthetic_gate = evaluate_synthetic_pipeline_gate(
        report, accepted, manifest, source_sha256=digest, expected_sha256=str(expected or ""),
        generated_tables_hash_verified=tables_hash_verified,
    )
    return {
        "dataset_id": "DATASET_03",
        "data_provenance": "SYNTHETIC",
        "station_csv_sha256": digest,
        "validation": asdict(report),
        "genuine_data_quality_gate": evaluate_dataset_quality_gate(report),
        "synthetic_pipeline_gate": synthetic_gate.to_dict(),
    }


def run_mmts_synthetic_experiment(
    csv_path: str | Path,
    output_dir: str | Path,
    *,
    config: ExperimentConfig | None = None,
) -> dict[str, Any]:
    """Run the existing chronological XGBoost experiment on synthetic MMTS rows.

    This explicit entry point never selects or replaces the existing HMRL or
    BMRCL artifacts. Each call to the shared runner writes a new experiment run.
    """
    source = Path(csv_path).expanduser().resolve(strict=True)
    manifest_path = source.parent / "dataset_03_summary.json"
    if not manifest_path.is_file():
        raise SyntheticMmtsForecastError("Dataset 03 summary manifest is required beside the station CSV.")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise SyntheticMmtsForecastError("Dataset 03 summary manifest is unreadable.") from error
    if not isinstance(manifest, dict) or manifest.get("dataset_id") != "DATASET_03" or manifest.get("data_provenance") != "SYNTHETIC":
        raise SyntheticMmtsForecastError("Only explicitly synthetic Dataset 03 may use this training entry point.")
    expected_hash = (manifest.get("files") or {}).get(source.name) if isinstance(manifest.get("files"), dict) else None
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if not isinstance(expected_hash, str) or digest != expected_hash:
        raise SyntheticMmtsForecastError("Station CSV hash does not match the Dataset 03 manifest.")
    if manifest.get("measurement_type") != "STATION_PASSENGER_ACTIVITY_SIMULATED":
        raise SyntheticMmtsForecastError("Dataset 03 target measurement is not the expected station-activity simulation.")
    output_hashes = manifest.get("files") if isinstance(manifest.get("files"), dict) else {}
    required_tables = ("synthetic_station_demand.csv", "synthetic_od_demand.csv", "synthetic_section_loads.csv")
    tables_hash_verified = all(
        isinstance(output_hashes.get(name), str)
        and (source.parent / name).is_file()
        and hashlib.sha256((source.parent / name).read_bytes()).hexdigest() == output_hashes.get(name)
        for name in required_tables
    )
    if not tables_hash_verified:
        raise SyntheticMmtsForecastError("One or more generated Dataset 03 table hashes do not match the manifest.")

    base = config or ExperimentConfig()
    seed = int(manifest["random_seed"])
    settings = replace(
        base,
        timezone_offset_minutes=330,
        interval_minutes=60,
        random_seed=seed,
        max_rows=max(base.max_rows, int(manifest["station_hour_records"]) + 1),
        max_upload_bytes=max(base.max_upload_bytes, source.stat().st_size + 1),
        xgboost_parameters={**base.xgboost_parameters, "random_state": seed},
    )
    settings.validate()
    mapping = DatasetColumnMapping(
        timestamp="timestamp_local",
        passenger_count="total_station_activity",
        station_id="station_id",
        station_level=True,
        data_source="data_provenance",
    )
    domain_metadata: dict[str, object] = {
        # Keep synthetic Dataset 03 geography explicit in artifacts and UI.
        # This is descriptive provenance, not a claim of observed MMTS data.
        "geography": "Hyderabad MMTS (synthetic scenario)",
        "transport_system": "SYNTHETIC_SCENARIO",
        "dataset_id": "DATASET_03",
        "dataset_designation": "SYNTHETIC",
        "data_provenance": "SYNTHETIC",
        "source_verification_status": "NOT_APPLICABLE",
        "use_scope": "DEMONSTRATION_ONLY",
        "simulation_version": manifest.get("simulation_version"),
        "simulation_seed": seed,
        "target_measurement": "STATION_PASSENGER_ACTIVITY_SIMULATED",
        "target_unit": "simulated station passenger activity per station-hour; not onboard occupancy",
        "source_sha256": digest,
        "dataset_table_sha256": dict(manifest["files"]),
        "source_manifest": str(manifest_path.name),
        "generated_tables_hash_verified": tables_hash_verified,
        "synthetic_manifest": manifest,
        "canonical_station_ids": sorted(manifest["summary_statistics"]["station_mean_activity"]),
        "timezone": "Asia/Kolkata",
        "period_start_local": manifest.get("period_start_local"),
        "period_end_local": manifest.get("period_end_local"),
        "operational_use_eligible": False,
        "forecast_horizon": "one hour ahead per station series; no recursive 24-hour forecast",
        "split_method": "shared runner chronological train/validation/test split",
    }
    from metroinduct_ml.experiments.runner import run_experiment

    result = run_experiment(
        source,
        mapping,
        output_dir,
        config=settings,
        run_id_prefix="mmts_synth_run_",
        training_mode="MMTS_SYNTHETIC_STATION_ACTIVITY_EXPERIMENTAL",
        domain_metadata=domain_metadata,
        training_eligibility_policy="SYNTHETIC_PIPELINE_DEVELOPMENT",
    )
    report = result.get("report")
    run_directory = Path(str(result.get("run_directory", "")))
    if not isinstance(report, dict) or not run_directory.is_dir():
        raise SyntheticMmtsForecastError("Synthetic experiment did not return a verifiable run directory and report.")
    details = _write_synthetic_evaluation_details(run_directory, report)
    report["synthetic_evaluation_details_payload"] = details
    report_path = run_directory / "report.json"
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    result["report"] = report
    return result

