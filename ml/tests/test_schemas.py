from datetime import datetime, timezone

import pytest
from pydantic import ValidationError

from metroinduct_ml.api.schemas import (
    ChronologicalSplit,
    DatasetValidationRequest,
    DatasetValidationResponse,
    ForecastRequest,
    ForecastResponse,
    TrainingJobResponse,
    TrainingRequest,
)


def test_valid_dataset_validation_contracts() -> None:
    request = DatasetValidationRequest.model_validate({
        "upload_ref": "upload-123",
        "timezone_offset_minutes": 330,
        "column_mapping": {
            "date": "Date",
            "hour": "Hour",
            "passenger_count": "Ridership",
            "station_id": "Station",
        },
    })
    response = DatasetValidationResponse.model_validate({
        "dataset_id": "dataset-123",
        "dataset_status": "NEEDS_REVIEW",
        "report": {
            "total_rows_read": 100,
            "accepted_rows": 90,
            "rejected_rows": 10,
            "duplicate_count": 0,
            "missing_passenger_counts": 0,
            "invalid_passenger_counts": 0,
            "missing_timestamps": 0,
            "invalid_timestamps": 0,
            "unexpected_interval_rows": 0,
            "missing_station_identifiers": 0,
            "suspicious_count": 0,
            "statistical_outlier_count": 0,
            "sudden_change_count": 0,
            "timezone_offset_minutes": 330,
            "sampling_interval_minutes": 60,
            "station_count": 1,
            "route_count": 0,
            "observed_periods": 90,
            "expected_periods": 116,
            "observed_hourly_coverage_percent": 77.8,
            "missing_hourly_intervals": 26,
            "completeness_percent": 90,
            "outlier_method": "test",
            "validation_warnings": ["Coverage is below the configured project threshold."],
        },
    })

    assert request.upload_ref == "upload-123"
    assert response.report.accepted_rows == 90
    assert response.quality_gate.status == "NEEDS_REVIEW"
    assert response.quality_gate.operational_use_eligible is False


def test_dataset_request_requires_one_reference_and_timestamp_mapping() -> None:
    base = {"column_mapping": {"passenger_count": "Ridership", "date": "Date", "hour": "Hour"}}
    with pytest.raises(ValidationError):
        DatasetValidationRequest.model_validate(base)
    with pytest.raises(ValidationError):
        DatasetValidationRequest.model_validate({**base, "dataset_id": "d", "upload_ref": "u"})
    with pytest.raises(ValidationError):
        DatasetValidationRequest.model_validate({
            "upload_ref": "u",
            "column_mapping": {"passenger_count": "Ridership", "date": "Date"},
        })


def test_training_contract_accepts_valid_chronological_split() -> None:
    split = ChronologicalSplit(train=0.7, validation=0.15, test=0.15)
    request = TrainingRequest(
        dataset_id="dataset-123",
        feature_schema_version="v1",
        target="passengerCount",
        split=split,
        timezone_offset_minutes=330,
    )
    response = TrainingJobResponse(job_id="job-1", dataset_id=request.dataset_id, status="QUEUED")

    assert sum((split.train, split.validation, split.test)) == pytest.approx(1.0)
    assert response.status == "QUEUED"


@pytest.mark.parametrize(
    "values",
    [
        {"train": 0.7, "validation": 0.2, "test": 0.2},
        {"train": 1.0, "validation": 0.0, "test": 0.0},
        {"train": -0.1, "validation": 0.6, "test": 0.5},
    ],
)
def test_chronological_split_rejects_invalid_ratios(values: dict[str, float]) -> None:
    with pytest.raises(ValidationError):
        ChronologicalSplit.model_validate(values)


def test_required_training_fields_cannot_be_omitted() -> None:
    with pytest.raises(ValidationError):
        TrainingRequest.model_validate({"dataset_id": "dataset-123"})


def test_forecast_contracts_accept_valid_timezone_aware_timestamp() -> None:
    timestamp = datetime(2025, 9, 30, 9, 30, tzinfo=timezone.utc)
    request = ForecastRequest(model_version="model-v1", forecast_timestamp=timestamp, station_ids=["station-a"])
    response = ForecastResponse(
        model_version=request.model_version,
        forecast_timestamp=timestamp,
        station_forecasts=[{"station_id": "station-a", "predicted_passengers": 123.4}],
        aggregate_predicted_demand=123.4,
    )

    assert response.station_forecasts[0].station_id == "station-a"


def test_forecast_contracts_reject_naive_timestamps_and_negative_demand() -> None:
    with pytest.raises(ValidationError):
        ForecastRequest.model_validate({
            "model_version": "model-v1",
            "forecast_timestamp": "2025-09-30T09:30:00",
            "station_ids": ["station-a"],
        })
    with pytest.raises(ValidationError):
        ForecastResponse.model_validate({
            "model_version": "model-v1",
            "forecast_timestamp": "2025-09-30T09:30:00Z",
            "station_forecasts": [{"station_id": "station-a", "predicted_passengers": -1}],
            "aggregate_predicted_demand": -1,
        })
