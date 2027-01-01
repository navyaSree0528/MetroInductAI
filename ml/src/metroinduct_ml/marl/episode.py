"""Policy contracts and bounded cooperative episode collection over the TS environment."""

from __future__ import annotations

from dataclasses import asdict, dataclass
import math
from typing import Any, Mapping, Protocol

from metroinduct_ml.marl.bridge import TypeScriptMarlEnvironmentClient

SERVICE_ACTIONS = frozenset({"KEEP_REQUIREMENT", "REQUEST_ONE_FEWER", "REQUEST_ONE_MORE"})


class ServicePolicy(Protocol):
    def select_action(self, observation: Mapping[str, Any]) -> str: ...


class FleetPolicy(Protocol):
    def select_action(self, observation: Mapping[str, Any]) -> str | None: ...


@dataclass(frozen=True)
class PolicyPair:
    service: ServicePolicy
    fleet: FleetPolicy


@dataclass(frozen=True)
class PeriodExperience:
    period_index: int
    service_observation: dict[str, Any]
    service_action: str
    service_policy_trace: dict[str, Any] | None
    fleet_decisions: tuple[dict[str, Any], ...]
    service_learning_reward: float
    completed_step: dict[str, Any]
    reward: dict[str, Any]


@dataclass(frozen=True)
class EpisodeResult:
    simulation_id: str
    environment_version: str
    seed: int
    periods: tuple[PeriodExperience, ...]
    metrics: dict[str, float | int | None]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class CooperativeEpisodeRunner:
    """Collects one complete 24-period trajectory; this foundation does not optimize policies."""

    def __init__(self, environment: TypeScriptMarlEnvironmentClient, policies: PolicyPair) -> None:
        self._environment = environment
        self._policies = policies

    def run(self, episode_input: dict[str, Any], reward_weights: dict[str, Any]) -> EpisodeResult:
        reset = self._environment.reset(episode_input, reward_weights)
        simulation_id = reset.get("simulationId")
        version = reset.get("environmentVersion")
        seed = episode_input.get("randomSeed")
        if not isinstance(simulation_id, str) or not isinstance(version, str) or not isinstance(seed, int):
            raise ValueError("Reset response or episode seed is missing required identity fields.")

        periods: list[PeriodExperience] = []
        response = reset
        expected_period = 0
        while not response.get("terminated"):
            service_observation = response.get("serviceObservation")
            if not isinstance(service_observation, dict):
                raise ValueError("A non-terminated period must provide a Service observation.")
            if service_observation.get("simulationId") != simulation_id or service_observation.get("periodIndex") != expected_period:
                raise ValueError("Service observation does not match this run and period.")
            service_action = self._policies.service.select_action(service_observation)
            if service_action not in SERVICE_ACTIONS:
                raise ValueError("Service policy returned an unsupported action.")
            response = self._environment.step({"type": "SERVICE", "action": service_action})
            service_trace = _policy_trace(self._policies.service)
            fleet_decisions: list[dict[str, Any]] = []
            maximum_actions = len(episode_input["fleetSnapshot"]) * 2 + 2
            while response.get("completedStep") is None:
                observation = response.get("fleetObservation")
                if not isinstance(observation, dict):
                    raise ValueError("The simulator omitted a Fleet observation before completing a period.")
                if observation.get("simulationId") != simulation_id or observation.get("periodIndex") != expected_period:
                    raise ValueError("Fleet observation does not match this run and period.")
                legal_ids = observation.get("legalTrainIds")
                phase = observation.get("phase")
                if not isinstance(legal_ids, list) or phase not in {"DEPLOYMENT", "STANDBY"}:
                    raise ValueError("Fleet action mask or phase is malformed.")
                selected_id = self._policies.fleet.select_action(observation)
                if selected_id is not None and selected_id not in legal_ids:
                    raise ValueError("Fleet policy selected a train outside the simulator action mask.")
                fleet_action = {"type": "FLEET_SELECT", "phase": phase, "trainId": selected_id}
                fleet_decisions.append({"observation": observation, "action": fleet_action,
                                        "policy_trace": _policy_trace(self._policies.fleet)})
                if len(fleet_decisions) > maximum_actions:
                    raise ValueError("Fleet policy exceeded the simulator's finite action bound.")
                response = self._environment.step(fleet_action)

            completed = response.get("completedStep")
            reward = response.get("reward")
            if not isinstance(completed, dict) or not isinstance(reward, dict):
                raise ValueError("Completed simulator period is missing its result or reward components.")
            if completed.get("periodIndex") != expected_period:
                raise ValueError("Completed period index does not match the active episode.")
            credit = reward_weights.get("creditAssignment")
            if not isinstance(credit, dict) or credit.get("version") != "marl-credit-v1":
                raise ValueError("Episode reward weights are missing the marl-credit-v1 contract.")
            shared_reward, service_reward, fleet_reward = (reward.get("sharedReward"), reward.get("serviceReward"),
                                                           reward.get("fleetReward"))
            if not all(isinstance(value, (int, float)) and math.isfinite(value)
                       for value in (shared_reward, service_reward, fleet_reward)):
                raise ValueError("Episode result requires finite shared, Service and Fleet rewards.")
            service_shared_weight = float(credit["serviceSharedRewardWeight"])
            fleet_shared_weight = float(credit["fleetSharedRewardWeight"])
            marginal_weight = float(credit["marginalContributionWeight"])
            if (any(not math.isfinite(value) or not 0 <= value <= 1
                    for value in (service_shared_weight, fleet_shared_weight, marginal_weight))
                    or marginal_weight > 0.25):
                raise ValueError("Credit-assignment weights must be finite values in [0,1], with marginal weight at most 0.25.")
            service_learning_reward = service_shared_weight * float(shared_reward) + (1 - service_shared_weight) * float(service_reward)
            attribution_rows = reward.get("fleetSelectionAttributions", [])
            if not isinstance(attribution_rows, list):
                raise ValueError("Fleet selection contribution records must be an array.")
            attributions = {row.get("trainId"): row for row in attribution_rows if isinstance(row, dict)}
            selected_differences = [fleet_shared_weight * float(row["sharedRewardDifference"])
                                    + (1 - fleet_shared_weight) * float(row["fleetRewardDifference"])
                                    for row in attributions.values()
                                    if isinstance(row.get("sharedRewardDifference"), (int, float))
                                    and math.isfinite(row["sharedRewardDifference"])
                                    and isinstance(row.get("fleetRewardDifference"), (int, float))
                                    and math.isfinite(row["fleetRewardDifference"])]
            mean_selected_difference = sum(selected_differences) / len(selected_differences) if selected_differences else 0.0
            action_count = len(fleet_decisions)
            fleet_period_reward = fleet_shared_weight * float(shared_reward) + (1 - fleet_shared_weight) * float(fleet_reward)
            for decision in fleet_decisions:
                action = decision.get("action")
                train_id = action.get("trainId") if isinstance(action, dict) else None
                attribution = attributions.get(train_id) if isinstance(train_id, str) else None
                difference = attribution.get("sharedRewardDifference") if isinstance(attribution, dict) else None
                fleet_difference = (attribution.get("fleetRewardDifference") if isinstance(attribution, dict) else None)
                role_difference = (fleet_shared_weight * float(difference) + (1 - fleet_shared_weight) * float(fleet_difference)
                                   if isinstance(difference, (int, float)) and math.isfinite(difference)
                                   and isinstance(fleet_difference, (int, float)) and math.isfinite(fleet_difference) else None)
                centered_difference = (float(role_difference) - mean_selected_difference
                                       if isinstance(role_difference, (int, float)) else 0.0)
                decision["marginal_shared_reward_difference"] = difference
                decision["marginal_fleet_reward_difference"] = fleet_difference
                decision["marginal_role_reward_difference"] = role_difference
                decision["marginal_centered_difference"] = centered_difference
                decision["learning_reward"] = (fleet_period_reward / action_count
                                                + marginal_weight * centered_difference if action_count else 0.0)
                decision["selection_contribution"] = attribution
            periods.append(PeriodExperience(expected_period, service_observation, service_action,
                                            service_trace, tuple(fleet_decisions), service_learning_reward,
                                            completed, reward))
            expected_period += 1
            if expected_period > 24:
                raise ValueError("Simulator exceeded its documented 24-period episode horizon.")

        if len(periods) != 24:
            raise ValueError(f"Expected a complete 24-period episode; received {len(periods)} periods.")
        return EpisodeResult(simulation_id, version, seed, tuple(periods), self._summarize(periods))

    @staticmethod
    def _summarize(periods: list[PeriodExperience]) -> dict[str, float | int | None]:
        rewards = [period.reward.get("sharedReward") for period in periods]
        numeric_rewards = [value for value in rewards if isinstance(value, (int, float))]
        service_rewards = [period.reward.get("serviceReward") for period in periods]
        numeric_service_rewards = [value for value in service_rewards if isinstance(value, (int, float))]
        fleet_rewards = [period.reward.get("fleetReward") for period in periods]
        numeric_fleet_rewards = [value for value in fleet_rewards if isinstance(value, (int, float))]
        coverage = [period.completed_step.get("demandCoverageRatio") for period in periods]
        numeric_coverage = [value for value in coverage if isinstance(value, (int, float))]
        metrics: dict[str, float | int | None] = {
            "period_count": len(periods),
            "shared_reward_sum": float(sum(numeric_rewards)) if numeric_rewards else None,
            "shared_reward_mean": float(sum(numeric_rewards) / len(numeric_rewards)) if numeric_rewards else None,
            "unavailable_reward_periods": len(rewards) - len(numeric_rewards),
            "service_reward_mean": float(sum(numeric_service_rewards) / len(numeric_service_rewards)) if numeric_service_rewards else None,
            "fleet_reward_mean": float(sum(numeric_fleet_rewards) / len(numeric_fleet_rewards)) if numeric_fleet_rewards else None,
            "unavailable_agent_reward_periods": sum(1 for service, fleet in zip(service_rewards, fleet_rewards, strict=True)
                                                    if not isinstance(service, (int, float)) or not isinstance(fleet, (int, float))),
            "deployment_shortage_total": sum(int(p.completed_step["deploymentShortage"]) for p in periods),
            "standby_shortage_total": sum(int(p.completed_step["standbyShortage"]) for p in periods),
            "demand_coverage_mean": float(sum(numeric_coverage) / len(numeric_coverage)) if numeric_coverage else None,
            "baseline_deployment_shortage_total": sum(int(p.completed_step["baselineDeploymentShortage"]) for p in periods),
            "service_learning_reward_mean": (sum(p.service_learning_reward for p in periods) / len(periods)) if periods else None,
        }
        decision_rows = [decision for period in periods for decision in period.fleet_decisions]
        for key in ("learning_reward", "marginal_shared_reward_difference", "marginal_fleet_reward_difference",
                    "marginal_role_reward_difference", "marginal_centered_difference"):
            values = [float(row[key]) for row in decision_rows if isinstance(row.get(key), (int, float))
                      and math.isfinite(row[key])]
            metrics[f"fleet_{key}_mean"] = sum(values) / len(values) if values else None
        for phase in ("DEPLOYMENT", "STANDBY"):
            values = [float(row["marginal_shared_reward_difference"]) for row in decision_rows
                      if isinstance(row.get("action"), Mapping) and row["action"].get("phase") == phase
                      and isinstance(row.get("marginal_shared_reward_difference"), (int, float))
                      and math.isfinite(row["marginal_shared_reward_difference"])]
            metrics[f"{phase.lower()}_selection_shared_contribution_mean"] = sum(values) / len(values) if values else None
        for group_name in ("service", "fleet", "shared"):
            for source_name in ("components", "weightedContributions"):
                values_by_component: dict[str, list[float]] = {}
                for period in periods:
                    source = period.reward.get(source_name)
                    group = source.get(group_name) if isinstance(source, Mapping) else None
                    if not isinstance(group, Mapping):
                        continue
                    for component, value in group.items():
                        if isinstance(value, (int, float)) and math.isfinite(value):
                            values_by_component.setdefault(str(component), []).append(float(value))
                        else:
                            values_by_component.setdefault(str(component), [])
                for component, values in values_by_component.items():
                    key = f"{source_name}_{group_name}_{component}_mean"
                    metrics[key] = sum(values) / len(values) if values else None
        return metrics


def _policy_trace(policy: object) -> dict[str, Any] | None:
    trace = getattr(policy, "last_decision", None)
    return dict(trace) if isinstance(trace, Mapping) else None
