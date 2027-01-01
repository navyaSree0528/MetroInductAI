"""Isolated Hyderabad station-entry forecast status and inference endpoints."""

import csv
import json
from pathlib import Path
import tempfile
from typing import Annotated, Literal

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.config import Settings, get_settings
from metroinduct_ml.data.contracts import CsvInputError, CsvRowLimitError
from metroinduct_ml.hyderabad.forecasting import HyderabadForecastDataError, read_hyderabad_model_report

router = APIRouter(prefix="/forecasts/hyderabad", tags=["hyderabad-forecasts"])
CHUNK_SIZE = 64 * 1024
MAX_RETURNED_FORECASTS = 1000
MAX_EVALUATION_SAMPLE_ROWS = 100


class HyderabadForecastStatusResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["INSUFFICIENT_DATA", "NOT_TRAINED", "TRAINED", "NEEDS_REVIEW"]
    training_status: Literal["NOT_TRAINED", "TRAINED"]
    target_measurement: Literal["STATION_ENTRIES"]
    geography: Literal["HYDERABAD"] = "HYDERABAD"
    transport_system: Literal["HYDERABAD_MMTS"] = "HYDERABAD_MMTS"
    timezone: Literal["Asia/Kolkata"]
    forecast_horizon: Literal["one hour ahead per station/route series; no recursion"]
    operational_use_eligible: Literal[False] = False
    evaluation_status: Literal["NOT_EVALUATED", "INSUFFICIENT_DATA", "NEEDS_REVIEW", "VALIDATED", "FAILED"]
    message: str
    model_run_id: str | None = None
    source_dataset_id: str | None = None
    source_filename: str | None = None
    source_sha256: str | None = None
    source_verification_status: Literal["VERIFIED", "UNVERIFIED"] | None = None
    network_snapshot_reference: str | None = None
    dataset_validation_status: Literal["VALID", "INVALID", "NEEDS_REVIEW"] | None = None
    quality_gate_status: Literal["BLOCKED", "NEEDS_REVIEW", "QUALITY_CHECKS_PASSED"] | None = None
    quality_gate_reasons: list[str] = Field(default_factory=list)
    observed_hourly_coverage_percent: float | None = Field(default=None, ge=0, le=100)
    accepted_rows: int | None = Field(default=None, ge=0)
    rejected_rows: int | None = Field(default=None, ge=0)
    suspicious_rows: int | None = Field(default=None, ge=0)
    training_period_start_utc: str | None = None
    training_period_end_utc: str | None = None
    test_metrics: dict[str, object] | None = None
    evaluation_report: dict[str, object] | None = None
    test_prediction_samples: list[dict[str, object]] = Field(default_factory=list, max_length=MAX_EVALUATION_SAMPLE_ROWS)
    warnings: list[str] = Field(default_factory=list)


class HyderabadForecastResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    station_id: str
    route_id: str | None
    latest_observed_timestamp_utc: str
    predicted_timestamp_utc: str
    predicted_station_entries: float = Field(ge=0)


class HyderabadForecastRunResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["FORECASTED", "FORECASTED_NEEDS_REVIEW", "NO_PREDICTIONS"]
    prediction_run_id: str
    model_run_id: str
    model_artifact: str
    feature_schema_version: str
    target_measurement: Literal["PREDICTED_STATION_ENTRIES"]
    unit: Literal["passenger entries per station/route series per hour"]
    forecast_horizon: Literal["one hour ahead per station/route series; no recursion"]
    timezone: Literal["Asia/Kolkata"]
    input_sha256: str
    validation_status: Literal["VALID", "INVALID", "NEEDS_REVIEW"]
    quality_gate: dict[str, object]
    series_discovered: int = Field(ge=0)
    series_predicted: int = Field(ge=0)
    series_skipped: int = Field(ge=0)
    forecasts: list[HyderabadForecastResult] = Field(max_length=MAX_RETURNED_FORECASTS)
    warnings: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


def _latest_hyderabad_run_directory(settings: Settings) -> Path:
    root = settings.hyderabad_model_runs_directory
    if not root.is_dir():
        raise HTTPException(status_code=503, detail="No Hyderabad-specific XGBoost run directory is configured. No BMRCL model will be selected.")
    candidates = sorted(
        (path for path in root.iterdir() if path.is_dir() and not path.is_symlink()
         and path.name.startswith("hyderabad_run_") and (path / "report.json").is_file()
         and not (path / "report.json").is_symlink()),
        key=lambda path: path.name,
        reverse=True,
    )
    if not candidates:
        raise HTTPException(status_code=503, detail="No Hyderabad-specific model has been trained. A verified Hyderabad passenger dataset is not currently available; no fallback forecast was generated.")
    return candidates[0].resolve()


def _status_from_report(run_dir: Path) -> HyderabadForecastStatusResponse:
    try:
        report = read_hyderabad_model_report(run_dir)
    except (OSError, HyderabadForecastDataError) as error:
        return HyderabadForecastStatusResponse(
            status="NEEDS_REVIEW", training_status="TRAINED", target_measurement="STATION_ENTRIES",
            timezone="Asia/Kolkata", forecast_horizon="one hour ahead per station/route series; no recursion",
            evaluation_status="NEEDS_REVIEW",
            message="A Hyderabad run directory exists, but its report is invalid or does not satisfy the Hyderabad station-entry contract.",
            warnings=[str(error)],
        )
    experiment, dataset, split, domain = (report.get(key) for key in ("experiment", "dataset", "split", "domain_metadata"))
    if not all(isinstance(value, dict) for value in (experiment, dataset, split, domain)):
        return HyderabadForecastStatusResponse(
            status="NEEDS_REVIEW", training_status="TRAINED", target_measurement="STATION_ENTRIES",
            timezone="Asia/Kolkata", forecast_horizon="one hour ahead per station/route series; no recursion",
            evaluation_status="NEEDS_REVIEW",
            message="Hyderabad model metadata is incomplete; inference is blocked.",
        )
    provenance_status = domain.get("source_verification_status")
    if provenance_status not in {"VERIFIED", "UNVERIFIED"}:
        provenance_status = "UNVERIFIED"
    evaluation_report = report.get("hyderabad_evaluation")
    test_metrics = None
    if isinstance(evaluation_report, dict):
        partitions = evaluation_report.get("partitions")
        test_partition = partitions.get("test") if isinstance(partitions, dict) else None
        predictors = test_partition.get("predictors") if isinstance(test_partition, dict) else None
        xgboost = predictors.get("xgboost") if isinstance(predictors, dict) else None
        xgboost_metrics = xgboost.get("common_subset_metrics") if isinstance(xgboost, dict) else None
        if isinstance(xgboost_metrics, dict):
            # Keep the legacy summary field sourced from the Hyderabad evaluator's
            # exact shared test subset; the detailed report remains authoritative.
            test_metrics = xgboost_metrics
    test = split.get("test")
    if not isinstance(test, dict):
        test = {}
    quality = dataset.get("quality_gate")
    if not isinstance(quality, dict):
        quality = {}
    validation_status = dataset.get("validation_status")
    if validation_status not in {"VALID", "INVALID", "NEEDS_REVIEW"}:
        validation_status = None
    quality_status = quality.get("status")
    if quality_status not in {"BLOCKED", "NEEDS_REVIEW", "QUALITY_CHECKS_PASSED"}:
        quality_status = None
    gate_reasons = quality.get("reasons") if isinstance(quality.get("reasons"), list) else []
    prototype_eligible = quality.get("prototype_training_eligible") is True
    evaluation_status = evaluation_report.get("evaluation_status") if isinstance(evaluation_report, dict) else "NOT_EVALUATED"
    if evaluation_status not in {"NOT_EVALUATED", "INSUFFICIENT_DATA", "NEEDS_REVIEW", "VALIDATED", "FAILED"}:
        evaluation_status = "NEEDS_REVIEW"
    ready = provenance_status == "VERIFIED" and prototype_eligible and evaluation_status == "VALIDATED"
    test_samples = _load_test_prediction_samples(run_dir, evaluation_report) if isinstance(evaluation_report, dict) else []
    return HyderabadForecastStatusResponse(
        status="TRAINED" if ready else "NEEDS_REVIEW",
        training_status="TRAINED", target_measurement="STATION_ENTRIES", timezone="Asia/Kolkata",
        forecast_horizon="one hour ahead per station/route series; no recursion", operational_use_eligible=False,
        evaluation_status=evaluation_status,
        message="Hyderabad MMTS station-entry model artifact found and its recorded gate/provenance are eligible for prototype inference. Predictions remain station entries and are not train occupancy or train-load demand." if ready else "Hyderabad MMTS artifact exists, but provenance or the recorded dataset quality gate requires review; inference is blocked.",
        model_run_id=str(experiment.get("run_id")) if experiment.get("run_id") else None,
        source_dataset_id=str(domain.get("dataset_id")) if domain.get("dataset_id") else None,
        source_filename=str(dataset.get("source_filename")) if dataset.get("source_filename") else None,
        source_sha256=str(dataset.get("sha256")) if dataset.get("sha256") else None,
        source_verification_status=provenance_status,
        network_snapshot_reference=str(domain.get("network_snapshot_reference")) if domain.get("network_snapshot_reference") else None,
        dataset_validation_status=validation_status,
        quality_gate_status=quality_status,
        quality_gate_reasons=[str(reason) for reason in gate_reasons if isinstance(reason, str)],
        observed_hourly_coverage_percent=dataset.get("observed_hourly_coverage_percent") if isinstance(dataset.get("observed_hourly_coverage_percent"), (int, float)) else None,
        accepted_rows=dataset.get("accepted_rows") if isinstance(dataset.get("accepted_rows"), int) else None,
        rejected_rows=dataset.get("rejected_rows") if isinstance(dataset.get("rejected_rows"), int) else None,
        suspicious_rows=dataset.get("suspicious_count") if isinstance(dataset.get("suspicious_count"), int) else None,
        training_period_start_utc=str(split.get("train", {}).get("start_timestamp")) if isinstance(split.get("train"), dict) and split.get("train", {}).get("start_timestamp") else None,
        training_period_end_utc=str(test.get("end_timestamp")) if test.get("end_timestamp") else None,
        test_metrics=test_metrics if isinstance(test_metrics, dict) else None,
        evaluation_report=evaluation_report if isinstance(evaluation_report, dict) else None,
        test_prediction_samples=test_samples,
        warnings=["This model is not eligible for operational use.", "Station-entry predictions are not train occupancy and are not connected to the train allocator."],
    )


def _load_test_prediction_samples(run_dir: Path, evaluation: dict[str, object]) -> list[dict[str, object]]:
    if evaluation.get("evaluation_predictions_artifact") != "evaluation_rows.csv":
        return []
    path = run_dir / "evaluation_rows.csv"
    if not path.is_file() or path.is_symlink() or path.resolve().parent != run_dir.resolve():
        return []
    rows: list[dict[str, object]] = []
    try:
        with path.open("r", newline="", encoding="utf-8") as stream:
            for row in csv.DictReader(stream):
                if row.get("split") != "test":
                    continue
                rows.append({
                    "timestamp_utc": row.get("timestamp_utc", ""),
                    "station_id": row.get("station_id", ""),
                    "route_id": row.get("route_id") or None,
                    "actual_station_entries": float(row["actual_station_entries"]),
                    "xgboost_predicted_station_entries": float(row["xgboost_predicted_station_entries"]),
                })
                if len(rows) >= MAX_EVALUATION_SAMPLE_ROWS:
                    break
    except (OSError, ValueError, KeyError):
        return []
    return rows


@router.get("/status", response_model=HyderabadForecastStatusResponse)
def get_hyderabad_forecast_status() -> HyderabadForecastStatusResponse:
    settings = get_settings()
    try:
        run_dir = _latest_hyderabad_run_directory(settings)
    except HTTPException as error:
        if error.status_code == 503:
            return HyderabadForecastStatusResponse(
                status="INSUFFICIENT_DATA", training_status="NOT_TRAINED", target_measurement="STATION_ENTRIES",
                timezone="Asia/Kolkata", forecast_horizon="one hour ahead per station/route series; no recursion",
                evaluation_status="INSUFFICIENT_DATA",
                operational_use_eligible=False,
                message="No verified Hyderabad MMTS passenger dataset or MMTS-specific model is currently available. HMRL GTFS and the BMRCL model are kept separate and are not used.",
                warnings=["HMRL GTFS describes a separate Hyderabad Metro Rail network and contains no passenger demand.", "No training or fallback prediction was run."],
            )
        raise
    return _status_from_report(run_dir)


async def _read_limited_upload(upload: UploadFile, maximum_bytes: int) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > maximum_bytes:
            raise HTTPException(status_code=413, detail="CSV exceeds the configured upload limit.")
        chunks.append(chunk)
    if total == 0:
        raise HTTPException(status_code=400, detail="Uploaded CSV is empty.")
    return b"".join(chunks)


@router.post("/run", response_model=HyderabadForecastRunResponse)
async def run_hyderabad_forecast(
    file: Annotated[UploadFile, File(description="Validated hourly station-entry observations for Hyderabad inference.")],
    column_mapping: Annotated[str, Form()],
    measurement_type: Annotated[Literal["STATION_ENTRIES"], Form()],
    network_snapshot_reference: Annotated[str, Form(min_length=1)],
) -> HyderabadForecastRunResponse:
    settings = get_settings()
    run_dir = _latest_hyderabad_run_directory(settings)
    try:
        report = read_hyderabad_model_report(run_dir)
    except (OSError, HyderabadForecastDataError) as error:
        raise HTTPException(status_code=503, detail="The newest Hyderabad model artifact is invalid; inference is blocked rather than selecting an older or BMRCL model.") from error
    domain = report.get("domain_metadata")
    if not isinstance(domain, dict) or domain.get("source_verification_status") != "VERIFIED":
        raise HTTPException(status_code=503, detail="Hyderabad model provenance is unverified; inference is unavailable pending review.")
    dataset = report.get("dataset")
    quality = dataset.get("quality_gate") if isinstance(dataset, dict) else None
    if not isinstance(quality, dict) or quality.get("prototype_training_eligible") is not True:
        raise HTTPException(status_code=503, detail="The model's saved dataset quality gate does not approve prototype inference.")
    evaluation = report.get("hyderabad_evaluation")
    if not isinstance(evaluation, dict) or evaluation.get("evaluation_status") != "VALIDATED":
        raise HTTPException(status_code=503, detail="The Hyderabad model has not passed its saved evaluation and validation checks.")
    if domain.get("transport_system") != "HYDERABAD_MMTS" or domain.get("network_snapshot_system") != "HYDERABAD_MMTS":
        raise HTTPException(status_code=503, detail="Model artifact provenance is not Hyderabad MMTS. HMRL GTFS cannot be substituted without a validated cross-system mapping.")
    if domain.get("network_snapshot_reference") != network_snapshot_reference:
        raise HTTPException(status_code=422, detail="Input MMTS network snapshot does not match the model's recorded snapshot.")
    canonical_ids = domain.get("canonical_station_ids")
    if not isinstance(canonical_ids, list) or not canonical_ids or any(not isinstance(value, str) for value in canonical_ids):
        raise HTTPException(status_code=503, detail="Hyderabad model report has no valid canonical station registry.")
    canonical_route_ids = domain.get("canonical_route_ids")
    if not isinstance(canonical_route_ids, list) or any(not isinstance(value, str) for value in canonical_route_ids):
        raise HTTPException(status_code=503, detail="Hyderabad model report has no valid canonical route registry.")
    try:
        mapping = DatasetColumnMapping.model_validate(json.loads(column_mapping))
    except (json.JSONDecodeError, ValidationError, TypeError) as error:
        raise HTTPException(status_code=422, detail="Column mapping is invalid or incomplete.") from error
    if not mapping.station_level or mapping.station_id is None:
        raise HTTPException(status_code=422, detail="Hyderabad station-entry inference requires a station-level canonical station ID.")
    raw_bytes = await _read_limited_upload(file, settings.max_upload_bytes)
    filename = Path(file.filename or "hyderabad-input.csv").name or "hyderabad-input.csv"
    await file.close()
    try:
        text = raw_bytes.decode("utf-8-sig", errors="strict")
        from metroinduct_ml.data.loader import load_csv_text
        document = load_csv_text(text, max_rows=settings.max_csv_rows)
        station_index = document.headers.index(mapping.station_id)
        submitted_station_ids = {row[station_index].strip() for row in document.rows if station_index < len(row) and row[station_index].strip()}
        submitted_route_ids: set[str] = set()
        if mapping.route_id:
            route_index = document.headers.index(mapping.route_id)
            submitted_route_ids = {row[route_index].strip() for row in document.rows if route_index < len(row) and row[route_index].strip()}
    except (UnicodeDecodeError, CsvInputError, CsvRowLimitError, ValueError) as error:
        raise HTTPException(status_code=422, detail="Hyderabad inference CSV or station mapping is invalid.") from error
    unknown_ids = sorted(submitted_station_ids - set(canonical_ids))
    if unknown_ids:
        raise HTTPException(status_code=422, detail="CSV contains station IDs outside the model's canonical MMTS registry: " + ", ".join(unknown_ids[:10]))
    unknown_input_routes = sorted(submitted_route_ids - set(canonical_route_ids))
    if unknown_input_routes:
        raise HTTPException(status_code=422, detail="CSV contains route IDs outside the model's canonical MMTS registry: " + ", ".join(unknown_input_routes[:10]))
    try:
        from metroinduct_ml.inference.artifacts import InferenceArtifactError, load_inference_model
        from metroinduct_ml.inference.pipeline import run_prediction
        bundle = load_inference_model(run_dir)
        if bundle.timezone_offset_minutes != 330:
            raise InferenceArtifactError("Hyderabad inference requires the Asia/Kolkata UTC+05:30 model contract.")
        unknown_routes = submitted_route_ids - {value for value in bundle.encoder.route_categories if isinstance(value, str)}
        if unknown_routes:
            raise ValueError("Input contains route IDs outside the model's route vocabulary: " + ", ".join(sorted(unknown_routes)[:10]))
        with tempfile.TemporaryDirectory(prefix="metroinduct-hyderabad-forecast-") as temporary_directory:
            csv_path = Path(temporary_directory) / filename
            csv_path.write_bytes(raw_bytes)
            result = run_prediction(
                csv_path=csv_path, mapping=mapping, model_run_directory=run_dir,
                output_directory=settings.hyderabad_forecast_predictions_directory,
                timezone_offset_minutes=330, max_rows=settings.max_csv_rows, max_bytes=settings.max_upload_bytes,
            )
    except ImportError as error:
        raise HTTPException(status_code=503, detail="XGBoost inference dependencies are unavailable.") from error
    except InferenceArtifactError as error:
        raise HTTPException(status_code=503, detail="The Hyderabad model artifact is invalid or incompatible; no fallback model was used.") from error
    except (CsvInputError, CsvRowLimitError, UnicodeDecodeError, ValueError) as error:
        raise HTTPException(status_code=422, detail="Hyderabad forecast input is invalid or incompatible with the saved model.") from error
    except OSError as error:
        raise HTTPException(status_code=503, detail="Hyderabad forecast artifacts could not be read or written locally.") from error
    except Exception as error:
        raise HTTPException(status_code=503, detail="Hyderabad forecast execution failed. No fallback forecast was used.") from error
    summary = result.get("summary")
    predictions = result.get("predictions")
    if not isinstance(summary, dict) or not isinstance(predictions, list):
        raise HTTPException(status_code=503, detail="Hyderabad inference returned an incomplete result.")
    source = summary.get("input")
    model = summary.get("model")
    if not isinstance(source, dict) or not isinstance(model, dict):
        raise HTTPException(status_code=503, detail="Hyderabad inference metadata is incomplete.")
    status = "NO_PREDICTIONS" if not predictions else ("FORECASTED" if source.get("validation_status") == "VALID" else "FORECASTED_NEEDS_REVIEW")
    forecasts = [{
        "station_id": row["station_id"], "route_id": row.get("route_id") or None,
        "latest_observed_timestamp_utc": row["latest_observed_timestamp"],
        "predicted_timestamp_utc": row["predicted_timestamp"],
        "predicted_station_entries": row["predicted_passenger_demand"],
    } for row in predictions[:MAX_RETURNED_FORECASTS]]
    return HyderabadForecastRunResponse.model_validate({
        "status": status, "prediction_run_id": summary["prediction_run_id"], "model_run_id": model["run_id"],
        "model_artifact": model["artifact"], "feature_schema_version": model["feature_schema_version"],
        "target_measurement": "PREDICTED_STATION_ENTRIES", "unit": "passenger entries per station/route series per hour",
        "forecast_horizon": "one hour ahead per station/route series; no recursion", "timezone": "Asia/Kolkata",
        "input_sha256": source["sha256"], "validation_status": source["validation_status"], "quality_gate": source["quality_gate"],
        "series_discovered": summary["series_discovered"], "series_predicted": summary["series_predicted"],
        "series_skipped": summary["series_skipped"], "forecasts": forecasts,
        "warnings": summary["warnings"],
        "limitations": [
            "Output is predicted station-entry count per station/route series for one hour; it is not train occupancy, route-segment load, or system-wide demand.",
            "The uploaded input's provenance is not independently verified by inference.",
            "A model run does not establish operational readiness. This forecast is not connected to train induction allocation.",
        ],
    })
