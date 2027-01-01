from __future__ import annotations

from dataclasses import replace
import hashlib
import json
from pathlib import Path
import shutil

import pytest

from metroinduct_ml.experiments.config import ExperimentConfig
from metroinduct_ml.mmts_synthetic.dataset import DatasetGenerationError, _choose_od_pairs, _load_inputs, generate_dataset, validate_generated_outputs
from metroinduct_ml.mmts_synthetic.forecasting import SyntheticMmtsForecastError, run_mmts_synthetic_experiment
from metroinduct_ml.mmts_synthetic.quality_gate import evaluate_synthetic_pipeline_gate
from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.data.loader import load_csv_text
from metroinduct_ml.data.quality_gate import evaluate_dataset_quality_gate
from metroinduct_ml.data.validation import validate_dataset


ROOT = Path(__file__).resolve().parents[2]
CONFIG_PATH = ROOT / "ml" / "config" / "mmts_synthetic_demand_v1.json"


def _small_config(tmp_path: Path, *, seed: int = 101) -> Path:
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    config["start_local"] = "2023-01-01T00:00:00"
    config["end_local_inclusive"] = "2023-01-07T23:00:00"
    config["random_seed"] = seed
    config.pop("expected_hourly_timestamps", None)
    config.pop("expected_station_hour_records", None)
    path = tmp_path / f"config-{seed}.json"
    path.write_text(json.dumps(config), encoding="utf-8")
    return path


def _hashes(directory: Path) -> dict[str, str]:
    return {name: hashlib.sha256((directory / name).read_bytes()).hexdigest() for name in (
        "synthetic_station_demand.csv", "synthetic_od_demand.csv", "synthetic_section_loads.csv",
    )}


def test_default_simulation_configuration_has_requested_period_seed_and_timezone() -> None:
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    assert config["start_local"] == "2023-01-01T00:00:00"
    assert config["end_local_inclusive"] == "2025-12-31T23:00:00"
    assert config["timezone"] == "Asia/Kolkata"
    assert config["interval_minutes"] == 60
    assert config["expected_station_count"] == 26
    assert config["expected_hourly_timestamps"] == 26304
    assert config["expected_station_hour_records"] == 683904
    assert config["holiday_calendar"]["dates"] == []


def test_same_seed_reproduces_all_tables_and_different_seed_changes_them(tmp_path: Path) -> None:
    config = _small_config(tmp_path)
    one, two = tmp_path / "one", tmp_path / "two"
    first = generate_dataset(ROOT, config, one, allow_partial_period=True)
    second = generate_dataset(ROOT, config, two, allow_partial_period=True)
    assert first["station_hour_records"] == 26 * 168
    assert _hashes(one) == _hashes(two)
    assert first["summary_statistics"]["statistical_pattern_checks"] == {
        "weekday_mean_exceeds_weekend_mean": True,
        "morning_peak_exceeds_overnight_mean": True,
        "evening_peak_exceeds_overnight_mean": True,
        "station_level_variation_present": True,
        "monthly_variation_present": None,
    }
    different = tmp_path / "different"
    generate_dataset(ROOT, _small_config(tmp_path, seed=102), different, allow_partial_period=True)
    assert _hashes(one) != _hashes(different)


def test_ambiguous_station_is_excluded_from_od_but_station_demand_is_complete(tmp_path: Path) -> None:
    output = tmp_path / "dataset"
    summary = generate_dataset(ROOT, _small_config(tmp_path), output, allow_partial_period=True)
    assert summary["station_hour_records"] == 26 * 168
    assert summary["ambiguous_station_ids_excluded_from_od"] == ["MMTS-ST-019"]
    with (output / "synthetic_od_demand.csv").open(encoding="utf-8") as stream:
        next(stream)
        assert all("MMTS-ST-019" not in line for line in stream)
    with (output / "synthetic_station_demand.csv").open(encoding="utf-8") as stream:
        assert sum("MMTS-ST-019" in line for line in stream) == 168


def test_generation_rejects_wrong_station_registry_and_invalid_route_references(tmp_path: Path) -> None:
    config = json.loads(_small_config(tmp_path).read_text(encoding="utf-8"))
    config["expected_station_count"] = 25
    bad_config = tmp_path / "bad.json"
    bad_config.write_text(json.dumps(config), encoding="utf-8")
    with pytest.raises(DatasetGenerationError, match="exactly 25"):
        generate_dataset(ROOT, bad_config, tmp_path / "out", allow_partial_period=True)

    mapping_path = ROOT / config["provenance"]["source_route_mapping"]
    mapping_copy = tmp_path / "route-mapping.csv"
    shutil.copyfile(mapping_path, mapping_copy)
    content = mapping_copy.read_text(encoding="utf-8").replace("MMTS-ST-001", "UNKNOWN-STATION", 1)
    mapping_copy.write_text(content, encoding="utf-8")
    config["provenance"]["source_route_mapping"] = str(mapping_copy)
    config["expected_station_count"] = 26
    bad_config.write_text(json.dumps(config), encoding="utf-8")
    with pytest.raises(DatasetGenerationError, match="unknown station ID"):
        generate_dataset(ROOT, bad_config, tmp_path / "out-unknown", allow_partial_period=True)


def test_xgboost_adapter_requires_manifest_hash_and_preserves_synthetic_metadata(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    csv_path = tmp_path / "synthetic_station_demand.csv"
    csv_path.write_text("timestamp_local,total_station_activity,station_id\n2023-01-01 00:00:00,4,MMTS-ST-001\n", encoding="utf-8")
    digest = hashlib.sha256(csv_path.read_bytes()).hexdigest()
    od_path = tmp_path / "synthetic_od_demand.csv"
    section_path = tmp_path / "synthetic_section_loads.csv"
    od_path.write_text("test od table", encoding="utf-8")
    section_path.write_text("test section table", encoding="utf-8")
    (tmp_path / "dataset_03_summary.json").write_text(json.dumps({
        "dataset_id": "DATASET_03", "data_provenance": "SYNTHETIC", "measurement_type": "STATION_PASSENGER_ACTIVITY_SIMULATED",
        "random_seed": 19, "station_count": 1, "station_hour_records": 1,
        "summary_statistics": {"station_mean_activity": {"MMTS-ST-001": 4}},
        "files": {
            csv_path.name: digest,
            od_path.name: hashlib.sha256(od_path.read_bytes()).hexdigest(),
            section_path.name: hashlib.sha256(section_path.read_bytes()).hexdigest(),
        },
        "simulation_version": "MMTS_SYNTHETIC_DEMAND_V1", "period_start_local": "2023-01-01", "period_end_local": "2023-01-01",
    }), encoding="utf-8")
    captured: dict[str, object] = {}

    def fake_runner(source, mapping, output, **kwargs):
        captured.update({"source": source, "mapping": mapping, "output": output, **kwargs})
        run_directory = output / "new-run"
        run_directory.mkdir(parents=True)
        (run_directory / "evaluation_predictions.csv").write_text(
            "source_row,timestamp_utc,station_id,actual,baseline_prediction,xgboost_prediction\n"
            "2,2022-12-31T18:30:00.000Z,MMTS-ST-001,0,2,1\n"
            "3,2022-12-31T19:30:00.000Z,MMTS-ST-001,4,5,3\n",
            encoding="utf-8",
        )
        experiment_report = {"evaluation": {"predictions_artifact": "evaluation_predictions.csv"}}
        (run_directory / "report.json").write_text(json.dumps(experiment_report), encoding="utf-8")
        return {"run_directory": str(run_directory), "report": experiment_report}

    from metroinduct_ml.experiments import runner
    monkeypatch.setattr(runner, "run_experiment", fake_runner)
    result = run_mmts_synthetic_experiment(csv_path, tmp_path / "runs", config=ExperimentConfig(max_rows=10))
    assert result["run_directory"].endswith("new-run")
    metadata = captured["domain_metadata"]
    assert metadata["dataset_designation"] == "SYNTHETIC"
    assert metadata["simulation_seed"] == 19
    assert metadata["geography"].startswith("Hyderabad MMTS")
    assert captured["training_mode"] == "MMTS_SYNTHETIC_STATION_ACTIVITY_EXPERIMENTAL"
    assert captured["training_eligibility_policy"] == "SYNTHETIC_PIPELINE_DEVELOPMENT"
    assert captured["config"].max_rows >= 2
    assert captured["config"].timezone_offset_minutes == 330
    assert set(metadata["dataset_table_sha256"]) == {
        "synthetic_station_demand.csv", "synthetic_od_demand.csv", "synthetic_section_loads.csv",
    }
    details = result["report"]["synthetic_evaluation_details_payload"]
    assert details["evaluation_rows"] == 2
    assert details["zero_actual_rows_excluded_from_mape"] == 1
    assert details["by_station"]["MMTS-ST-001"]["xgboost_metrics"]["evaluation_row_count"] == 2
    assert (tmp_path / "runs" / "new-run" / "synthetic_evaluation_details.json").is_file()
    csv_path.write_text(csv_path.read_text(encoding="utf-8") + "2023-01-01 01:00:00,7,MMTS-ST-001\n", encoding="utf-8")
    with pytest.raises(SyntheticMmtsForecastError, match="hash"):
        run_mmts_synthetic_experiment(csv_path, tmp_path / "runs")


def test_synthetic_integrity_gate_is_separate_from_prototype_quality_gate(tmp_path: Path) -> None:
    output = tmp_path / "dataset"
    generate_dataset(ROOT, _small_config(tmp_path), output, allow_partial_period=True)
    path = output / "synthetic_station_demand.csv"
    document = load_csv_text(path.read_text(encoding="utf-8"), max_rows=10_000)
    report, accepted, _ = validate_dataset(
        document,
        DatasetColumnMapping(timestamp="timestamp_local", passenger_count="total_station_activity", station_id="station_id", data_source="data_provenance"),
        dataset_id="DATASET_03", timezone_offset_minutes=330, interval_minutes=60, dataset_name=path.name,
    )
    manifest = json.loads((output / "dataset_03_summary.json").read_text(encoding="utf-8"))
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    regular_gate = evaluate_dataset_quality_gate(report)
    synthetic_gate = evaluate_synthetic_pipeline_gate(report, accepted, manifest, source_sha256=digest, expected_sha256=digest, generated_tables_hash_verified=True)
    assert regular_gate["prototype_training_eligible"] is False
    assert synthetic_gate.synthetic_pipeline_training_eligible is True
    assert synthetic_gate.prototype_training_eligible is False
    assert synthetic_gate.station_aware_flags_retained == report.station_aware_suspicious_count


def test_synthetic_integrity_gate_rejects_manifest_hash_or_provenance_mismatch(tmp_path: Path) -> None:
    output = tmp_path / "dataset"
    generate_dataset(ROOT, _small_config(tmp_path), output, allow_partial_period=True)
    path = output / "synthetic_station_demand.csv"
    document = load_csv_text(path.read_text(encoding="utf-8"), max_rows=10_000)
    report, accepted, _ = validate_dataset(
        document,
        DatasetColumnMapping(timestamp="timestamp_local", passenger_count="total_station_activity", station_id="station_id", data_source="data_provenance"),
        dataset_id="DATASET_03", timezone_offset_minutes=330, interval_minutes=60, dataset_name=path.name,
    )
    manifest = json.loads((output / "dataset_03_summary.json").read_text(encoding="utf-8"))
    actual = hashlib.sha256(path.read_bytes()).hexdigest()
    assert not evaluate_synthetic_pipeline_gate(report, accepted, manifest, source_sha256=actual, expected_sha256="0" * 64, generated_tables_hash_verified=True).synthetic_pipeline_training_eligible
    bad_manifest = {**manifest, "data_provenance": "HISTORICAL"}
    assert not evaluate_synthetic_pipeline_gate(report, accepted, bad_manifest, source_sha256=actual, expected_sha256=actual, generated_tables_hash_verified=True).synthetic_pipeline_training_eligible


def test_generator_uses_section_capacity_flag_and_never_distance(tmp_path: Path) -> None:
    output = tmp_path / "dataset"
    summary = generate_dataset(ROOT, _small_config(tmp_path), output, allow_partial_period=True)
    assert summary["section_load_records"] == 66 * 168
    with (output / "synthetic_section_loads.csv").open(encoding="utf-8") as stream:
        header = next(stream)
        assert "distance_used" in header
        sample = next(stream)
        assert "NONE_UNVERIFIED_DISTANCE_NOT_USED" in sample
        assert "SYNTHETIC" in sample
        assert "900" in sample


def test_over_capacity_section_load_is_explicitly_flagged(tmp_path: Path) -> None:
    config = json.loads(_small_config(tmp_path).read_text(encoding="utf-8"))
    config["section_load_generation"]["assumed_train_capacity_passengers"] = 20
    config_path = tmp_path / "low-capacity.json"
    config_path.write_text(json.dumps(config), encoding="utf-8")
    summary = generate_dataset(ROOT, config_path, tmp_path / "overloads", allow_partial_period=True)
    assert summary["section_overload_records"] > 0


def test_validator_rejects_duplicate_station_key_and_incompatible_od_pair(tmp_path: Path) -> None:
    config_path = _small_config(tmp_path)
    config = json.loads(config_path.read_text(encoding="utf-8"))
    stations, mapping, sections, routes = _load_inputs(ROOT, config)
    output = tmp_path / "duplicate"
    generate_dataset(ROOT, config_path, output, allow_partial_period=True)
    station_path = output / "synthetic_station_demand.csv"
    station_lines = station_path.read_text(encoding="utf-8").splitlines()
    fields = station_lines[2].split(",")
    fields[2] = "MMTS-ST-001"
    station_lines[2] = ",".join(fields)
    station_path.write_text("\n".join(station_lines) + "\n", encoding="utf-8")
    summary = json.loads((output / "dataset_03_summary.json").read_text(encoding="utf-8"))
    od_pairs = _choose_od_pairs(mapping, set(config["ambiguous_station_ids_excluded_from_od"]), config["od_generation"]["pairs_per_route_per_hour"])
    with pytest.raises(DatasetGenerationError, match="Duplicate or unknown station-hour"):
        validate_generated_outputs(output, config, stations, sections, od_pairs, 168, summary, routes)

    output = tmp_path / "bad-od"
    generate_dataset(ROOT, config_path, output, allow_partial_period=True)
    od_path = output / "synthetic_od_demand.csv"
    od_lines = od_path.read_text(encoding="utf-8").splitlines()
    od_fields = od_lines[1].split(",")
    od_fields[5] = "MMTS-ST-019"
    od_lines[1] = ",".join(od_fields)
    od_path.write_text("\n".join(od_lines) + "\n", encoding="utf-8")
    summary = json.loads((output / "dataset_03_summary.json").read_text(encoding="utf-8"))
    with pytest.raises(DatasetGenerationError, match="Invalid route-compatible OD"):
        validate_generated_outputs(output, config, stations, sections, od_pairs, 168, summary, routes)

