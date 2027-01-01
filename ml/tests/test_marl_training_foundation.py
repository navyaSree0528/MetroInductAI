from __future__ import annotations

import shutil
import math
from pathlib import Path
from typing import Any, Mapping

import pytest

from metroinduct_ml.marl.bridge import SimulationBridgeError, TypeScriptMarlEnvironmentClient
from metroinduct_ml.marl.checkpoints import CheckpointStore
from metroinduct_ml.marl.configuration import MAPPOHyperparameters, MarlRunConfiguration
from metroinduct_ml.marl.episode import CooperativeEpisodeRunner, PolicyPair
from metroinduct_ml.marl.evaluation import (
    _episode_metrics,
    evaluate_cp_sat_episode,
    evaluate_deterministic_episode,
    paired_algorithm_comparison,
    paired_policy_seed_comparison,
)
from metroinduct_ml.marl.mappo import (
    CANDIDATE_STATE_SIZE,
    CRITIC_STATE_SIZE,
    FLEET_STATE_SIZE,
    GLOBAL_STATE_SIZE,
    SERVICE_STATE_SIZE,
    MAPPOTrainer,
    MAPPONetworks,
    encode_candidate,
    encode_critic_state,
    encode_fleet_state,
    encode_service_state,
    load_mappo_checkpoint,
    make_mappo_policies,
    service_action_mask,
    train_mappo,
)
from metroinduct_ml.marl.scenarios import apply_fleet_profile

ROOT = Path(__file__).resolve().parents[2]
BRIDGE = ROOT / "src" / "services" / "marlTrainingBridge.ts"

REWARD_WEIGHTS = {
    "version": "marl-reward-v2",
    "service": {"demandCoverage": 0.35, "deploymentShortageAvoidance": 0.25, "standbyShortageAvoidance": 0.1,
                "requestEfficiency": 0.2, "periodToPeriodStability": 0.1},
    "fleet": {"deploymentFulfillment": 0.4, "standbyFulfillment": 0.2,
              "eligibilityWarningAvoidance": 0.2, "lowerMileageSelectionPreference": 0.2},
    "shared": {"demandCoverage": 0.3, "deploymentFulfillment": 0.2,
               "standbyFulfillment": 0.1, "requestEfficiency": 0.15,
               "eligibilityWarningAvoidance": 0.15, "lowerMileageSelectionPreference": 0.1},
    "creditAssignment": {"version": "marl-credit-v1", "serviceSharedRewardWeight": 0.5,
                         "fleetSharedRewardWeight": 0.5, "marginalContributionWeight": 0.2},
}


def _fleet_fixture() -> list[dict[str, Any]]:
    trains: list[dict[str, Any]] = []
    for index in range(4):
        train_id = f"TEST-{index + 1:02d}"
        trains.append({
            "id": train_id.lower(), "trainId": train_id, "depotId": "test-depot", "trainType": "Offline fixture",
            "passengerCapacity": 1000, "mileage": 10000 + index * 1000, "operationalStatus": "AVAILABLE",
            "maintenanceStatus": "OK", "maintenanceDueDate": "2026-12-31T00:00:00.000Z", "mileageLimitKm": 50000,
            "cleaningStatus": "CLEAN", "lastCleaningDate": "2026-11-30T20:00:00.000Z",
            "fitnessCertificate": {"certificateId": f"TEST-CERT-{index + 1}", "status": "VALID",
                                   "validFrom": "2026-01-01T00:00:00.000Z", "validUntil": "2027-01-01T00:00:00.000Z"},
            "operationalReadiness": True, "currentAssignment": None, "activeRestrictions": [], "standbyEligible": True,
            "dataProvenance": "SYNTHETIC_DEMO", "currentStatus": "AVAILABLE", "trackNumber": index + 1,
            "lastMaintenanceDate": "2026-10-01", "updatedAt": "2026-11-30T20:00:00.000Z",
        })
    return trains


def _episode_input() -> dict[str, Any]:
    return {
        "scenario": "BASELINE", "fleetSnapshot": _fleet_fixture(), "fleetSource": "SYNTHETIC_DEMO",
        "operatingPeriod": {"operatingDate": "2026-12-01", "hour": 0, "timeZone": "Asia/Kolkata",
                            "start": "2026-11-30T18:30:00.000Z", "end": "2026-11-30T19:30:00.000Z"},
        "randomSeed": 9182,
    }


class RetainServicePolicy:
    def select_action(self, observation: Mapping[str, Any]) -> str:
        assert observation["demand"]["demandMeasure"] == "PASSENGERS_PER_TRAIN_LOAD_WINDOW"
        return "KEEP_REQUIREMENT"


class FirstLegalFleetPolicy:
    def select_action(self, observation: Mapping[str, Any]) -> str | None:
        legal = observation["legalTrainIds"]
        return legal[0] if legal else None


def _mappo_config(run_id: str = "mappo-test") -> MarlRunConfiguration:
    return MarlRunConfiguration(
        run_id=run_id, algorithm="MAPPO", environment_version="1.3.0", base_seed=9182, episode_count=1,
        scenarios=("BASELINE",),
        hyperparameters=MAPPOHyperparameters(learning_rate=0.0003, discount_factor=0.99, gae_lambda=0.95,
                                             clip_ratio=0.2, entropy_coefficient=0.01, value_loss_coefficient=0.5,
                                             max_gradient_norm=0.5, update_epochs=1, minibatch_size=16),
        reward_weights=REWARD_WEIGHTS, config_version="marl-config-v1",
    )


def _bridge() -> TypeScriptMarlEnvironmentClient:
    node = shutil.which("node")
    if not node or not (ROOT / "node_modules" / "tsx").exists():
        pytest.skip("Node.js and the repository-local tsx package are required for authoritative simulator integration.")
    return TypeScriptMarlEnvironmentClient([node, "--import", "tsx", str(BRIDGE)], cwd=str(ROOT), timeout_seconds=30)


def test_episode_runner_uses_typescript_environment_for_full_deterministic_episode() -> None:
    with _bridge() as environment:
        runner = CooperativeEpisodeRunner(environment, PolicyPair(RetainServicePolicy(), FirstLegalFleetPolicy()))
        result = runner.run(_episode_input(), REWARD_WEIGHTS)
    assert result.environment_version == "1.3.0"
    assert result.seed == 9182
    assert result.metrics["period_count"] == 24
    assert len(result.periods) == 24
    assert all(period.completed_step["simulated"] is True for period in result.periods)
    assert all(period.completed_step["demandMeasure"] == "PASSENGERS_PER_TRAIN_LOAD_WINDOW" for period in result.periods)
    assert all(period.reward["sharedReward"] is not None for period in result.periods)
    for period in result.periods:
        step = period.completed_step
        assert not (set(step["deployedTrainIds"]) & set(step["standbyTrainIds"]))
        assert step["deploymentShortage"] == max(0, step["requestedDeploymentTrainCount"] - step["actualDeploymentTrainCount"])
        assert step["standbyShortage"] == max(0, step["requestedStandbyCount"] - step["actualStandbyCount"])


def test_checkpoint_is_reproducible_versioned_and_integrity_checked(tmp_path: Path) -> None:
    store = CheckpointStore(tmp_path)
    path = store.save(run_id="mappo-smoke", episode=24, algorithm="MAPPO", environment_version="1.3.0",
                      configuration={"seed": 9182, "scenario": "BASELINE"},
                      policy_state={"service": {"weights": [0.1, 0.2]}, "fleet": {"weights": [0.3]}})
    restored = store.load(path)
    assert restored["algorithm"] == "MAPPO"
    assert restored["policy_state"]["service"]["weights"] == [0.1, 0.2]
    with pytest.raises(FileExistsError):
        store.save(run_id="mappo-smoke", episode=24, algorithm="MAPPO", environment_version="1.3.0",
                   configuration={"seed": 9182}, policy_state={})

    path.write_text(path.read_text(encoding="utf-8").replace('"episode": 24', '"episode": 25'), encoding="utf-8")
    with pytest.raises(ValueError, match="integrity"):
        store.load(path)


def test_bridge_rejects_step_before_reset() -> None:
    with _bridge() as environment:
        with pytest.raises(SimulationBridgeError, match="RESET"):
            environment.step({"type": "SERVICE", "action": "KEEP_REQUIREMENT"})


def test_deterministic_bridge_returns_agent_and_allocator_results_with_eligibility_respected() -> None:
    with _bridge() as environment:
        reset = environment.reset(_episode_input(), REWARD_WEIGHTS)
        response = environment.deterministic_step()
    assert reset["environmentVersion"] == "1.3.0"
    assert response["status"] == "DETERMINISTIC_STEP"
    for key in ("completedStep", "baselineStep", "reward", "baselineReward"):
        assert isinstance(response[key], dict)
    for step_key in ("completedStep", "baselineStep"):
        step = response[step_key]
        selected = set(step["deployedTrainIds"]) | set(step["standbyTrainIds"])
        eligible = set(step["eligibleDeploymentCandidateIds"]) | set(step["eligibleStandbyCandidateIds"])
        assert selected <= eligible
        assert not (set(step["deployedTrainIds"]) & set(step["standbyTrainIds"]))
    assert response["completedStep"]["deployedTrainIds"] == response["baselineStep"]["deployedTrainIds"]
    assert response["completedStep"]["standbyTrainIds"] == response["baselineStep"]["standbyTrainIds"]
    assert response["completedStep"]["deploymentShortage"] == response["baselineStep"]["deploymentShortage"]


def test_evaluation_metrics_distinguish_train_shortage_and_compatible_demand_coverage() -> None:
    step = {"deploymentShortage": 2, "standbyShortage": 1, "demandMeasure": "PASSENGERS_PER_TRAIN_LOAD_WINDOW",
            "demandQualityStatus": "VALID", "demandCoverageRatio": 0.75,
            "eligibleDeploymentCandidateIds": ["T-1", "T-2"], "eligibleStandbyCandidateIds": ["T-3"],
            "deployedTrainIds": ["T-1"], "standbyTrainIds": ["T-3"]}
    other = {**step, "deploymentShortage": 0, "standbyShortage": 0, "demandMeasure": "STATION_PASSENGER_ENTRIES"}
    reward = {"sharedReward": 0.5, "serviceReward": 0.4, "fleetReward": 0.6}
    metrics = _episode_metrics([(step, reward), (other, reward)])
    assert metrics["deployment_shortage_total"] == 2
    assert metrics["standby_shortage_total"] == 1
    assert metrics["demand_coverage_periods"] == 1
    assert metrics["demand_coverage_mean_compatible_periods"] == 0.75
    assert metrics["eligibility_violations"] == 0
    assert metrics["total_shared_reward"] == 1.0
    assert metrics["mean_deployment_utilization"] == 0.5
    assert metrics["mean_standby_utilization"] == 1.0
    assert metrics["mean_total_selected_fleet_utilization"] == 2 / 3
    assert metrics["eligible_deployment_fleet_mean"] == 2
    assert metrics["eligible_standby_fleet_mean"] == 1


def test_evaluation_utilization_uses_separate_eligible_denominators_and_zero_fleet_is_unavailable() -> None:
    step = {"deploymentShortage": 0, "standbyShortage": 0, "demandMeasure": "UNKNOWN",
            "demandQualityStatus": "UNKNOWN", "demandCoverageRatio": None,
            "eligibleDeploymentCandidateIds": ["D-1", "D-2"], "eligibleStandbyCandidateIds": ["S-1"],
            "deployedTrainIds": ["D-1", "OUTSIDE"], "standbyTrainIds": []}
    empty = {**step, "eligibleDeploymentCandidateIds": [], "eligibleStandbyCandidateIds": [],
             "deployedTrainIds": [], "standbyTrainIds": []}
    metrics = _episode_metrics([(step, {}), (empty, {})])
    assert metrics["mean_deployment_utilization"] == 0.5
    assert metrics["mean_standby_utilization"] == 0.0
    assert metrics["mean_total_selected_fleet_utilization"] == 1 / 3
    assert metrics["deployment_utilization_periods"] == 1
    assert metrics["standby_utilization_periods"] == 1
    assert metrics["total_fleet_utilization_periods"] == 1
    assert metrics["eligible_deployment_fleet_mean"] == 1
    assert metrics["eligible_standby_fleet_mean"] == 0.5
    assert metrics["eligibility_violations"] == 1


def test_service_action_mask_excludes_decrement_at_zero_and_increment_at_maximum() -> None:
    base = {"baselineRequirement": {"requiredDeploymentTrains": 0}}
    assert service_action_mask({**base, "maximumDeploymentRequest": 5}) == [True, False, True]
    assert service_action_mask({"baselineRequirement": {"requiredDeploymentTrains": 5},
                                "maximumDeploymentRequest": 5}) == [True, True, False]
    assert service_action_mask({"baselineRequirement": {"requiredDeploymentTrains": 2},
                                "maximumDeploymentRequest": 5}) == [True, True, True]
    assert service_action_mask({"baselineRequirement": {"requiredDeploymentTrains": 8},
                                "maximumDeploymentRequest": 5}) == [True, False, False]
    with pytest.raises(ValueError, match="non-negative integers"):
        service_action_mask({"baselineRequirement": {"requiredDeploymentTrains": -1}, "maximumDeploymentRequest": 5})


def test_service_policy_sampling_never_selects_actions_invalid_at_requirement_bounds() -> None:
    import torch

    networks = MAPPONetworks(seed=500)
    with torch.no_grad():
        networks.service_actor.network[-1].bias.copy_(torch.tensor([0.0, 100.0, 100.0]))
    policy = make_mappo_policies(networks).service
    observation = {"demand": {"predictedDemand": 1000, "demandMeasure": "PASSENGERS_PER_TRAIN_LOAD_WINDOW"},
                   "baselineRequirement": {"requiredDeploymentTrains": 0, "effectivePassengerCapacityPerTrain": 1000,
                                           "configuredStandbyTrains": 0},
                   "maximumDeploymentRequest": 3, "eligibleDeploymentCandidateCount": 2,
                   "totalFleetCount": 3, "eligibleStandbyCandidateCount": 2, "unavailableTrainCount": 1,
                   "maintenanceDueTrainCount": 0, "restrictedTrainCount": 0, "unverifiedTrainCount": 3,
                   "nominalPassengerCapacityPerTrain": 1200, "comfortFactor": 0.85,
                   "operatingPeriod": {"operatingDate": "2026-12-01", "hour": 8},
                   "periodIndex": 0, "scenario": "BASELINE"}
    for _ in range(40):
        assert policy.select_action(observation) != "REQUEST_ONE_FEWER"
        assert policy.last_decision is not None
        assert policy.last_decision["action_mask"] == [True, False, True]
        assert policy.last_decision["action_probabilities"][1] == 0.0
        assert sum(policy.last_decision["action_probabilities"]) == pytest.approx(1.0)
    observation["baselineRequirement"]["requiredDeploymentTrains"] = 3
    for _ in range(40):
        assert policy.select_action(observation) != "REQUEST_ONE_MORE"
        assert policy.last_decision is not None
        assert policy.last_decision["action_mask"] == [True, True, False]


def test_paired_comparison_preserves_policy_seed_case_differences_and_variation() -> None:
    def episode(scenario: str, seed: int, coverage: float, shortage: float,
                policy_seed: int | None = None) -> dict[str, Any]:
        row: dict[str, Any] = {"scenario": scenario, "seed": seed,
                               "metrics": {"demand_coverage_mean_compatible_periods": coverage,
                                           "deployment_shortage_total": shortage}}
        if policy_seed is not None:
            row.update({"training_base_seed": policy_seed, "training_run_id": f"run-{policy_seed}",
                        "checkpoint_sha256": f"sha-{policy_seed}"})
        return row

    baseline = [episode("BASELINE", 1, 0.8, 1), episode("SURGE", 1, 0.6, 2)]
    learned = [episode("BASELINE", 1, 0.7, 2, 10), episode("SURGE", 1, 0.5, 4, 10),
               episode("BASELINE", 1, 0.9, 1, 20), episode("SURGE", 1, 0.7, 2, 20)]
    comparison = paired_policy_seed_comparison(baseline, learned)
    assert comparison["policy_seed_count"] == 2
    assert comparison["baseline_case_count"] == 2
    assert len(comparison["case_level_performance_differences"]) == 4
    assert comparison["policy_seed_variation"]["demand_coverage_mean_compatible_periods"] == {
        "policy_seed_count": 2, "mean_paired_delta": pytest.approx(0.0),
        "population_standard_deviation": pytest.approx(0.1),
        "minimum_paired_delta": pytest.approx(-0.1), "maximum_paired_delta": pytest.approx(0.1),
    }
    assert "no random draws" in comparison["interpretation"]
    with pytest.raises(ValueError, match="no matching deterministic baseline"):
        paired_policy_seed_comparison(baseline, [episode("OTHER", 1, 0.5, 2, 10)])


def test_run_configuration_records_scenario_seed_schedule_and_explicit_hyperparameters() -> None:
    config = MarlRunConfiguration(
        run_id="offline-eval-01", algorithm="MAPPO", environment_version="1.3.0", base_seed=400,
        episode_count=3, scenarios=("BASELINE", "SURGE"),
        hyperparameters=MAPPOHyperparameters(learning_rate=0.0003, discount_factor=0.99, gae_lambda=0.95,
                                             clip_ratio=0.2, entropy_coefficient=0.01, value_loss_coefficient=0.5,
                                             max_gradient_norm=0.5, update_epochs=4, minibatch_size=32),
        reward_weights=REWARD_WEIGHTS, config_version="marl-config-v1")
    assert [config.episode_seed(index) for index in range(3)] == [400, 401, 402]
    assert [config.episode_scenario(index) for index in range(3)] == ["BASELINE", "SURGE", "BASELINE"]
    assert config.to_dict()["hyperparameters"]["gae_lambda"] == 0.95
    assert config.to_dict()["observation_schema_version"] == "marl-observation-v3"
    assert config.to_dict()["reward_function_version"] == "marl-reward-v2"
    assert config.to_dict()["credit_assignment_version"] == "marl-credit-v1"

    with pytest.raises(ValueError, match="seed"):
        MarlRunConfiguration(
            run_id="bad", algorithm="MAPPO", environment_version="1.3.0", base_seed=0xFFFFFFFF,
            episode_count=2, scenarios=("BASELINE",), hyperparameters=config.hyperparameters,
            reward_weights=REWARD_WEIGHTS, config_version="v1",
        )
    with pytest.raises(ValueError, match="marl-reward-v2"):
        MarlRunConfiguration(
            run_id="bad-reward", algorithm="MAPPO", environment_version="1.3.0", base_seed=10,
            episode_count=1, scenarios=("BASELINE",), hyperparameters=config.hyperparameters,
            reward_weights={**REWARD_WEIGHTS, "version": "marl-reward-v1"}, config_version="v1",
        )
    invalid_credit = {**REWARD_WEIGHTS, "creditAssignment": {**REWARD_WEIGHTS["creditAssignment"],
                                                              "marginalContributionWeight": 0.5}}
    with pytest.raises(ValueError, match="cannot exceed 0.25"):
        MarlRunConfiguration(
            run_id="bad-credit", algorithm="MAPPO", environment_version="1.3.0", base_seed=10,
            episode_count=1, scenarios=("BASELINE",), hyperparameters=config.hyperparameters,
            reward_weights=invalid_credit, config_version="v1",
        )


def test_episode_assigns_role_specific_rewards_and_individual_selection_differences() -> None:
    with _bridge() as environment:
        episode = CooperativeEpisodeRunner(
            environment, PolicyPair(RetainServicePolicy(), FirstLegalFleetPolicy())
        ).run(_episode_input(), REWARD_WEIGHTS)
    first = episode.periods[0]
    expected_service = 0.5 * first.reward["sharedReward"] + 0.5 * first.reward["serviceReward"]
    expected_fleet_period = 0.5 * first.reward["sharedReward"] + 0.5 * first.reward["fleetReward"]
    assert first.service_learning_reward == pytest.approx(expected_service)
    assert first.fleet_decisions
    assert sum(float(decision["learning_reward"]) for decision in first.fleet_decisions) == pytest.approx(expected_fleet_period)
    selected = [decision for decision in first.fleet_decisions if decision["selection_contribution"] is not None]
    assert selected
    assert all(decision["action"]["trainId"] == decision["selection_contribution"]["trainId"] for decision in selected)
    assert all(decision["action"]["phase"] == decision["selection_contribution"]["phase"] for decision in selected)
    assert sum(float(decision["marginal_centered_difference"]) for decision in selected) == pytest.approx(0.0)
    assert all(isinstance(decision["marginal_role_reward_difference"], (int, float)) for decision in selected)
    if len(selected) > 1:
        differences = [decision["marginal_shared_reward_difference"] for decision in selected]
        assert all(isinstance(value, (int, float)) for value in differences)
        assert len(set(round(float(value), 8) for value in differences)) > 1


def test_actor_critic_forward_shapes_and_fleet_legal_action_mask() -> None:
    import torch
    from torch.distributions import Categorical

    networks = MAPPONetworks(seed=31)
    service_state = torch.zeros(SERVICE_STATE_SIZE)
    fleet_state = torch.zeros(FLEET_STATE_SIZE)
    critic_state = torch.zeros(CRITIC_STATE_SIZE)
    service_logits = networks.service_actor(service_state)
    candidate_features = torch.zeros((2, CANDIDATE_STATE_SIZE))
    mask = torch.tensor([False, True, True])
    fleet_logits = networks.fleet_actor(fleet_state, candidate_features, mask)
    assert service_logits.shape == (3,)
    assert fleet_logits.shape == (3,)
    assert networks.critic(critic_state).shape == (2,)
    assert Categorical(logits=fleet_logits).probs[0].item() == 0.0


def test_gae_uses_terminal_zero_bootstrap_and_discounted_temporal_rewards() -> None:
    advantages, returns = MAPPOTrainer._gae([1.0, 1.0], [0.5, 0.25], 1.0, 1.0)
    assert advantages == [1.5, 0.75]
    assert returns == [2.0, 1.0]


def test_short_mappo_training_updates_parameters_and_checkpoint_loads_for_inference(tmp_path: Path) -> None:
    base = _mappo_config()
    config = MarlRunConfiguration(**{
        **base.__dict__, "validation_scenarios": ("SURGE",),
        "validation_fleet_profiles": ("MAINTENANCE_STRESS",),
    })
    checkpoint_store = CheckpointStore(tmp_path)
    with _bridge() as environment:
        networks, metrics = train_mappo(environment, config, _episode_input(), checkpoint_store=checkpoint_store)
    assert len(metrics) == 1
    assert metrics[0]["service_decision_count"] == 24
    assert metrics[0]["fleet_decision_count"] > 0
    assert metrics[0]["centralized_critic_loss"] >= 0
    assert metrics[0]["parameter_delta_l2"] > 0
    assert math.isfinite(metrics[0]["approximate_kl"])
    assert 0 <= metrics[0]["clip_fraction"] <= 1
    assert metrics[0]["value_prediction_mae"] >= 0
    assert metrics[0]["mean_preclip_gradient_norm"] >= 0
    assert metrics[0]["best_validation_checkpoint"] is True
    assert metrics[0]["validation_shared_reward_mean"] is not None
    assert metrics[0]["best_validation_episode"] == 1
    assert "components_shared_demandCoverage_mean" in metrics[0]
    assert "weightedContributions_shared_requestEfficiency_mean" in metrics[0]
    checkpoint = tmp_path / config.run_id / "episode-000001.json"
    inference_networks = MAPPONetworks(seed=999)
    restored = load_mappo_checkpoint(checkpoint_store, checkpoint, expected_environment_version="1.3.0",
                                     networks=inference_networks)
    assert restored["algorithm"] == "MAPPO"
    assert inference_networks.export_policy_state() == networks.export_policy_state()
    with pytest.raises(ValueError, match="environment version mismatch"):
        load_mappo_checkpoint(checkpoint_store, checkpoint, expected_environment_version="2.0.0",
                              networks=MAPPONetworks(seed=2))
    with _bridge() as environment:
        reset = environment.reset(_episode_input(), REWARD_WEIGHTS)
        policies = make_mappo_policies(inference_networks, deterministic=True)
        service_action = policies.service.select_action(reset["serviceObservation"])
        assert service_action in {"KEEP_REQUIREMENT", "REQUEST_ONE_FEWER", "REQUEST_ONE_MORE"}
        fleet_response = environment.step({"type": "SERVICE", "action": service_action})
        if fleet_response["fleetObservation"] is not None:
            fleet_observation = fleet_response["fleetObservation"]
            train_id = policies.fleet.select_action(fleet_observation)
            assert train_id is None or train_id in fleet_observation["legalTrainIds"]


def test_short_training_run_is_repeatable_for_same_seed_and_configuration() -> None:
    config = _mappo_config("mappo-repeat")
    with _bridge() as environment:
        first, first_metrics = train_mappo(environment, config, _episode_input())
        second, second_metrics = train_mappo(environment, config, _episode_input())
    assert first.export_policy_state() == second.export_policy_state()
    assert first_metrics == second_metrics


def _service_observation() -> dict[str, Any]:
    return {
        "operatingPeriod": {"operatingDate": "2026-12-01", "hour": 8},
        "scenario": "BASELINE",
        "demand": {"predictedDemand": 1700, "demandMeasure": "PASSENGERS_PER_TRAIN_LOAD_WINDOW",
                   "provenance": "SYNTHETIC", "qualityStatus": "NOT_APPLICABLE",
                   "sourceKind": "SYNTHETIC_SCENARIO", "compatibleWithTrainPlanning": True},
        "baselineRequirement": {"requiredDeploymentTrains": 2, "configuredStandbyTrains": 1,
                                "effectivePassengerCapacityPerTrain": 1000},
        "maximumDeploymentRequest": 6, "eligibleDeploymentCandidateCount": 3,
        "totalFleetCount": 4, "eligibleStandbyCandidateCount": 3, "unavailableTrainCount": 1,
        "maintenanceDueTrainCount": 0, "restrictedTrainCount": 0, "unverifiedTrainCount": 4,
        "nominalPassengerCapacityPerTrain": 1200, "comfortFactor": 0.85, "previousAssignments": None,
    }


def test_versioned_encoders_represent_service_fleet_and_joint_critic_context() -> None:
    service = _service_observation()
    candidates = [
        {"trainId": "T-1", "trainType": "Type A", "mileageKm": 0, "mileageValueStatus": "VALID",
         "mileageLimitKm": 50000, "mileageLimitStatus": "VALID", "operationalStatus": "AVAILABLE",
         "operationalReadiness": True, "maintenanceStatus": "OK", "cleaningStatus": "CLEAN",
         "certificateStatus": "VALID", "currentAssignment": None, "eligibleForDeployment": True,
         "eligibleForStandby": True, "selectedForDeployment": False, "selectedForStandby": False,
         "legalForCurrentPhase": True, "eligibilityDataAvailable": True, "activeRestriction": False,
         "criticalMaintenanceRestriction": False, "eligibilityReasonCodes": []},
        {"trainId": "T-2", "trainType": None, "mileageKm": None, "mileageValueStatus": "MISSING",
         "mileageLimitKm": None, "mileageLimitStatus": "MISSING", "operationalStatus": None,
         "operationalReadiness": None, "maintenanceStatus": None, "cleaningStatus": None,
         "certificateStatus": None, "currentAssignment": None, "eligibleForDeployment": False,
         "eligibleForStandby": False, "selectedForDeployment": False, "selectedForStandby": False,
         "legalForCurrentPhase": False, "eligibilityDataAvailable": False, "activeRestriction": False,
         "criticalMaintenanceRestriction": False, "eligibilityReasonCodes": []},
    ]
    fleet = {"phase": "DEPLOYMENT", "serviceAction": "KEEP_REQUIREMENT", "requestedDeploymentTrainCount": 2,
             "requestedStandbyCount": 1, "eligibleDeploymentCandidateIds": ["T-1"],
             "eligibleStandbyCandidateIds": ["T-1"], "selectedDeploymentTrainIds": [], "selectedStandbyTrainIds": [],
             "legalTrainIds": ["T-1"], "feasibilityResponse": {"result": {"deploymentShortage": 1,
                                                                           "standbyShortage": 0}},
             "serviceRequest": {"warnings": []}, "candidates": candidates}
    assert len(encode_service_state(service)) == SERVICE_STATE_SIZE
    assert len(encode_fleet_state(service, fleet)) == FLEET_STATE_SIZE
    assert len(encode_critic_state(service, fleet)) == CRITIC_STATE_SIZE
    assert len(encode_candidate(candidates[0])) == CANDIDATE_STATE_SIZE
    assert len(encode_candidate(candidates[1])) == CANDIDATE_STATE_SIZE
    assert encode_candidate(candidates[0]) != encode_candidate(candidates[1])


def test_candidate_encoder_rejects_malformed_validity_metadata() -> None:
    candidate = {"trainId": "T-1", "mileageKm": -1, "mileageValueStatus": "VALID",
                 "mileageLimitKm": None, "mileageLimitStatus": "MISSING", "eligibilityReasonCodes": []}
    with pytest.raises(ValueError, match="marked valid"):
        encode_candidate(candidate)


def test_old_policy_contract_checkpoint_fails_closed_without_mutating_artifact(tmp_path: Path) -> None:
    store = CheckpointStore(tmp_path)
    checkpoint = store.save(run_id="old-contract", episode=1, algorithm="MAPPO", environment_version="1.3.0",
                            configuration={"policy_contract_version": "mappo-policy-v2"}, policy_state={})
    with pytest.raises(ValueError, match="incompatible"):
        load_mappo_checkpoint(store, checkpoint, expected_environment_version="1.3.0", networks=MAPPONetworks(seed=1))
    assert 'mappo-policy-v2' in checkpoint.read_text(encoding="utf-8")


def test_synthetic_fleet_profiles_are_reproducible_and_do_not_mutate_template() -> None:
    template = _episode_input()
    original_ids = [train["trainId"] for train in template["fleetSnapshot"]]
    reduced = apply_fleet_profile(template, "REDUCED_FLEET")
    maintained = apply_fleet_profile(template, "MAINTENANCE_STRESS")
    high_maintenance = apply_fleet_profile(template, "HIGH_MAINTENANCE_STRESS")
    assert [train["trainId"] for train in template["fleetSnapshot"]] == original_ids
    assert len(reduced["fleetSnapshot"]) == 2
    assert [train["trainId"] for train in reduced["fleetSnapshot"]] == ["TEST-01", "TEST-02"]
    affected = [train for train in maintained["fleetSnapshot"] if train["maintenanceStatus"] == "IN_PROGRESS"]
    assert len(affected) == 1
    assert affected[0]["operationalStatus"] == "MAINTENANCE"
    assert affected[0]["dataProvenance"] == "SYNTHETIC_DEMO"
    assert apply_fleet_profile(template, "MAINTENANCE_STRESS") == maintained
    assert sum(train["maintenanceStatus"] == "IN_PROGRESS" for train in high_maintenance["fleetSnapshot"]) == 2
    config = _mappo_config().__class__(**{
        **_mappo_config().__dict__, "episode_count": 4,
        "fleet_profiles": ("FULL_FLEET", "REDUCED_FLEET", "MAINTENANCE_STRESS", "HIGH_MAINTENANCE_STRESS"),
    })
    assert [config.episode_fleet_profile(index) for index in range(4)] == [
        "FULL_FLEET", "REDUCED_FLEET", "MAINTENANCE_STRESS",
        "HIGH_MAINTENANCE_STRESS",
    ]


def test_cp_sat_evaluation_pairs_with_allocator_on_same_authoritative_simulator_case() -> None:
    template = apply_fleet_profile(_episode_input(), "REDUCED_FLEET")
    template["scenario"] = "SURGE"
    template["randomSeed"] = 98111
    with _bridge() as environment:
        _deterministic, baseline_rows = evaluate_deterministic_episode(environment, template, REWARD_WEIGHTS)
        optimized = evaluate_cp_sat_episode(environment, template, REWARD_WEIGHTS)
    baseline = baseline_rows[0]
    paired = paired_algorithm_comparison(baseline_rows, [optimized])
    assert optimized["fleet_profile"] == "REDUCED_FLEET"
    assert optimized["scenario"] == baseline["scenario"] == "SURGE"
    assert optimized["metrics"]["eligibility_violations"] == 0
    assert optimized["metrics"]["solver_feasible_periods"] == 24
    assert paired["case_count"] == 1
    assert paired["case_level_differences"][0]["scenario"] == "SURGE"
    assert optimized["metrics"]["mean_shared_reward"] is None
