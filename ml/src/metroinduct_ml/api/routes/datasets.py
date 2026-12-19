"""Temporary, in-memory CSV validation endpoint."""

from dataclasses import asdict
import json
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import ValidationError

from metroinduct_ml.api.schemas import DatasetColumnMapping, DatasetValidationReport, DatasetValidationResponse
from metroinduct_ml.config import get_settings
from metroinduct_ml.data.contracts import CsvInputError, CsvRowLimitError
from metroinduct_ml.data.loader import load_csv_text
from metroinduct_ml.data.quality_gate import evaluate_dataset_quality_gate
from metroinduct_ml.data.validation import validate_dataset

router = APIRouter(prefix="/datasets", tags=["datasets"])
CHUNK_SIZE = 64 * 1024


async def _read_limited_upload(upload: UploadFile, max_bytes: int) -> bytes:
    chunks: list[bytes] = []
    size = 0
    while True:
        chunk = await upload.read(CHUNK_SIZE)
        if not chunk:
            break
        size += len(chunk)
        if size > max_bytes:
            raise HTTPException(status_code=413, detail=f"CSV exceeds the configured {max_bytes}-byte upload limit.")
        chunks.append(chunk)
    if size == 0:
        raise HTTPException(status_code=400, detail="Uploaded CSV is empty.")
    return b"".join(chunks)


@router.post("/validate", response_model=DatasetValidationResponse)
async def validate_uploaded_dataset(
    file: Annotated[UploadFile, File(description="UTF-8 CSV containing historical passenger demand rows.")],
    column_mapping: Annotated[str, Form(description="JSON mapping for timestamp/date/hour, passenger_count, station_id, and optional route_id.")],
    timezone_offset_minutes: Annotated[int, Form(ge=-840, le=840)] = 330,
    interval_minutes: Annotated[int, Form(ge=1, le=1440)] = 60,
    dataset_name: Annotated[str | None, Form(max_length=120)] = None,
) -> DatasetValidationResponse:
    settings = get_settings()
    try:
        raw_bytes = await _read_limited_upload(file, settings.max_upload_bytes)
    finally:
        await file.close()
    try:
        csv_text = raw_bytes.decode("utf-8-sig", errors="strict")
    except UnicodeDecodeError as error:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded.") from error
    try:
        mapping_data = json.loads(column_mapping)
        mapping = DatasetColumnMapping.model_validate(mapping_data)
    except (json.JSONDecodeError, ValidationError, TypeError) as error:
        raise HTTPException(status_code=422, detail=f"Invalid column_mapping JSON: {error}") from error
    try:
        document = load_csv_text(csv_text, settings.max_csv_rows)
    except CsvRowLimitError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    except CsvInputError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    dataset_id = str(uuid4())
    report, _, _ = validate_dataset(
        document,
        mapping,
        dataset_id=dataset_id,
        timezone_offset_minutes=timezone_offset_minutes,
        interval_minutes=interval_minutes,
        dataset_name=dataset_name,
    )
    report_data = asdict(report)
    report_data.pop("dataset_id")
    report_data.pop("validation_status")
    return DatasetValidationResponse(
        dataset_id=dataset_id,
        dataset_status=report.validation_status,
        quality_gate=evaluate_dataset_quality_gate(report),
        report=DatasetValidationReport.model_validate(report_data),
    )
