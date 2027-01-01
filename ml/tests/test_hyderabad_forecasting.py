"""Unit checks for Hyderabad station-entry data contracts; no models are trained."""

import json
from pathlib import Path

import pytest

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.api.routes import hyderabad_forecasts
from metroinduct_ml.config import Settings
from metroinduct_ml.hyderabad.forecasting import (
    HyderabadForecastDataError,
    HyderabadStationEntryProvenance,
    prepare_hyderabad_station_entry_dataset,
    read_hyderabad_model_report,
    run_hyderabad_station_entry_experiment,
)
from metroinduct_ml.features.pipeline import generate_features

SNAPSHOT = "gtfs-test-snapshot"
PROVENANCE = HyderabadStationEntryProvenance(
    dataset_id="unit-test-dataset",
    dataset_name="Clearly labelled unit fixture",
    provider="Unit test fixture provider",
    source_reference="test://synthetic-fixture-only",
    license_reference="test-only fixture; not for redistribution",
    network_snapshot_reference=SNAPSHOT,
    geography="HYDERABAD",
    transport_system="HYDERABAD_MMTS",
    network_snapshot_system="HYDERABAD_MMTS",
    data_origin="OBSERVED",
    use_scope="MMTS_RESEARCH",
    source_verification_status="VERIFIED",
    verification_reference="test fixture declaration only",
)
MAPPING = DatasetColumnMapping(
    timestamp="timestamp", passenger_count="passenger_count", station_id="station_id", route_id="route_id", station_level=True,
)


def _prepare(csv: str, **kwargs):
    return prepare_hyderabad_station_entry_dataset(
        csv.encode(), source_filename="synthetic-unit-fixture.csv", mapping=MAPPING,
        provenance=kwargs.pop("provenance", PROVENANCE), canonical_station_ids=("MMTS-01", "MMTS-02"),
        canonical_route_ids=("RED",), expected_network_snapshot_reference=SNAPSHOT, **kwargs,
    )


def test_hourly_local_timestamps_normalize_to_utc_and_explicit_zero_is_preserved() -> None:
    result = _prepare(
        "timestamp,passenger_count,station_id,route_id\n"
        "2024-01-01 00:00,0,MMTS-01,RED\n"
        "2024-01-01 01:00,7,MMTS-01,RED\n"
    )
    assert result.target_measurement == "STATION_ENTRIES"
    assert result.accepted_records[0].passenger_count == 0
    assert result.accepted_records[0].timestamp_utc == "2023-12-31T18:30:00.000Z"
    assert result.status == "INSUFFICIENT_DATA"  # valid but tiny fixture cannot satisfy existing project gate
    assert result.quality_gate["prototype_training_eligible"] is False


def test_hyderabad_features_use_local_calendar_and_exact_past_only_lags() -> None:
    result = _prepare(
        "timestamp,passenger_count,station_id\n"
        "2024-01-01 00:00,0,MMTS-01\n"
        "2024-01-01 01:00,7,MMTS-01\n"
        "2024-01-01 03:00,9,MMTS-01\n"
    )
    features = generate_features(result.accepted_records, timezone_offset_minutes=330).records
    assert [row.hour for row in features] == [0, 1, 3]
    assert features[1].lag_1 == 0
    assert features[2].lag_1 is None  # the missing 02:00 target remains unknown
    assert features[2].lag_24 is None


def test_provenance_network_snapshot_and_station_registry_are_required() -> None:
    bad_snapshot = HyderabadStationEntryProvenance(**{**PROVENANCE.__dict__, "network_snapshot_reference": "other"})
    with pytest.raises(HyderabadForecastDataError, match="snapshot"):
        _prepare("timestamp,passenger_count,station_id\n2024-01-01 00:00,4,MMTS-01\n", provenance=bad_snapshot)
    with pytest.raises(HyderabadForecastDataError, match="outside the canonical"):
        _prepare("timestamp,passenger_count,station_id\n2024-01-01 00:00,4,UNKNOWN\n")
    with pytest.raises(HyderabadForecastDataError, match="route identifiers"):
        _prepare("timestamp,passenger_count,station_id,route_id\n2024-01-01 00:00,4,MMTS-01,UNKNOWN\n")


def test_hmrl_bmrcl_and_non_mmts_snapshot_provenance_are_rejected() -> None:
    hmrl = HyderabadStationEntryProvenance(**{**PROVENANCE.__dict__, "transport_system": "HMRL"})
    with pytest.raises(HyderabadForecastDataError, match="requires HYDERABAD geographic scope|Hyderabad MMTS is required"):
        _prepare("timestamp,passenger_count,station_id\n2024-01-01 00:00,4,MMTS-01\n", provenance=hmrl)
    bmrcl = HyderabadStationEntryProvenance(**{**PROVENANCE.__dict__, "transport_system": "BMRCL", "geography": "BENGALURU"})
    with pytest.raises(HyderabadForecastDataError, match="BMRCL requires BENGALURU|Hyderabad MMTS is required"):
        _prepare("timestamp,passenger_count,station_id\n2024-01-01 00:00,4,MMTS-01\n", provenance=bmrcl)
    hmrl_snapshot = HyderabadStationEntryProvenance(**{**PROVENANCE.__dict__, "network_snapshot_system": "HMRL"})
    with pytest.raises(HyderabadForecastDataError, match="separate network"):
        _prepare("timestamp,passenger_count,station_id\n2024-01-01 00:00,4,MMTS-01\n", provenance=hmrl_snapshot)


def test_unverified_provenance_fails_closed_for_training_preparation() -> None:
    unverified = HyderabadStationEntryProvenance(**{**PROVENANCE.__dict__, "source_verification_status": "UNVERIFIED", "verification_reference": None})
    with pytest.raises(HyderabadForecastDataError, match="independently reviewed"):
        _prepare("timestamp,passenger_count,station_id\n2024-01-01 00:00,4,MMTS-01\n", provenance=unverified)


def test_experiment_wrapper_accepts_route_registry_and_blocks_before_fitting(tmp_path: Path) -> None:
    """The explicit runner must validate route IDs before the quality gate blocks tiny data."""
    source = tmp_path / "small-station-entry-fixture.csv"
    source.write_text(
        "timestamp,passenger_count,station_id,route_id\n2024-01-01 00:00,4,MMTS-01,RED\n",
        encoding="utf-8",
    )
    output = tmp_path / "experiments"

    from metroinduct_ml.experiments.runner import PrototypeTrainingBlockedError

    with pytest.raises(PrototypeTrainingBlockedError):
        run_hyderabad_station_entry_experiment(
            source,
            mapping=MAPPING,
            provenance=PROVENANCE,
            canonical_station_ids=("MMTS-01",),
            canonical_route_ids=("RED",),
            expected_network_snapshot_reference=SNAPSHOT,
            output_directory=output,
        )

    assert not output.exists()


def test_incompatible_measurement_types_and_station_level_contract_are_rejected() -> None:
    with pytest.raises(HyderabadForecastDataError, match="incompatible measurement"):
        _prepare("timestamp,passenger_count,station_id,measurement_type\n2024-01-01 00:00,4,MMTS-01,OD_JOURNEYS\n")
    with pytest.raises(HyderabadForecastDataError, match="station-level"):
        prepare_hyderabad_station_entry_dataset(
            b"timestamp,passenger_count\n2024-01-01 00:00,4\n", source_filename="fixture.csv",
            mapping=DatasetColumnMapping(timestamp="timestamp", passenger_count="passenger_count", station_level=False),
            provenance=PROVENANCE, canonical_station_ids=("MMTS-01",), expected_network_snapshot_reference=SNAPSHOT,
        )


def test_invalid_date_is_reported_and_timezone_configuration_is_rejected() -> None:
    result = _prepare("timestamp,passenger_count,station_id\nnot-a-date,4,MMTS-01\n")
    assert result.validation.validation_status == "INVALID"
    assert result.validation.rejected_rows == 1
    assert result.status == "NEEDS_REVIEW"
    with pytest.raises(HyderabadForecastDataError, match="Asia/Kolkata"):
        from metroinduct_ml.experiments.config import ExperimentConfig
        _prepare("timestamp,passenger_count,station_id\n2024-01-01 00:00,4,MMTS-01\n", config=ExperimentConfig(timezone_offset_minutes=0))


def test_hyderabad_report_reader_rejects_non_hyderabad_or_wrong_training_identity(tmp_path: Path) -> None:
    run = tmp_path / "hyderabad_run_test"
    run.mkdir()
    report = {
        "experiment": {"run_id": "hyderabad_run_test", "training_mode": "HYDERABAD_STATION_ENTRIES_EXPERIMENTAL"},
        "configuration": {"timezone_offset_minutes": 330, "interval_minutes": 60},
        "domain_metadata": {"geography": "HYDERABAD", "transport_system": "HYDERABAD_MMTS", "data_provenance": "OBSERVED", "source_verification_status": "VERIFIED", "verification_reference": "fixture-review", "use_scope": "MMTS_RESEARCH", "network_snapshot_system": "HYDERABAD_MMTS", "target_measurement": "STATION_ENTRIES", "canonical_station_ids": ["MMTS-01"], "canonical_route_ids": []},
        "dataset": {"sha256": "a" * 64},
        "geographic_provenance": {"geography": "HYDERABAD", "transport_system": "HYDERABAD_MMTS", "origin": "OBSERVED", "verification_status": "VERIFIED", "use_scope": "MMTS_RESEARCH", "source_sha256": "a" * 64},
    }
    path = run / "report.json"
    path.write_text(json.dumps(report), encoding="utf-8")
    assert read_hyderabad_model_report(run)["experiment"]["run_id"] == "hyderabad_run_test"
    report["domain_metadata"]["geography"] = "Bengaluru"
    path.write_text(json.dumps(report), encoding="utf-8")
    with pytest.raises(HyderabadForecastDataError, match="not have verified Hyderabad MMTS"):
        read_hyderabad_model_report(run)


def test_status_is_explicitly_insufficient_without_hyderabad_model(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(hyderabad_model_runs_directory=tmp_path / "no-runs")
    monkeypatch.setattr(hyderabad_forecasts, "get_settings", lambda: settings)
    status = hyderabad_forecasts.get_hyderabad_forecast_status()
    assert status.status == "INSUFFICIENT_DATA"
    assert status.training_status == "NOT_TRAINED"
    assert status.target_measurement == "STATION_ENTRIES"
    assert status.operational_use_eligible is False
    assert "BMRCL model are kept separate" in status.message


def test_bmrcl_run_directory_is_never_selected_for_hyderabad_status(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    model_root = tmp_path / "experiments"
    bmrcl_run = model_root / "run_20240101_example"
    bmrcl_run.mkdir(parents=True)
    (bmrcl_run / "report.json").write_text("{}", encoding="utf-8")
    monkeypatch.setattr(hyderabad_forecasts, "get_settings", lambda: Settings(hyderabad_model_runs_directory=model_root))
    status = hyderabad_forecasts.get_hyderabad_forecast_status()
    assert status.status == "INSUFFICIENT_DATA"
    assert status.model_run_id is None


def test_hyderabad_status_and_inference_routes_are_registered() -> None:
    from metroinduct_ml.api.main import app

    paths = app.openapi()["paths"]
    assert "get" in paths["/api/v1/forecasts/hyderabad/status"]
    assert "post" in paths["/api/v1/forecasts/hyderabad/run"]


def test_evaluation_sample_reader_returns_only_bounded_held_out_rows(tmp_path: Path) -> None:
    run = tmp_path / "hyderabad_run_sample"
    run.mkdir()
    (run / "evaluation_rows.csv").write_text(
        "split,timestamp_utc,station_id,route_id,actual_station_entries,xgboost_predicted_station_entries\n"
        "training,2026-01-01T00:00:00Z,MMTS-01,RED,1,2\n"
        "test,2026-01-03T00:00:00Z,MMTS-01,RED,3,4\n",
        encoding="utf-8",
    )
    samples = hyderabad_forecasts._load_test_prediction_samples(run, {"evaluation_predictions_artifact": "evaluation_rows.csv"})
    assert len(samples) == 1
    assert samples[0]["actual_station_entries"] == 3.0
    assert samples[0]["xgboost_predicted_station_entries"] == 4.0


def test_status_legacy_test_metrics_are_sourced_from_hyderabad_shared_test_rows(tmp_path: Path) -> None:
    run = tmp_path / "hyderabad_run_status"
    run.mkdir()
    expected = {
        "evaluation_row_count": 12, "mae": 4.5, "rmse": 6.0, "wape_percent": 8.5,
        "mape_percent": 10.0, "mape_zero_target_exclusion_count": 2, "mape_evaluation_row_count": 10,
    }
    report = {
        "experiment": {"run_id": "hyderabad_run_status", "training_mode": "HYDERABAD_STATION_ENTRIES_EXPERIMENTAL"},
        "configuration": {"timezone_offset_minutes": 330, "interval_minutes": 60},
        "domain_metadata": {
            "geography": "HYDERABAD", "transport_system": "HYDERABAD_MMTS", "data_provenance": "OBSERVED", "source_verification_status": "VERIFIED", "verification_reference": "review-record", "use_scope": "MMTS_RESEARCH", "network_snapshot_system": "HYDERABAD_MMTS", "target_measurement": "STATION_ENTRIES",
            "source_verification_status": "VERIFIED", "verification_reference": "review-record",
            "network_snapshot_reference": SNAPSHOT, "canonical_station_ids": ["MMTS-01"], "canonical_route_ids": ["RED"],
        },
        "dataset": {
            "quality_gate": {"status": "QUALITY_CHECKS_PASSED", "prototype_training_eligible": True, "reasons": []},
            "validation_status": "VALID", "sha256": "a" * 64, "accepted_rows": 12, "rejected_rows": 0,
        },
        "geographic_provenance": {"geography": "HYDERABAD", "transport_system": "HYDERABAD_MMTS", "origin": "OBSERVED", "verification_status": "VERIFIED", "use_scope": "MMTS_RESEARCH", "source_sha256": "a" * 64},
        "split": {"train": {"start_timestamp": "2026-01-01T00:00:00Z"}, "test": {"end_timestamp": "2026-02-01T00:00:00Z"}},
        "hyderabad_evaluation": {
            "evaluation_status": "VALIDATED", "target_measurement": "STATION_ENTRIES",
            "evaluation_predictions_artifact": "evaluation_rows.csv",
            "partitions": {"test": {"predictors": {"xgboost": {"common_subset_metrics": expected}}}},
        },
    }
    (run / "report.json").write_text(json.dumps(report), encoding="utf-8")

    status = hyderabad_forecasts._status_from_report(run)

    assert status.test_metrics == expected
    assert status.evaluation_status == "VALIDATED"
    assert status.status == "TRAINED"
