import json
from pathlib import Path

import pytest

pytest.importorskip("numpy", reason="Install ml[experiment] to test feature ablations")
from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.experiments import ablation as ablation_module
from metroinduct_ml.experiments.ablation import run_ablation_study
from metroinduct_ml.experiments.runner import select_feature_columns


def test_feature_ablation_removes_only_requested_group_and_keeps_series_identity() -> None:
    names = [
        "hour", "day_of_week", "is_weekend", "month", "lag_1", "lag_24", "lag_168",
        "rolling_mean_3", "rolling_mean_24", "station_id__category_0", "route_id__category_0",
    ]
    no_lag = [names[index] for index in select_feature_columns(names, frozenset({"calendar", "rolling"}))]
    assert not {"lag_1", "lag_24", "lag_168"} & set(no_lag)
    assert {"hour", "rolling_mean_3", "rolling_mean_24", "station_id__category_0", "route_id__category_0"} <= set(no_lag)
    no_calendar = [names[index] for index in select_feature_columns(names, frozenset({"lag", "rolling"}))]
    assert not {"hour", "day_of_week", "is_weekend", "month"} & set(no_calendar)


def test_feature_ablation_rejects_empty_or_unknown_group_selection() -> None:
    with pytest.raises(ValueError):
        select_feature_columns(["hour"], frozenset())
    with pytest.raises(ValueError):
        select_feature_columns(["hour"], frozenset({"future_feature_group"}))


def test_missing_source_persists_blocked_experiment_artifact_without_metrics(tmp_path: Path) -> None:
    missing_csv = tmp_path / "not_present.csv"
    result = run_ablation_study(
        missing_csv,
        DatasetColumnMapping(
            date="Date", hour="Hour", passenger_count="Ridership", station_id="Station", station_level=True,
        ),
        tmp_path / "studies",
    )
    report_path = Path(result["report_path"])
    restored = json.loads(report_path.read_text(encoding="utf-8"))
    assert restored["study"]["status"] == "BLOCKED"
    assert len(restored["experiments"]) == 5
    assert all(item["status"] == "BLOCKED" and item["metrics"] is None for item in restored["experiments"])
    assert "no metrics" in restored["reasons"][0].lower()


def test_ablation_blocks_ineligible_dataset_before_any_experiment_fit(tmp_path: Path, monkeypatch) -> None:
    csv_path = tmp_path / "short.csv"
    csv_path.write_text(
        "Date,Hour,Station,Ridership\n2026-01-01,0,A,10\n2026-01-01,1,A,11\n",
        encoding="utf-8",
    )

    def forbidden_experiment(*args, **kwargs):
        pytest.fail("An ineligible ablation study must not call the model experiment runner.")

    monkeypatch.setattr(ablation_module, "run_experiment", forbidden_experiment)
    result = run_ablation_study(
        csv_path,
        DatasetColumnMapping(
            date="Date", hour="Hour", passenger_count="Ridership", station_id="Station", station_level=True,
        ),
        tmp_path / "studies",
    )

    assert result["report"]["study"]["status"] == "BLOCKED"
    assert result["report"]["dataset"]["prototype_training_eligible"] is False
    assert result["report"]["reasons"]
    assert all(item["status"] == "BLOCKED" and item["metrics"] is None for item in result["report"]["experiments"])
