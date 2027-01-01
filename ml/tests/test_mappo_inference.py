from __future__ import annotations

import json
from pathlib import Path
import shutil
import pytest

from fastapi.testclient import TestClient

from metroinduct_ml.api.main import app


ROOT = Path(__file__).resolve().parents[2]
CHECKPOINT = ROOT / "ml" / "experiments" / "marl_task5_v1" / "training" / "marl-task5-12ep-seed-41001-v1" / "episode-000001.json"
TEMPLATE = ROOT / "ml" / "experiments" / "marl_task17_eval" / "episode_template.json"


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is required by the canonical TypeScript simulator bridge")
def test_saved_mappo_checkpoint_runs_one_period_with_current_eligibility_mask() -> None:
    episode_input = json.loads(TEMPLATE.read_text(encoding="utf-8"))
    episode_input["fleetSource"] = "OFFLINE_FIXTURE"
    episode_input["randomSeed"] = 0
    # Model an accepted maintenance update in the current application snapshot.
    # The existing TypeScript eligibility evaluator must remove this train before policy selection.
    updated_train = next(train for train in episode_input["fleetSnapshot"] if train["trainId"] == "T-101")
    updated_train["operationalStatus"] = "MAINTENANCE"
    updated_train["maintenanceStatus"] = "DUE"
    response = TestClient(app).post("/api/v1/marl/inference", json={
        "simulator_version": "1.3.0", "episode_input": episode_input,
    })
    assert response.status_code == 200, response.text
    result = response.json()

    assert result["status"] == "COMPLETED"
    assert result["checkpoint"]["runId"] == "marl-task5-12ep-seed-41001-v1"
    assert result["checkpoint"]["environmentVersion"] == "1.3.0"
    step = result["completedStep"]
    assert step["demandMeasure"] == "PASSENGERS_PER_TRAIN_LOAD_WINDOW"
    profile = result["demandIntegration"]
    assert result["xgboostUsed"] is False
    assert profile["provenance"] == "SYNTHETIC"
    assert profile["measurement"] == "PASSENGERS_PER_TRAIN_LOAD_WINDOW"
    assert profile["operationalValidation"] is False
    assert profile["peakConcurrentSyntheticPassengerCount"] == step["forecastedDemand"]
    assert profile["peakRouteId"] and profile["peakSectionId"]
    assert profile["routeSectionLoads"]
    assert step["deployedTrainIds"] and step["standbyTrainIds"]
    selected = step["deployedTrainIds"] + step["standbyTrainIds"]
    eligible = set(step["eligibleDeploymentCandidateIds"]) | set(step["eligibleStandbyCandidateIds"])
    assert len(selected) == len(set(selected))
    assert set(selected) <= eligible
    assert not set(selected) & set(step["maintenanceTrainIds"])
    assert "T-101" not in selected
    assert "T-101" in result["excludedMaintenanceTrainIds"]
    assert result["eligibilityViolations"] == 0
    assert result["excludedMaintenanceTrainIds"] == step["maintenanceTrainIds"]


def test_inference_rejects_checkpoint_contract_version_mismatch_at_api_boundary() -> None:
    response = TestClient(app).post("/api/v1/marl/inference", json={
        "simulator_version": "1.0.0",
        "episode_input": {
            "scenario": "BASELINE", "fleetSource": "OFFLINE_FIXTURE",
            "fleetSnapshot": [{}], "operatingPeriod": {"start": "x", "end": "y"}, "randomSeed": 0,
        },
    })
    assert response.status_code == 422
