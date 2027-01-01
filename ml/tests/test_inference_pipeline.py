from datetime import datetime, timedelta, timezone
import csv
import json
from pathlib import Path
import shutil

import numpy as np
import pytest
import xgboost

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.experiments.encoding import NUMERIC_FEATURES, TrainingCategoryEncoder
from metroinduct_ml.features.pipeline import generate_next_hour_features
from metroinduct_ml.features.schema import FeatureRecord
from metroinduct_ml.inference.artifacts import InferenceArtifactError, load_inference_model
from metroinduct_ml.inference import pipeline as inference_pipeline
from metroinduct_ml.inference.pipeline import run_prediction


@pytest.fixture
def model_run(tmp_path: Path) -> Path:
    run_dir = tmp_path / "model_run"
    run_dir.mkdir()
    encoder = TrainingCategoryEncoder(("A", "B"), ("R1",))
    feature_names = list(encoder.feature_names)
    matrix = np.zeros((8, len(feature_names)), dtype=np.float32)
    matrix[:, 0] = np.arange(8) % 24
    matrix[:, 1] = np.arange(8) % 7
    matrix[:, 9] = 1
    labels = np.asarray([10, 12, 14, 16, 18, 20, 22, 24], dtype=np.float32)
    booster = xgboost.train(
        {"objective": "reg:squarederror", "tree_method": "hist", "seed": 7, "nthread": 1},
        xgboost.DMatrix(matrix, label=labels, feature_names=feature_names),
        num_boost_round=2,
    )
    booster.save_model(run_dir / "xgboost_model.json")
    report = {
        "experiment": {"run_id": "synthetic-test-run"},
        "configuration": {"timezone_offset_minutes": 330, "interval_minutes": 60},
        "model": {"feature_schema_version": "v1", "model_artifact": "xgboost_model.json"},
        "features": {
            "feature_schema_version": "v1",
            "selected_numeric_features": list(NUMERIC_FEATURES),
            "category_vocabularies": {"station_id": ["A", "B"], "route_id": ["R1"]},
        },
    }
    (run_dir / "report.json").write_text(json.dumps(report), encoding="utf-8")
    return run_dir


def mapping() -> DatasetColumnMapping:
    return DatasetColumnMapping(
        date="Date", hour="Hour", passenger_count="Ridership", station_id="Station", route_id="Route"
    )


def write_rows(path: Path, rows: list[tuple[str, int, str, str, str]]) -> None:
    with path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream)
        writer.writerow(("Date", "Hour", "Station", "Ridership", "Route"))
        writer.writerows(rows)


def local_rows(start: datetime, hours: int, series: list[tuple[str, str]], missing: set[tuple[str, str, int]] | None = None):
    missing = missing or set()
    rows = []
    for hour_index in range(hours):
        instant = start + timedelta(hours=hour_index)
        for station, route in series:
            count = "" if (station, route, hour_index) in missing else str(hour_index + 10)
            rows.append((instant.date().isoformat(), instant.hour, station, count, route))
    return rows


def test_load_artifact_and_check_saved_feature_order(model_run: Path) -> None:
    bundle = load_inference_model(model_run)
    assert bundle.run_id == "synthetic-test-run"
    assert bundle.feature_schema_version == "v1"
    assert bundle.encoder.feature_names == tuple(bundle.booster.feature_names)
    assert bundle.booster.num_features() == len(bundle.encoder.feature_names)


def test_incompatible_feature_schema_is_rejected(model_run: Path, tmp_path: Path) -> None:
    incompatible = tmp_path / "incompatible"
    shutil.copytree(model_run, incompatible)
    report_path = incompatible / "report.json"
    report = json.loads(report_path.read_text(encoding="utf-8"))
    report["features"]["feature_schema_version"] = "v2"
    report_path.write_text(json.dumps(report), encoding="utf-8")
    with pytest.raises(InferenceArtifactError, match="Unsupported feature schema"):
        load_inference_model(incompatible)


def test_mismatched_saved_feature_order_is_rejected(model_run: Path, tmp_path: Path) -> None:
    incompatible = tmp_path / "wrong-order"
    shutil.copytree(model_run, incompatible)
    model_path = incompatible / "xgboost_model.json"
    booster = xgboost.Booster()
    booster.load_model(model_path)
    booster.feature_names = list(reversed(booster.feature_names))
    booster.save_model(model_path)
    with pytest.raises(InferenceArtifactError, match="feature order"):
        load_inference_model(incompatible)


def test_next_hour_feature_builder_uses_local_time_and_only_prior_values() -> None:
    from metroinduct_ml.data.contracts import CanonicalDemandRecord

    start_utc = datetime(2026, 1, 4, 18, 30, tzinfo=timezone.utc)
    history = [
        CanonicalDemandRecord(
            source_row=index + 2,
            timestamp_utc=(start_utc + timedelta(hours=index)).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            passenger_count=float(index), station_id="A", route_id="R1", data_source=None,
            raw_timestamp="", raw_date="", raw_hour="", raw_values={},
        )
        for index in range(2)
    ]
    features = generate_next_hour_features(history, timezone_offset_minutes=330)
    assert len(features) == 1
    assert features[0].timestamp_utc == "2026-01-04T20:30:00.000Z"
    assert features[0].hour == 2
    assert features[0].day_of_week == 1  # Monday in Bengaluru local time
    assert features[0].lag_1 == 1
    assert features[0].lag_24 is None
    assert not hasattr(features[0], "passenger_count")
    assert datetime.fromisoformat(features[0].timestamp_utc.replace("Z", "+00:00")) > start_utc + timedelta(hours=1)


def test_prediction_csv_preserves_series_timezone_and_unknown_categories(model_run: Path, tmp_path: Path) -> None:
    csv_path = tmp_path / "history.csv"
    series = [("A", "R1"), ("A", "R2"), ("B", "R1")]
    rows = local_rows(datetime(2026, 1, 5), 26, series)
    write_rows(csv_path, rows)
    result = run_prediction(csv_path, mapping(), model_run, tmp_path / "predictions")

    with Path(result["prediction_csv"]).open(encoding="utf-8", newline="") as stream:
        predictions = list(csv.DictReader(stream))
    summary = json.loads(Path(result["summary_json"]).read_text(encoding="utf-8"))
    assert len(predictions) == 3
    assert {(row["station_id"], row["route_id"]) for row in predictions} == set(series)
    for row in predictions:
        assert row["latest_observed_timestamp"] == "2026-01-05T19:30:00.000Z"
        assert row["predicted_timestamp"] == "2026-01-05T20:30:00.000Z"
        assert row["model_run_id"] == "synthetic-test-run"
        assert float(row["predicted_passenger_demand"]) >= 0
    assert summary["series_discovered"] == 3
    assert summary["series_predicted"] == 3
    assert summary["series_skipped"] == 0
    assert summary["input"]["quality_gate"]["status"] == "NEEDS_REVIEW"
    assert summary["input"]["quality_gate"]["operational_use_eligible"] is False
    assert summary["input"]["quality_gate"]["exploratory_analysis_eligible"] is True
    assert summary["input"]["quality_gate"]["baseline_forecast_eligible"] is False
    assert summary["input"]["quality_gate"]["prototype_training_eligible"] is False
    assert summary["input"]["observed_hourly_coverage_percent"] == 100
    assert summary["demand_measure"] == "PREDICTED_PASSENGER_ENTRIES_PER_STATION_ROUTE_SERIES_PER_HOUR"
    assert len(result["predictions"]) == 3
    assert summary["unknown_categories"]["route_ids"] == ["R2"]
    assert summary["unknown_categories"]["series_count"] == 1
    assert summary["missing_feature_counts"]["feature_values"]["lag_168"] == 3


def test_latest_missing_passenger_skips_only_affected_series_and_reports_missing_values(model_run: Path, tmp_path: Path) -> None:
    csv_path = tmp_path / "missing.csv"
    rows = local_rows(
        datetime(2026, 1, 5), 4, [("A", "R1"), ("B", "R1")],
        missing={("A", "R1", 3)},
    )
    write_rows(csv_path, rows)
    result = run_prediction(csv_path, mapping(), model_run, tmp_path / "predictions")
    summary = result["summary"]
    assert summary["series_predicted"] == 1
    assert summary["series_skipped"] == 1
    assert summary["skipped_series"][0]["station_id"] == "A"
    assert summary["skipped_series"][0]["reason"] == "LATEST_PASSENGER_COUNT_MISSING"
    assert summary["input"]["missing_passenger_counts"] == 1


def test_no_valid_history_is_reported_as_insufficient_series(model_run: Path, tmp_path: Path) -> None:
    csv_path = tmp_path / "no-history.csv"
    rows = local_rows(datetime(2026, 1, 5), 2, [("A", "R1"), ("B", "R1")], missing={
        ("A", "R1", 0), ("A", "R1", 1),
    })
    write_rows(csv_path, rows)
    result = run_prediction(csv_path, mapping(), model_run, tmp_path / "predictions")
    assert result["summary"]["series_predicted"] == 1
    skipped = result["summary"]["skipped_series"]
    assert len(skipped) == 1
    assert skipped[0]["station_id"] == "A"
    assert skipped[0]["reason"] == "INSUFFICIENT_HISTORY"
    assert skipped[0]["detail"] == "NO_VALID_HISTORY"


def test_negative_prediction_is_clipped_and_reported(model_run: Path, tmp_path: Path, monkeypatch) -> None:
    bundle = load_inference_model(model_run)

    class NegativeBooster:
        feature_names = list(bundle.encoder.feature_names)

        @staticmethod
        def num_features():
            return len(NegativeBooster.feature_names)

        @staticmethod
        def predict(matrix):
            return np.full(matrix.num_row(), -8.5, dtype=np.float32)

    bundle = type(bundle)(
        bundle.run_directory, bundle.run_id, bundle.model_filename, bundle.feature_schema_version,
        bundle.timezone_offset_minutes, bundle.encoder, NegativeBooster(), bundle.model_metadata,
    )
    monkeypatch.setattr(inference_pipeline, "load_inference_model", lambda _: bundle)
    csv_path = tmp_path / "negative.csv"
    write_rows(csv_path, local_rows(datetime(2026, 1, 5), 2, [("A", "R1")]))
    result = run_prediction(csv_path, mapping(), model_run, tmp_path / "predictions")
    with Path(result["prediction_csv"]).open(encoding="utf-8", newline="") as stream:
        row = next(csv.DictReader(stream))
    assert float(row["raw_predicted_passenger_demand"]) == pytest.approx(-8.5)
    assert float(row["predicted_passenger_demand"]) == 0
    assert row["prediction_was_clipped"] == "True"
    assert result["summary"]["negative_predictions_clipped_to_zero"] == 1


def test_timezone_override_must_match_model_training_offset(model_run: Path, tmp_path: Path) -> None:
    csv_path = tmp_path / "history.csv"
    write_rows(csv_path, local_rows(datetime(2026, 1, 5), 2, [("A", "R1")]))
    with pytest.raises(ValueError, match="differs from the model training offset"):
        run_prediction(csv_path, mapping(), model_run, tmp_path / "out", timezone_offset_minutes=0)
