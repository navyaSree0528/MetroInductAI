"""Upload-based access to the existing local XGBoost inference pipeline."""

import json
from pathlib import Path
import tempfile
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import ValidationError

from metroinduct_ml.api.schemas import DatasetColumnMapping, ForecastModelEvaluation, ForecastRunResponse
from metroinduct_ml.config import Settings, get_settings
from metroinduct_ml.data.contracts import CsvInputError, CsvRowLimitError

router = APIRouter(prefix="/forecasts", tags=["forecasts"])
CHUNK_SIZE = 64 * 1024
MAX_RETURNED_FORECASTS = 10
MAX_MODEL_REPORT_BYTES = 1 * 1024 * 1024


def _latest_model_run_directory(settings: Settings) -> Path:
    root = settings.model_runs_directory
    if not root.is_dir():
        raise HTTPException(
            status_code=503,
            detail="No model-run directory is available. Configure METROINDUCT_ML_MODEL_RUNS_DIR to a directory containing a saved compatible XGBoost run.",
        )
    candidates = sorted(
        (
            path for path in root.iterdir()
            if path.is_dir() and not path.is_symlink() and path.name.startswith("run_")
            and (path / "report.json").is_file() and not (path / "report.json").is_symlink()
        ),
        key=lambda path: path.name,
        reverse=True,
    )
    if not candidates:
        raise HTTPException(
            status_code=503,
            detail="No saved XGBoost model run was found. Configure a compatible run directory; no model was trained and no fallback forecast was used.",
        )
    # Use the newest saved run only. If it is incompatible or corrupt, fail clearly
    # rather than silently selecting an older model.
    return candidates[0].resolve()


def _saved_model_evaluation(model_run_directory: Path, model_run_id: str) -> ForecastModelEvaluation | None:
    """Read verified aggregate test metrics only; never infer or fabricate pairs."""
    report_path = model_run_directory / "report.json"
    try:
        if report_path.is_symlink() or report_path.stat().st_size > MAX_MODEL_REPORT_BYTES:
            return None
        report = json.loads(report_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return None
    if not isinstance(report, dict):
        return None

    try:
        experiment = report["experiment"]
        dataset = report["dataset"]
        split = report["split"]
        evaluation = report["evaluation"]
        model = report["model"]
        if not all(isinstance(value, dict) for value in (experiment, dataset, split, evaluation, model)):
            return None
        test = split["test"]
        if not isinstance(test, dict) or experiment.get("run_id") != model_run_id:
            return None
        test_rows = test["row_count"]
        test_timestamps = test["unique_timestamp_count"]
        baseline = evaluation["baseline_available_rows"]
        xgboost = evaluation["xgboost_available_rows"]
        shared = evaluation["shared_subset"]
        if not all(isinstance(value, dict) for value in (baseline, xgboost, shared)):
            return None
        # Available-row metrics are correct for the shared test set only when
        # both predictors cover every target row with no skips.
        for predictor in (baseline, xgboost):
            if (
                predictor.get("evaluation_rows") != test_rows
                or predictor.get("prediction_rows") != test_rows
                or predictor.get("skipped_prediction_rows") != 0
            ):
                return None
        if shared.get("row_count") != test_rows:
            return None
        source_filename = dataset["source_filename"]
        source_sha256 = dataset["sha256"]
        validation_status = dataset["validation_status"]
        feature_schema_version = model["feature_schema_version"]
        if not isinstance(source_filename, str) or Path(source_filename).name != source_filename:
            return None
        if not isinstance(source_sha256, str) or len(source_sha256) != 64 or any(char not in "0123456789abcdef" for char in source_sha256):
            return None
        if validation_status not in {"VALID", "NEEDS_REVIEW"}:
            return None
        return ForecastModelEvaluation.model_validate({
            "model_run_id": model_run_id,
            "source_filename": source_filename,
            "source_sha256": source_sha256,
            "source_validation_status": validation_status,
            "feature_schema_version": feature_schema_version,
            "test_period_start_timestamp_utc": test["start_timestamp"],
            "test_period_end_timestamp_utc": test["end_timestamp"],
            "test_unique_timestamp_count": test_timestamps,
            "test_row_count": test_rows,
            "same_rows_for_both_predictors": True,
            "baseline_method": "station_route_specific_hour_of_week_mean",
            "baseline_metrics": baseline["metrics"],
            "xgboost_metrics": xgboost["metrics"],
            "actual_prediction_pairs_included": False,
        })
    except (KeyError, TypeError, ValueError):
        return None


async def _read_limited_upload(upload: UploadFile, maximum_bytes: int) -> bytes:
    chunks: list[bytes] = []
    size = 0
    while True:
        chunk = await upload.read(CHUNK_SIZE)
        if not chunk:
            break
        size += len(chunk)
        if size > maximum_bytes:
            raise HTTPException(status_code=413, detail="CSV exceeds the configured upload limit.")
        chunks.append(chunk)
    if size == 0:
        raise HTTPException(status_code=400, detail="Uploaded CSV is empty.")
    return b"".join(chunks)


@router.post("/run", response_model=ForecastRunResponse)
async def run_uploaded_forecast(
    file: Annotated[UploadFile, File(description="Historical CSV used as input to the saved XGBoost model.")],
    column_mapping: Annotated[str, Form(description="JSON column mapping for the source CSV.")],
    timezone_offset_minutes: Annotated[int, Form(ge=-840, le=840)] = 330,
) -> ForecastRunResponse:
    settings = get_settings()
    model_run_directory = _latest_model_run_directory(settings)
    try:
        raw_bytes = await _read_limited_upload(file, settings.max_upload_bytes)
    finally:
        await file.close()

    try:
        csv_text = raw_bytes.decode("utf-8-sig", errors="strict")
    except UnicodeDecodeError as error:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded.") from error

    try:
        mapping = DatasetColumnMapping.model_validate(json.loads(column_mapping))
    except (json.JSONDecodeError, ValidationError, TypeError) as error:
        raise HTTPException(status_code=422, detail="Column mapping is invalid or incomplete.") from error
    if mapping.station_id is None or not mapping.station_level:
        raise HTTPException(
            status_code=422,
            detail="Next-hour model inference requires a station identifier column mapped as station-level data.",
        )

    try:
        from metroinduct_ml.inference.artifacts import InferenceArtifactError
        from metroinduct_ml.inference.pipeline import run_prediction
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="XGBoost inference dependencies are unavailable. Install the existing ML experiment dependencies to enable forecast runs.",
        ) from error

    filename = Path(file.filename or "uploaded.csv").name or "uploaded.csv"
    try:
        with tempfile.TemporaryDirectory(prefix="metroinduct-forecast-") as temporary_directory:
            csv_path = Path(temporary_directory) / filename
            csv_path.write_bytes(raw_bytes)
            result = run_prediction(
                csv_path=csv_path,
                mapping=mapping,
                model_run_directory=model_run_directory,
                output_directory=settings.forecast_predictions_directory,
                timezone_offset_minutes=timezone_offset_minutes,
                max_rows=settings.max_csv_rows,
                max_bytes=settings.max_upload_bytes,
            )
    except InferenceArtifactError as error:
        raise HTTPException(
            status_code=503,
            detail="The newest saved model artifact is incompatible or invalid. Check its report and feature schema; no fallback model was selected.",
        ) from error
    except CsvRowLimitError as error:
        raise HTTPException(status_code=413, detail="CSV exceeds the configured row limit.") from error
    except (CsvInputError, UnicodeDecodeError, ValueError) as error:
        raise HTTPException(
            status_code=422,
            detail="Forecast input is invalid or incompatible with the saved model. Check the column mapping and use the model's recorded timezone.",
        ) from error
    except OSError as error:
        raise HTTPException(status_code=503, detail="Forecast artifacts could not be read or written locally.") from error
    except Exception as error:
        raise HTTPException(status_code=503, detail="Forecast execution failed. Check backend logs and model configuration; no fallback forecast was used.") from error

    summary = result["summary"]
    if not isinstance(summary, dict):
        raise HTTPException(status_code=503, detail="The inference pipeline returned incomplete run metadata.")
    source = summary["input"]
    model = summary["model"]
    predictions = result["predictions"]
    if not isinstance(source, dict) or not isinstance(model, dict) or not isinstance(predictions, list):
        raise HTTPException(status_code=503, detail="The inference pipeline returned an unsupported result structure.")

    ranked = sorted(
        predictions,
        key=lambda row: (
            -float(row["predicted_passenger_demand"]),
            str(row["station_id"]).casefold(),
            str(row.get("route_id") or ""),
        ),
    )
    selected = ranked[:MAX_RETURNED_FORECASTS]
    gate = source["quality_gate"]
    gate_status = gate["status"]
    run_status = "NO_PREDICTIONS" if not predictions else (
        "FORECASTED" if gate_status == "QUALITY_CHECKS_PASSED" else "FORECASTED_NEEDS_REVIEW"
    )
    limitations = [
        "Predictions are model outputs, not measured passenger observations.",
        "The measure is predicted passenger entries per station/route series for one hour; these values are not a system total, train onboard occupancy, or train requirement.",
        "The project designates the source as Bengaluru BMRCL proxy data, not Hyderabad Metro. Source identity is not independently verified by the pipeline.",
        "A successful model run and a passed data quality gate do not establish forecast accuracy or operational readiness. Forecasts are not connected to train induction planning.",
    ]
    if run_status == "NO_PREDICTIONS":
        limitations.append("The inference run produced no forecast rows. Review source coverage and skipped-series reasons in the saved run metadata.")

    response_data = {
        "status": run_status,
        "prediction_run_id": summary["prediction_run_id"],
        "run_created_at_utc": summary["created_at_utc"],
        "source": {
            "source_filename": source["source_filename"],
            "source_sha256": source["sha256"],
            "dataset_designation": "Bengaluru BMRCL station-wise ridership proxy (project designation)",
            "dataset_identity_verified_by_pipeline": False,
            "validation_status": source["validation_status"],
            "quality_gate": gate,
            "total_rows_read": source["total_rows_read"],
            "accepted_rows": source["accepted_rows"],
            "rejected_rows": source["rejected_rows"],
            "missing_passenger_counts": source["missing_passenger_counts"],
            "observed_hourly_coverage_percent": source["observed_hourly_coverage_percent"],
            "missing_hourly_intervals": source["missing_hourly_intervals"],
            "suspicious_count": source["suspicious_count"],
            "timezone_offset_minutes": source["timezone_offset_minutes"],
            "validation_warnings": source["validation_warnings"],
        },
        "model": {
            "run_id": model["run_id"],
            "artifact": model["artifact"],
            "feature_schema_version": model["feature_schema_version"],
            "timezone_offset_minutes": model["timezone_offset_minutes"],
        },
        "model_evaluation": _saved_model_evaluation(model_run_directory, str(model["run_id"])),
        "prediction_scope": summary["scope"],
        "demand_measure": summary["demand_measure"],
        "demand_scope": summary["demand_scope"],
        "series_discovered": summary["series_discovered"],
        "series_predicted": summary["series_predicted"],
        "series_skipped": summary["series_skipped"],
        "forecasts": [
            {
                "station_id": row["station_id"],
                "route_id": row.get("route_id"),
                "latest_observed_timestamp_utc": row["latest_observed_timestamp"],
                "predicted_timestamp_utc": row["predicted_timestamp"],
                "predicted_passenger_entries": row["predicted_passenger_demand"],
            }
            for row in selected
        ],
        "forecasts_truncated": len(ranked) > len(selected),
        "warnings": summary["warnings"],
        "limitations": limitations,
    }
    return ForecastRunResponse.model_validate(response_data)
