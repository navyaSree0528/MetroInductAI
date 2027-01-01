"""Read-only tests for saved inference artifacts and forecast queries."""

import hashlib
import json
from pathlib import Path

import pytest

from forecast_test_support import create_prediction_run
from metroinduct_ml.api.forecast_tool import AvailableDemandForecastTool, ForecastToolError
from metroinduct_ml.config import Settings


def _tool(directory: Path) -> AvailableDemandForecastTool:
    return AvailableDemandForecastTool(Settings(forecast_predictions_directory=directory))


def test_overview_reads_pipeline_shaped_saved_artifact_and_preserves_provenance(tmp_path: Path) -> None:
    run_directory = create_prediction_run(tmp_path)
    before = {
        path.name: hashlib.sha256(path.read_bytes()).hexdigest()
        for path in run_directory.iterdir()
        if path.is_file()
    }

    result = _tool(tmp_path).execute({"view": "overview"})

    assert result["provenance"]["prediction_run_id"] == run_directory.name
    assert result["provenance"]["model_run_id"] == "run_20250930T170000Z_abcd1234"
    assert result["provenance"]["source_filename"] == "station-hourly.csv"
    assert result["provenance"]["dataset_designation"] == "Uploaded station/route-series passenger-entry data (identity unverified)"
    assert result["provenance"]["dataset_identity_verified_by_pipeline"] is False
    assert result["provenance"]["source_quality_gate_status"] == "NEEDS_REVIEW"
    assert result["provenance"]["source_quality_gate_metadata_available"] is True
    assert result["provenance"]["source_quality_gate_minimum_coverage_percent"] == 80.0
    assert result["provenance"]["source_observed_hourly_coverage_percent"] == 77.79
    assert result["provenance"]["source_missing_hourly_intervals"] == 25_032
    assert result["provenance"]["source_suspicious_count"] == 16_582
    assert result["provenance"]["source_quality_gate_reasons"]
    assert result["summary"]["station_route_series_count"] == 3
    assert result["summary"]["forecast_timestamps_utc"] == ["2025-09-30T18:30:00.000Z"]
    assert result["summary"]["sum_as_system_demand"] is False
    assert "train onboard occupancy" in result["limitations"][1]
    assert any("uploaded input's geographic source is unverified" in text.lower() for text in result["limitations"])
    after = {
        path.name: hashlib.sha256(path.read_bytes()).hexdigest()
        for path in run_directory.iterdir()
        if path.is_file()
    }
    assert before == after


def test_station_query_is_exact_case_insensitive_and_returns_local_time() -> None:
    import tempfile

    with tempfile.TemporaryDirectory() as temporary_directory:
        directory = Path(temporary_directory)
        create_prediction_run(directory)
        result = _tool(directory).execute({"view": "station", "station_id": "attiguppe"})

    assert result["station_id"] == "Attiguppe"
    assert result["matching_series_count"] == 1
    forecast = result["forecasts"][0]
    assert forecast["predicted_passenger_demand"] == 123.5
    assert forecast["predicted_timestamp_local"] == "2025-10-01T00:00:00+05:30"


def test_top_stations_query_is_bounded_and_sorted_by_saved_prediction(tmp_path: Path) -> None:
    create_prediction_run(tmp_path, [(f"Station {index:02}", float(index)) for index in range(1, 21)])

    result = _tool(tmp_path).execute({"view": "top_stations", "limit": 3})

    assert result["returned_series_count"] == 3
    assert result["truncated"] is True
    assert [row["station_id"] for row in result["forecasts"]] == ["Station 20", "Station 19", "Station 18"]


def test_unknown_station_and_unavailable_timestamp_are_reported_without_invention(tmp_path: Path) -> None:
    create_prediction_run(tmp_path)

    with pytest.raises(ForecastToolError, match="No saved forecast is available for that station") as station_error:
        _tool(tmp_path).execute({"view": "station", "station_id": "Not A Station"})
    with pytest.raises(ForecastToolError, match="No saved forecast is available for that timestamp") as time_error:
        _tool(tmp_path).execute({"view": "overview", "forecast_timestamp": "2025-10-02T00:00:00Z"})

    assert station_error.value.code == "UNKNOWN_STATION"
    assert time_error.value.code == "FORECAST_TIMESTAMP_UNAVAILABLE"


def test_invalid_tool_arguments_and_missing_artifacts_fail_safely(tmp_path: Path) -> None:
    with pytest.raises(ForecastToolError) as missing:
        _tool(tmp_path).execute({"view": "overview"})
    with pytest.raises(ForecastToolError) as invalid:
        _tool(tmp_path).execute({"view": "station"})

    assert missing.value.code == "NO_FORECAST_AVAILABLE"
    assert invalid.value.code == "INVALID_ARGUMENTS"


def test_incomplete_newest_run_is_ignored_in_favor_of_latest_completed_run(tmp_path: Path) -> None:
    completed = create_prediction_run(tmp_path)
    (tmp_path / "prediction_20251002T000000Z_5678abcd").mkdir()

    result = _tool(tmp_path).execute({"view": "overview"})

    assert result["provenance"]["prediction_run_id"] == completed.name


def test_latest_actual_repository_prediction_artifact_is_read_when_present() -> None:
    repository_prediction_root = Path(__file__).resolve().parents[1] / "predictions"
    if not repository_prediction_root.exists():
        pytest.skip("Ignored local prediction artifacts are not present in this checkout.")

    result = _tool(repository_prediction_root).execute({"view": "overview"})

    assert result["provenance"]["prediction_run_id"].startswith("prediction_")
    assert result["summary"]["station_route_series_count"] > 0
    assert result["provenance"]["source_sha256"]
    # Current artifacts preserve their gate metadata; older artifacts without it
    # remain NEEDS_REVIEW and must never be interpreted as ready.
    assert result["provenance"]["source_quality_gate_status"] == "NEEDS_REVIEW"
    if result["provenance"]["source_quality_gate_metadata_available"]:
        assert result["provenance"]["source_quality_gate_minimum_coverage_percent"] == 80.0
        assert result["provenance"]["source_observed_hourly_coverage_percent"] == 77.79
        assert result["provenance"]["source_quality_gate_reasons"]
    else:
        assert result["provenance"]["source_observed_hourly_coverage_percent"] is None
        assert any("quality-gate metadata is unavailable" in warning.lower() for warning in result["warnings"])


def test_missing_quality_gate_metadata_fails_closed_without_fabricating_coverage(tmp_path: Path) -> None:
    run_directory = create_prediction_run(tmp_path)
    summary_path = run_directory / "summary.json"
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    summary["input"].pop("quality_gate")
    summary["input"].pop("observed_hourly_coverage_percent", None)
    summary_path.write_text(json.dumps(summary), encoding="utf-8")

    provenance = _tool(tmp_path).execute({"view": "overview"})["provenance"]

    assert provenance["source_quality_gate_status"] == "NEEDS_REVIEW"
    assert provenance["source_quality_gate_metadata_available"] is False
    assert provenance["source_observed_hourly_coverage_percent"] is None


def test_malformed_quality_gate_metadata_is_rejected(tmp_path: Path) -> None:
    run_directory = create_prediction_run(tmp_path)
    summary_path = run_directory / "summary.json"
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    summary["input"]["quality_gate"]["operational_use_eligible"] = True
    summary_path.write_text(json.dumps(summary), encoding="utf-8")

    with pytest.raises(ForecastToolError, match="quality-gate metadata is invalid") as error:
        _tool(tmp_path).execute({"view": "overview"})
    assert error.value.code == "FORECAST_ARTIFACT_INVALID"
