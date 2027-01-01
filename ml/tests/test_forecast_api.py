"""Offline tests for upload-to-inference API response behavior."""

import json
import hashlib
from pathlib import Path

import pytest
from fastapi import HTTPException

from metroinduct_ml.api.routes import forecasts
from metroinduct_ml.config import Settings


class ImmediateUpload:
    def __init__(self, content: bytes = b"Date,Hour,Station,Ridership\n2025-08-01,0,A,10\n"):
        self.filename = "bmrcl-sample.csv"
        self._chunks = [content, b""]
        self.closed = False

    async def read(self, _size: int) -> bytes:
        return self._chunks.pop(0)

    async def close(self) -> None:
        self.closed = True


def test_forecast_run_route_is_registered() -> None:
    from metroinduct_ml.api.main import app

    assert "post" in app.openapi()["paths"]["/api/v1/forecasts/run"]


def test_saved_forecast_evaluation_reads_corrected_baseline_and_xgboost_labels(tmp_path) -> None:
    run = tmp_path / "run_20261128T124857Z_e393a3ec"
    run.mkdir()
    report = _model_report()
    model = run / "xgboost_model.json"
    model.write_bytes(b"unchanged model artifact")
    report["model"]["model_artifact"] = model.name
    baseline = report["evaluation"]["baseline_available_rows"]["metrics"]
    xgboost = report["evaluation"]["xgboost_available_rows"]["metrics"]
    report["evaluation"]["shared_subset"]["baseline_metrics"] = xgboost
    report["evaluation"]["shared_subset"]["xgboost_metrics"] = baseline
    report_path = run / "report.json"
    report_path.write_text(json.dumps(report), encoding="utf-8")
    correction = {
        "document_type": "REPORT_CORRECTION",
        "correction_scope": "shared_subset metric labels only",
        "original_run_id": report["experiment"]["run_id"],
        "original_report_file": report_path.name,
        "original_report_sha256": hashlib.sha256(report_path.read_bytes()).hexdigest(),
        "original_model_file": model.name,
        "original_model_sha256": hashlib.sha256(model.read_bytes()).hexdigest(),
        "original_artifacts_modified": False,
        "shared_subset": {
            "row_count": 9,
            "baseline_metrics": baseline,
            "xgboost_metrics": xgboost,
        },
    }
    (run / "report_correction.json").write_text(json.dumps(correction), encoding="utf-8")

    evaluation = forecasts._saved_model_evaluation(run, report["experiment"]["run_id"])

    assert evaluation is not None
    assert evaluation.baseline_metrics.mape_percent == 18.5
    assert evaluation.xgboost_metrics.mape_percent == 21.0


def _run_immediate(coroutine):
    try:
        coroutine.send(None)
    except StopIteration as result:
        return result.value
    raise AssertionError("Test upload unexpectedly required an event loop")


def _settings(tmp_path: Path) -> Settings:
    model_runs = tmp_path / "experiments"
    run = model_runs / "run_20261128T124857Z_e393a3ec"
    run.mkdir(parents=True)
    (run / "report.json").write_text(json.dumps(_model_report()), encoding="utf-8")
    return Settings(
        model_runs_directory=model_runs,
        forecast_predictions_directory=tmp_path / "predictions",
    )


def _metric_rows(mae: float, rmse: float, wape: float, mape: float) -> dict[str, object]:
    return {
        "evaluation_row_count": 9,
        "mae": mae,
        "rmse": rmse,
        "wape_percent": wape,
        "mape_percent": mape,
        "mape_zero_target_exclusion_count": 2,
        "mape_evaluation_row_count": 7,
    }


def _model_report() -> dict[str, object]:
    baseline = {"evaluation_rows": 9, "prediction_rows": 9, "skipped_prediction_rows": 0, "metrics": _metric_rows(43.8, 93.1, 12.6, 18.5)}
    xgboost = {"evaluation_rows": 9, "prediction_rows": 9, "skipped_prediction_rows": 0, "metrics": _metric_rows(36.9, 74.0, 10.6, 21.0)}
    return {
        "experiment": {"run_id": "run_20261128T124857Z_e393a3ec"},
        "dataset": {
            "source_filename": "station-hourly.csv", "sha256": "b" * 64,
            "validation_status": "NEEDS_REVIEW",
        },
        "model": {"feature_schema_version": "v1"},
        "split": {"test": {
            "row_count": 9, "unique_timestamp_count": 3,
            "start_timestamp": "2025-09-23T13:30:00.000Z", "end_timestamp": "2025-09-23T15:30:00.000Z",
        }},
        "evaluation": {
            "baseline_available_rows": baseline,
            "xgboost_available_rows": xgboost,
            "shared_subset": {"row_count": 9},
        },
    }


def _summary(*, status: str = "NEEDS_REVIEW") -> dict[str, object]:
    return {
        "prediction_run_id": "prediction_20261201T000000Z_1234abcd",
        "created_at_utc": "2026-12-01T00:00:00+00:00",
        "input": {
            "source_filename": "bmrcl-sample.csv",
            "sha256": "a" * 64,
            "validation_status": "NEEDS_REVIEW",
            "quality_gate": {
                "status": status,
                "minimum_coverage_percent": 80.0,
                "reasons": ["Observed-span coverage is below the configured project threshold."],
                "operational_use_eligible": False,
            },
            "total_rows_read": 10,
            "accepted_rows": 9,
            "rejected_rows": 1,
            "missing_passenger_counts": 1,
            "observed_hourly_coverage_percent": 75.0,
            "missing_hourly_intervals": 1,
            "suspicious_count": 0,
            "timezone_offset_minutes": 330,
            "validation_warnings": ["One row was rejected."],
        },
        "model": {
            "run_id": "run_20261128T124857Z_e393a3ec",
            "artifact": "xgboost_model.json",
            "feature_schema_version": "v1",
            "timezone_offset_minutes": 330,
        },
        "scope": "single next-hour prediction per station/route series; no recursion",
        "demand_measure": "PREDICTED_PASSENGER_ENTRIES_PER_STATION_ROUTE_SERIES_PER_HOUR",
        "demand_scope": "STATION_ROUTE_SERIES",
        "series_discovered": 1,
        "series_predicted": 1,
        "series_skipped": 0,
        "warnings": ["Source quality requires review."],
    }


def test_forecast_route_returns_model_provenance_and_keeps_review_status(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(forecasts, "get_settings", lambda: _settings(tmp_path))

    def fake_run_prediction(**kwargs):
        assert kwargs["csv_path"].is_file()
        assert kwargs["mapping"].station_id == "Station"
        assert kwargs["timezone_offset_minutes"] == 330
        return {
            "summary": _summary(),
            "predictions": [{
                "station_id": "Attiguppe",
                "route_id": None,
                "latest_observed_timestamp": "2025-08-01T00:00:00Z",
                "predicted_timestamp": "2025-08-01T01:00:00Z",
                "predicted_passenger_demand": 42.5,
            }],
        }

    monkeypatch.setattr("metroinduct_ml.inference.pipeline.run_prediction", fake_run_prediction)
    upload = ImmediateUpload()
    result = _run_immediate(forecasts.run_uploaded_forecast(
        upload,
        json.dumps({"date": "Date", "hour": "Hour", "passenger_count": "Ridership", "station_id": "Station"}),
        330,
    ))

    assert upload.closed is True
    assert result.status == "FORECASTED_NEEDS_REVIEW"
    assert result.source.quality_gate.status == "NEEDS_REVIEW"
    assert result.source.quality_gate.operational_use_eligible is False
    assert result.model.run_id == "run_20261128T124857Z_e393a3ec"
    assert result.model_evaluation is not None
    assert result.model_evaluation.test_row_count == 9
    assert result.model_evaluation.baseline_metrics.mae == 43.8
    assert result.model_evaluation.xgboost_metrics.mae == 36.9
    assert result.model_evaluation.actual_prediction_pairs_included is False
    assert result.source.dataset_designation == "Uploaded station/route-series passenger-entry data (identity unverified)"
    assert result.source.dataset_identity_verified_by_pipeline is False
    assert result.demand_measure == "PREDICTED_PASSENGER_ENTRIES_PER_STATION_ROUTE_SERIES_PER_HOUR"
    assert result.forecasts[0].predicted_passenger_entries == 42.5
    assert any("train onboard occupancy" in text for text in result.limitations)
    assert any("uploaded input's geographic source is unverified" in text.lower() for text in result.limitations)


def test_missing_saved_model_returns_actionable_unavailable_status(tmp_path, monkeypatch) -> None:
    settings = Settings(model_runs_directory=tmp_path / "missing")
    monkeypatch.setattr(forecasts, "get_settings", lambda: settings)

    with pytest.raises(HTTPException) as error:
        _run_immediate(forecasts.run_uploaded_forecast(
            ImmediateUpload(),
            json.dumps({"date": "Date", "hour": "Hour", "passenger_count": "Ridership", "station_id": "Station"}),
            330,
        ))

    assert error.value.status_code == 503
    assert "no model-run directory" in str(error.value.detail).lower()


def test_invalid_station_mapping_is_rejected_without_running_inference(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(forecasts, "get_settings", lambda: _settings(tmp_path))
    called = False

    def fake_run_prediction(**_kwargs):
        nonlocal called
        called = True
        return {}

    monkeypatch.setattr("metroinduct_ml.inference.pipeline.run_prediction", fake_run_prediction)
    with pytest.raises(HTTPException) as error:
        _run_immediate(forecasts.run_uploaded_forecast(
            ImmediateUpload(),
            json.dumps({"date": "Date", "hour": "Hour", "passenger_count": "Ridership"}),
            330,
        ))

    assert error.value.status_code == 422
    assert called is False


def test_empty_inference_result_is_not_presented_as_a_forecast(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(forecasts, "get_settings", lambda: _settings(tmp_path))
    monkeypatch.setattr("metroinduct_ml.inference.pipeline.run_prediction", lambda **_kwargs: {
        "summary": _summary(), "predictions": [],
    })
    result = _run_immediate(forecasts.run_uploaded_forecast(
        ImmediateUpload(),
        json.dumps({"date": "Date", "hour": "Hour", "passenger_count": "Ridership", "station_id": "Station"}),
        330,
    ))

    assert result.status == "NO_PREDICTIONS"
    assert result.series_predicted == 1  # Preserves the backend's reported metadata for mismatch diagnosis.
    assert result.forecasts == []
    assert any("produced no forecast rows" in text for text in result.limitations)
