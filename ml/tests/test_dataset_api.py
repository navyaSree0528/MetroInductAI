import json

from fastapi.testclient import TestClient

from metroinduct_ml.api.main import app

client = TestClient(app)
MAPPING = json.dumps({
    "date": "Date", "hour": "Hour", "passenger_count": "Ridership", "station_id": "Station"
})


def test_validate_endpoint_returns_bounded_quality_report_for_valid_csv() -> None:
    response = client.post(
        "/api/v1/datasets/validate",
        files={"file": ("demand.csv", "Date,Hour,Station,Ridership\n2025-08-01,0,A,0\n2025-08-01,1,A,10\n", "text/csv")},
        data={"column_mapping": MAPPING, "timezone_offset_minutes": "330", "dataset_name": "small sample"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["dataset_status"] == "VALID"
    assert body["quality_gate"]["status"] == "NEEDS_REVIEW"
    assert body["quality_gate"]["operational_use_eligible"] is False
    assert body["quality_gate"]["exploratory_analysis_eligible"] is True
    assert body["quality_gate"]["baseline_forecast_eligible"] is False
    assert body["quality_gate"]["prototype_training_eligible"] is False
    assert body["report"]["total_rows_read"] == 2
    assert body["report"]["accepted_rows"] == 2
    assert body["report"]["accepted_sample"][0]["timestamp_utc"] == "2025-07-31T18:30:00.000Z"
    assert body["report"]["dataset_name"] == "small sample"
    assert len(body["report"]["accepted_sample"]) <= 10


def test_validate_endpoint_returns_validation_issues_for_invalid_rows() -> None:
    response = client.post(
        "/api/v1/datasets/validate",
        files={"file": ("demand.csv", "Date,Hour,Station,Ridership\n2025-08-01,0,A,nope\n", "text/csv")},
        data={"column_mapping": MAPPING},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["dataset_status"] == "INVALID"
    assert body["quality_gate"]["status"] == "BLOCKED"
    assert body["report"]["invalid_passenger_counts"] == 1
    assert body["report"]["rejected_sample"][0]["reasons"] == ["INVALID_PASSENGER_COUNT"]


def test_validate_endpoint_returns_structured_invalid_status_for_missing_column() -> None:
    response = client.post(
        "/api/v1/datasets/validate",
        files={"file": ("demand.csv", "Date,Hour,Station\n2025-08-01,0,A\n", "text/csv")},
        data={"column_mapping": MAPPING},
    )
    assert response.status_code == 200
    assert response.json()["dataset_status"] == "INVALID"
    assert response.json()["report"]["accepted_rows"] == 0


def test_validate_endpoint_rejects_malformed_csv_and_bad_utf8() -> None:
    malformed = client.post(
        "/api/v1/datasets/validate",
        files={"file": ("bad.csv", 'A,B\n"unterminated,1\n', "text/csv")},
        data={"column_mapping": MAPPING},
    )
    invalid_utf8 = client.post(
        "/api/v1/datasets/validate",
        files={"file": ("bad.csv", b"\xff\xfe", "text/csv")},
        data={"column_mapping": MAPPING},
    )
    assert malformed.status_code == 400
    assert "Malformed CSV" in malformed.json()["detail"]
    assert invalid_utf8.status_code == 400
    assert "UTF-8" in invalid_utf8.json()["detail"]


def test_validate_endpoint_enforces_upload_size_limit(monkeypatch) -> None:
    monkeypatch.setenv("METROINDUCT_ML_MAX_UPLOAD_BYTES", "8")
    response = client.post(
        "/api/v1/datasets/validate",
        files={"file": ("large.csv", "Date,Hour,Station,Ridership\n", "text/csv")},
        data={"column_mapping": MAPPING},
    )
    assert response.status_code == 413
    assert "upload limit" in response.json()["detail"]


def test_validate_endpoint_enforces_row_limit(monkeypatch) -> None:
    monkeypatch.setenv("METROINDUCT_ML_MAX_CSV_ROWS", "1")
    response = client.post(
        "/api/v1/datasets/validate",
        files={"file": ("many.csv", "Date,Hour,Station,Ridership\n2025-08-01,0,A,1\n2025-08-01,1,A,2\n", "text/csv")},
        data={"column_mapping": MAPPING},
    )
    assert response.status_code == 413
    assert "configured limit" in response.json()["detail"]
