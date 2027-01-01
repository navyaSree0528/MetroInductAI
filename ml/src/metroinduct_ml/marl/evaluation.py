"""Held-out comparison over the authoritative Task 14 TypeScript simulator."""

from __future__ import annotations

import math
from statistics import pstdev
from typing import Any, Mapping

from metroinduct_ml.marl.bridge import TypeScriptMarlEnvironmentClient
from metroinduct_ml.marl.episode import CooperativeEpisodeRunner, EpisodeResult, PolicyPair
from metroinduct_ml.optimization.cp_sat import (
    CpSatAllocationRequest,
    CpSatDemand,
    CpSatOptimizationConfig,
    CpSatTrain,
    solve_allocation,
)


def _episode_metrics(periods: list[tuple[dict[str, Any], dict[str, Any]]]) -> dict[str, Any]:
    steps = [step for step, _ in periods]
    rewards = [reward for _, reward in periods]
    deployment_shortage = sum(int(step["deploymentShortage"]) for step in steps)
    standby_shortage = sum(int(step["standbyShortage"]) for step in steps)
    demand_coverage = [step["demandCoverageRatio"] for step in steps
                       if step.get("demandMeasure") == "PASSENGERS_PER_TRAIN_LOAD_WINDOW"
                       and step.get("demandQualityStatus") in {"VALID", "NOT_APPLICABLE"}
                       and isinstance(step.get("demandCoverageRatio"), (int, float))]
    demand_shortfalls = [float(step["demandShortfall"]) for step in steps
                         if step.get("demandMeasure") == "PASSENGERS_PER_TRAIN_LOAD_WINDOW"
                         and step.get("demandQualityStatus") in {"VALID", "NOT_APPLICABLE"}
                         and isinstance(step.get("demandShortfall"), (int, float))]
    deployment_utilization = []
    standby_utilization = []
    total_fleet_utilization = []
    eligible_deployment_counts = []
    eligible_standby_counts = []
    violations = 0
    for step in steps:
        eligible_deployment = set(step.get("eligibleDeploymentCandidateIds", []))
        eligible_standby = set(step.get("eligibleStandbyCandidateIds", []))
        eligible = eligible_deployment | eligible_standby
        deployed = set(step.get("deployedTrainIds", []))
        standby = set(step.get("standbyTrainIds", []))
        selected = deployed | standby
        violations += len(selected - eligible) + len(deployed & standby)
        eligible_deployment_counts.append(len(eligible_deployment))
        eligible_standby_counts.append(len(eligible_standby))
        if eligible_deployment:
            deployment_utilization.append(len(deployed & eligible_deployment) / len(eligible_deployment))
        if eligible_standby:
            standby_utilization.append(len(standby & eligible_standby) / len(eligible_standby))
        if eligible:
            total_fleet_utilization.append(len(selected & eligible) / len(eligible))
    feasibility = [not step["deploymentShortage"] and not step["standbyShortage"] for step in steps]
    stability = []
    for previous, current in zip(steps, steps[1:]):
        left, right = set(previous["deployedTrainIds"]), set(current["deployedTrainIds"])
        union = left | right
        stability.append(len(left & right) / len(union) if union else 1.0)
    def mean(values: list[float]) -> float | None:
        return sum(values) / len(values) if values else None
    metrics: dict[str, Any] = {
        "period_count": len(steps),
        "demand_coverage_mean_compatible_periods": mean([float(value) for value in demand_coverage]),
        "demand_coverage_periods": len(demand_coverage),
        "mean_demand_shortfall_passengers_per_load_window": mean(demand_shortfalls),
        "demand_shortfall_periods": len(demand_shortfalls),
        "deployment_shortage_total": deployment_shortage,
        "standby_shortage_total": standby_shortage,
        "mean_deployment_utilization": mean(deployment_utilization),
        "deployment_utilization_periods": len(deployment_utilization),
        "eligible_deployment_fleet_mean": mean([float(value) for value in eligible_deployment_counts]),
        "eligible_deployment_fleet_periods": len(eligible_deployment_counts),
        "mean_standby_utilization": mean(standby_utilization),
        "standby_utilization_periods": len(standby_utilization),
        "eligible_standby_fleet_mean": mean([float(value) for value in eligible_standby_counts]),
        "eligible_standby_fleet_periods": len(eligible_standby_counts),
        "mean_total_selected_fleet_utilization": mean(total_fleet_utilization),
        "total_fleet_utilization_periods": len(total_fleet_utilization),
        "feasible_periods": sum(feasibility),
        "feasible_period_rate": sum(feasibility) / len(feasibility) if feasibility else None,
        "eligibility_violations": violations,
        "deployment_set_jaccard_stability_mean": mean(stability),
        "stability_transitions": len(stability),
        "total_shared_reward": (sum(float(reward["sharedReward"]) for reward in rewards
                                     if isinstance(reward.get("sharedReward"), (int, float)))
                                if any(isinstance(reward.get("sharedReward"), (int, float)) for reward in rewards) else None),
        "mean_shared_reward": mean([float(reward["sharedReward"]) for reward in rewards
                                     if isinstance(reward.get("sharedReward"), (int, float))]),
        "mean_service_reward": mean([float(reward["serviceReward"]) for reward in rewards
                                      if isinstance(reward.get("serviceReward"), (int, float))]),
        "mean_fleet_reward": mean([float(reward["fleetReward"]) for reward in rewards
                                    if isinstance(reward.get("fleetReward"), (int, float))]),
    }
    for group_name in ("service", "fleet", "shared"):
        for source_name in ("components", "weightedContributions"):
            values_by_component: dict[str, list[float]] = {}
            for reward in rewards:
                source = reward.get(source_name)
                group = source.get(group_name) if isinstance(source, Mapping) else None
                if not isinstance(group, Mapping):
                    continue
                for component, value in group.items():
                    if isinstance(value, (int, float)) and math.isfinite(value):
                        values_by_component.setdefault(str(component), []).append(float(value))
                    else:
                        values_by_component.setdefault(str(component), [])
            for component, values in values_by_component.items():
                metrics[f"{source_name}_{group_name}_{component}_mean"] = mean(values)
    return metrics


def evaluate_deterministic_episode(environment: TypeScriptMarlEnvironmentClient,
                                   episode_input: dict[str, Any], reward_weights: dict[str, Any]
                                   ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    reset = environment.reset(episode_input, reward_weights)
    steps: list[tuple[dict[str, Any], dict[str, Any]]] = []
    baseline_steps: list[dict[str, Any]] = []
    deterministic_details: list[dict[str, Any]] = []
    baseline_details: list[dict[str, Any]] = []
    response = reset
    while not response.get("terminated"):
        response = environment.deterministic_step()
        step, reward = response["completedStep"], response["reward"]
        baseline_step, baseline_reward = response["baselineStep"], response["baselineReward"]
        steps.append((step, reward))
        baseline_steps.append({"step": baseline_step, "reward": baseline_reward})
        deterministic_details.append(_period_details(step, reward))
        baseline_details.append(_period_details(baseline_step, baseline_reward))
    if len(steps) != 24:
        raise ValueError(f"Expected 24 completed periods from the TypeScript simulator, received {len(steps)}.")
    deterministic = {"simulation_id": reset["simulationId"], "environment_version": reset["environmentVersion"],
                     "seed": episode_input["randomSeed"], "scenario": episode_input["scenario"],
                     "fleet_profile": episode_input.get("fleetProfile", "FULL_FLEET"),
                     "metrics": _episode_metrics(steps), "periods": deterministic_details}
    baseline = {"simulation_id": reset["simulationId"], "environment_version": reset["environmentVersion"],
                "seed": episode_input["randomSeed"], "scenario": episode_input["scenario"],
                "fleet_profile": episode_input.get("fleetProfile", "FULL_FLEET"),
                "metrics": _episode_metrics([(row["step"], row["reward"]) for row in baseline_steps]),
                "periods": baseline_details}
    return deterministic, [baseline]


def evaluate_learned_episode(environment: TypeScriptMarlEnvironmentClient, episode_input: dict[str, Any],
                             reward_weights: dict[str, Any], policies: PolicyPair) -> dict[str, Any]:
    result: EpisodeResult = CooperativeEpisodeRunner(environment, policies).run(episode_input, reward_weights)
    periods = [(period.completed_step, period.reward) for period in result.periods]
    metrics = _episode_metrics(periods)
    for name, value in result.metrics.items():
        if name.startswith(("service_learning_reward", "fleet_learning_reward", "fleet_marginal_",
                            "fleet_marginal_centered", "deployment_selection_shared_", "standby_selection_shared_")):
            metrics[name] = value
    return {"simulation_id": result.simulation_id, "environment_version": result.environment_version,
            "seed": result.seed, "scenario": episode_input["scenario"],
            "fleet_profile": episode_input.get("fleetProfile", "FULL_FLEET"), "metrics": metrics,
            "periods": [_period_details(step, reward, result.periods[index])
                        for index, (step, reward) in enumerate(periods)]}


def evaluate_cp_sat_episode(environment: TypeScriptMarlEnvironmentClient, episode_input: dict[str, Any],
                            reward_weights: dict[str, Any], *, max_time_seconds: float = 5.0,
                            random_seed: int = 42) -> dict[str, Any]:
    """Evaluate CP-SAT on the same authoritative TS eligibility and demand cases.

    Each period is obtained by the simulator's deterministic baseline transition,
    then CP-SAT receives that exact period's demand/capacity and evaluator-derived
    candidate masks. It does not use a Python copy of the simulator or eligibility.
    """
    reset = environment.reset(episode_input, reward_weights)
    fleet = episode_input.get("fleetSnapshot")
    depot = episode_input.get("depot")
    if not isinstance(fleet, list):
        raise ValueError("CP-SAT evaluation requires the exact offline fleet fixture.")
    rows: list[dict[str, Any]] = []
    response = reset
    while not response.get("terminated"):
        response = environment.deterministic_step()
        step = response.get("baselineStep")
        if not isinstance(step, Mapping):
            raise ValueError("TypeScript simulator did not return a deterministic period snapshot for CP-SAT.")
        demand_count = step.get("forecastedDemand")
        if (not isinstance(demand_count, int) or isinstance(demand_count, bool)
                or step.get("demandMeasure") != "PASSENGERS_PER_TRAIN_LOAD_WINDOW"
                or step.get("demandQualityStatus") not in {"VALID", "NOT_APPLICABLE"}):
            raise ValueError("CP-SAT evaluation received incompatible or unusable demand from the simulator.")
        period = step.get("operatingPeriod")
        if not isinstance(period, Mapping):
            raise ValueError("CP-SAT evaluation period is missing.")
        eligible_deployment = set(step.get("eligibleDeploymentCandidateIds", []))
        eligible_standby = set(step.get("eligibleStandbyCandidateIds", []))
        capacity = step.get("effectivePassengerCapacityPerTrain")
        required = step.get("baselineRequiredDeploymentTrainCount")
        standby_required = step.get("requestedStandbyCount")
        source = step.get("demandSource")
        if (not isinstance(capacity, int) or not isinstance(required, int)
                or not isinstance(standby_required, int) or not isinstance(source, str)):
            raise ValueError("CP-SAT evaluation period has incomplete requirement or provenance evidence.")
        request = CpSatAllocationRequest(
            planning_run_id=f"marl-eval-{reset['simulationId']}",
            snapshot_id=f"{reset['simulationId']}:period:{step['periodIndex']}",
            fleet_snapshot_reference=f"{reset['simulationId']}:fleet",
            depot_id=str(depot.get("id", "offline-demo-depot")) if isinstance(depot, Mapping) else "offline-demo-depot",
            period_start=str(period.get("start", "")), period_end=str(period.get("end", "")),
            demand=CpSatDemand(
                source_kind="SYNTHETIC_SCENARIO", source_label=source, source_reference=source,
                target_measurement="PASSENGERS_PER_TRAIN_LOAD_WINDOW", units="passengers per train-load window",
                provenance="SYNTHETIC", source_verification_status="SYNTHETIC",
                quality_status=str(step["demandQualityStatus"]), compatible_with_train_planning=True,
                passenger_count=demand_count,
            ),
            effective_capacity_per_train=capacity, required_deployment_count=required,
            required_standby_count=standby_required,
            trains=tuple(CpSatTrain(
                train_id=str(train["trainId"]), mileage_km=float(train["mileage"]),
                deployment_eligible=str(train["trainId"]) in eligible_deployment,
                standby_eligible=str(train["trainId"]) in eligible_standby,
            ) for train in fleet),
        )
        solved = solve_allocation(request, CpSatOptimizationConfig(max_time_seconds=max_time_seconds,
                                                                   random_seed=random_seed))
        coverage = solved.demand_covered_passengers / demand_count if demand_count else 1.0
        rows.append({
            "period_index": step["periodIndex"], "operating_period": dict(period),
            "demand_measure": step["demandMeasure"], "demand_quality_status": step["demandQualityStatus"],
            "demand_coverage_ratio": coverage, "demand_shortfall": solved.unmet_demand_passengers,
            "requested_deployment": required, "deployed_train_ids": list(solved.deployment_ids),
            "deployment_shortage": solved.deployment_shortage, "requested_standby": standby_required,
            "standby_train_ids": list(solved.standby_ids), "standby_shortage": solved.standby_shortage,
            "eligible_deployment_ids": sorted(eligible_deployment), "eligible_standby_ids": sorted(eligible_standby),
            "unassigned_train_ids": list(solved.unassigned_ids), "solver_status": solved.status,
            "solver_objective_rank_cost": solved.objective_rank_cost,
            "solver_execution_time_seconds": solved.execution_time_seconds,
            "eligibility_violations": len(set(solved.deployment_ids) - eligible_deployment)
                                       + len(set(solved.standby_ids) - eligible_standby)
                                       + len(set(solved.deployment_ids) & set(solved.standby_ids)),
            "reward": {},
        })
    if len(rows) != 24:
        raise ValueError(f"Expected 24 CP-SAT period results, received {len(rows)}.")
    paired_rows = [(dict(row, demandMeasure="PASSENGERS_PER_TRAIN_LOAD_WINDOW",
                         demandQualityStatus=row["demand_quality_status"],
                         demandCoverageRatio=row["demand_coverage_ratio"], demandShortfall=row["demand_shortfall"],
                         requestedDeploymentTrainCount=row["requested_deployment"],
                         actualDeploymentTrainCount=len(row["deployed_train_ids"]),
                         deploymentShortage=row["deployment_shortage"],
                         requestedStandbyCount=row["requested_standby"],
                         actualStandbyCount=len(row["standby_train_ids"]), standbyShortage=row["standby_shortage"],
                         eligibleDeploymentCandidateIds=row["eligible_deployment_ids"],
                         eligibleStandbyCandidateIds=row["eligible_standby_ids"],
                         deployedTrainIds=row["deployed_train_ids"], standbyTrainIds=row["standby_train_ids"]), row["reward"])
                   for row in rows]
    metrics = _episode_metrics(paired_rows)
    metrics["solver_optimal_periods"] = sum(row["solver_status"] == "OPTIMAL" for row in rows)
    metrics["solver_feasible_periods"] = sum(row["solver_status"] in {"OPTIMAL", "FEASIBLE"} for row in rows)
    metrics["solver_nonfeasible_periods"] = len(rows) - metrics["solver_feasible_periods"]
    metrics["mean_solver_execution_time_seconds"] = sum(row["solver_execution_time_seconds"] for row in rows) / len(rows)
    metrics["mean_objective_rank_cost"] = (sum(row["solver_objective_rank_cost"] for row in rows
                                                  if isinstance(row["solver_objective_rank_cost"], int))
                                           / sum(isinstance(row["solver_objective_rank_cost"], int) for row in rows)
                                           if any(isinstance(row["solver_objective_rank_cost"], int) for row in rows) else None)
    metrics["total_shared_reward"] = None
    metrics["mean_shared_reward"] = None
    metrics["mean_service_reward"] = None
    metrics["mean_fleet_reward"] = None
    return {"simulation_id": reset["simulationId"], "environment_version": reset["environmentVersion"],
            "seed": episode_input["randomSeed"], "scenario": episode_input["scenario"],
            "fleet_profile": episode_input.get("fleetProfile", "FULL_FLEET"), "metrics": metrics, "periods": rows}


def _period_details(step: Mapping[str, Any], reward: Mapping[str, Any], experience: Any | None = None) -> dict[str, Any]:
    return {"period_index": step["periodIndex"], "operating_period": step["operatingPeriod"],
            "demand_measure": step["demandMeasure"], "demand_quality_status": step["demandQualityStatus"],
            "demand_coverage_ratio": step["demandCoverageRatio"],
            "requested_deployment": step["requestedDeploymentTrainCount"],
            "deployed_train_ids": list(step["deployedTrainIds"]),
            "deployment_shortage": step["deploymentShortage"],
            "requested_standby": step["requestedStandbyCount"],
            "standby_train_ids": list(step["standbyTrainIds"]),
            "standby_shortage": step["standbyShortage"],
            "eligible_deployment_ids": list(step["eligibleDeploymentCandidateIds"]),
            "eligible_standby_ids": list(step["eligibleStandbyCandidateIds"]),
            "eligibility_violations": sum(train_id not in (set(step["eligibleDeploymentCandidateIds"])
                                                           | set(step["eligibleStandbyCandidateIds"]))
                                          for train_id in (list(step["deployedTrainIds"])
                                                           + list(step["standbyTrainIds"]))),
            "reward": dict(reward),
            "service_learning_reward": getattr(experience, "service_learning_reward", None),
            "fleet_decision_credit": [
                {"phase": decision.get("action", {}).get("phase"),
                 "train_id": decision.get("action", {}).get("trainId"),
                 "learning_reward": decision.get("learning_reward"),
                 "marginal_shared_reward_difference": decision.get("marginal_shared_reward_difference"),
                 "marginal_fleet_reward_difference": decision.get("marginal_fleet_reward_difference"),
                 "marginal_role_reward_difference": decision.get("marginal_role_reward_difference"),
                 "marginal_centered_difference": decision.get("marginal_centered_difference")}
                for decision in getattr(experience, "fleet_decisions", ())
            ]}


def aggregate_episode_metrics(episodes: list[Mapping[str, Any]]) -> dict[str, Any]:
    if not episodes:
        raise ValueError("At least one held-out evaluation episode is required.")
    metric_names = sorted({key for episode in episodes for key in episode["metrics"]})
    aggregate: dict[str, Any] = {"episode_count": len(episodes)}
    for name in metric_names:
        values = [episode["metrics"].get(name) for episode in episodes]
        numeric = [float(value) for value in values if isinstance(value, (int, float)) and not isinstance(value, bool)]
        if numeric:
            aggregate[name] = sum(numeric) / len(numeric)
            aggregate[f"{name}_min"] = min(numeric)
            aggregate[f"{name}_max"] = max(numeric)
        else:
            aggregate[name] = None
    return aggregate


def paired_policy_seed_comparison(baseline_episodes: list[Mapping[str, Any]],
                                  learned_episodes: list[Mapping[str, Any]]) -> dict[str, Any]:
    """Pair every learned checkpoint result with the same scenario/seed baseline case."""
    if not baseline_episodes or not learned_episodes:
        raise ValueError("Paired comparison requires baseline and MAPPO episodes.")
    baseline_by_case: dict[tuple[str, str, int], Mapping[str, Any]] = {}
    for episode in baseline_episodes:
        key = (str(episode["scenario"]), str(episode.get("fleet_profile", "FULL_FLEET")), int(episode["seed"]))
        if key in baseline_by_case:
            raise ValueError(f"Duplicate deterministic baseline evaluation case: {key}.")
        baseline_by_case[key] = episode

    seed_groups: dict[int, list[Mapping[str, Any]]] = {}
    case_differences: list[dict[str, Any]] = []
    metric_names = (
        "demand_coverage_mean_compatible_periods",
        "mean_demand_shortfall_passengers_per_load_window",
        "deployment_shortage_total",
        "standby_shortage_total",
        "mean_deployment_utilization",
        "mean_standby_utilization",
        "mean_total_selected_fleet_utilization",
        "feasible_period_rate",
        "eligibility_violations",
        "mean_shared_reward",
        "mean_service_reward",
        "mean_fleet_reward",
    )
    learned_keys: set[tuple[int, str, str, int]] = set()
    for episode in learned_episodes:
        if not isinstance(episode.get("training_base_seed"), int):
            raise ValueError("Each MAPPO episode must retain its training policy-seed identity.")
        policy_seed = int(episode["training_base_seed"])
        case = (str(episode["scenario"]), str(episode.get("fleet_profile", "FULL_FLEET")), int(episode["seed"]))
        full_key = (policy_seed, case[0], case[1], case[2])
        if full_key in learned_keys:
            raise ValueError(f"Duplicate MAPPO evaluation case for policy seed {policy_seed}: {case}.")
        learned_keys.add(full_key)
        baseline = baseline_by_case.get(case)
        if baseline is None:
            raise ValueError(f"MAPPO evaluation case {case} has no matching deterministic baseline.")
        seed_groups.setdefault(policy_seed, []).append(episode)
        learned_metrics = episode["metrics"]
        baseline_metrics = baseline["metrics"]
        differences: dict[str, float | None] = {}
        for metric in metric_names:
            learned_value = learned_metrics.get(metric)
            baseline_value = baseline_metrics.get(metric)
            differences[metric] = (float(learned_value) - float(baseline_value)
                                   if isinstance(learned_value, (int, float))
                                   and isinstance(baseline_value, (int, float)) else None)
        case_differences.append({
            "training_base_seed": policy_seed,
            "training_run_id": episode.get("training_run_id"),
            "checkpoint_sha256": episode.get("checkpoint_sha256"),
            "scenario": case[0], "fleet_profile": case[1], "simulator_seed": case[2],
            "baseline_episode_metrics": dict(baseline_metrics),
            "mappo_episode_metrics": dict(learned_metrics),
            "deltas_vs_deterministic_baseline": differences,
        })

    policy_seed_results: list[dict[str, Any]] = []
    for seed, episodes in sorted(seed_groups.items()):
        aggregate = aggregate_episode_metrics(episodes)
        seed_rows = [row for row in case_differences if row["training_base_seed"] == seed]
        mean_deltas: dict[str, float | None] = {}
        for metric in metric_names:
            values = [row["deltas_vs_deterministic_baseline"][metric] for row in seed_rows
                      if isinstance(row["deltas_vs_deterministic_baseline"][metric], (int, float))]
            mean_deltas[metric] = sum(values) / len(values) if values else None
        first = episodes[0]
        policy_seed_results.append({
            "training_base_seed": seed,
            "training_run_id": first.get("training_run_id"),
            "checkpoint_sha256": first.get("checkpoint_sha256"),
            "case_count": len(episodes),
            "metrics": aggregate,
            "mean_paired_deltas_vs_deterministic_baseline": mean_deltas,
        })

    variation: dict[str, dict[str, float | int | None]] = {}
    metric_variation: dict[str, dict[str, float | int | None]] = {}
    for metric in metric_names:
        values = [result["mean_paired_deltas_vs_deterministic_baseline"][metric]
                  for result in policy_seed_results
                  if isinstance(result["mean_paired_deltas_vs_deterministic_baseline"][metric], (int, float))]
        variation[metric] = {
            "policy_seed_count": len(values),
            "mean_paired_delta": sum(values) / len(values) if values else None,
            "population_standard_deviation": pstdev(values) if values else None,
            "minimum_paired_delta": min(values) if values else None,
            "maximum_paired_delta": max(values) if values else None,
        }
        raw_values = [result["metrics"].get(metric) for result in policy_seed_results
                      if isinstance(result["metrics"].get(metric), (int, float))]
        metric_variation[metric] = {
            "policy_seed_count": len(raw_values),
            "mean_metric": sum(raw_values) / len(raw_values) if raw_values else None,
            "population_standard_deviation": pstdev(raw_values) if raw_values else None,
            "minimum_metric": min(raw_values) if raw_values else None,
            "maximum_metric": max(raw_values) if raw_values else None,
        }
    return {
        "baseline_case_count": len(baseline_by_case),
        "policy_seed_count": len(policy_seed_results),
        "policy_seed_results": policy_seed_results,
        "policy_seed_metric_variation": metric_variation,
        "policy_seed_variation": variation,
        "case_level_performance_differences": case_differences,
        "interpretation": "Differences are paired by scenario and simulator seed. The TypeScript simulator is deterministic and uses no random draws; simulator seeds identify repeatability cases, not independent environment randomness. Variation across training_base_seed values is policy-seed variation.",
    }


def paired_algorithm_comparison(reference_episodes: list[Mapping[str, Any]],
                                candidate_episodes: list[Mapping[str, Any]]) -> dict[str, Any]:
    """Compare non-policy algorithms on exactly matching scenario/profile/seed cases."""
    def case_key(row: Mapping[str, Any]) -> tuple[str, str, int]:
        return (str(row["scenario"]), str(row.get("fleet_profile", "FULL_FLEET")), int(row["seed"]))

    reference = {case_key(row): row for row in reference_episodes}
    candidate = {case_key(row): row for row in candidate_episodes}
    if not reference or len(reference) != len(reference_episodes) or len(candidate) != len(candidate_episodes):
        raise ValueError("Paired algorithm comparison requires non-empty unique evaluation cases.")
    if reference.keys() != candidate.keys():
        raise ValueError("Algorithms must be evaluated on the exact same scenario/profile/seed cases.")
    metric_names = ("demand_coverage_mean_compatible_periods", "mean_demand_shortfall_passengers_per_load_window",
                    "deployment_shortage_total", "standby_shortage_total", "mean_deployment_utilization",
                    "mean_standby_utilization", "mean_total_selected_fleet_utilization", "feasible_period_rate",
                    "eligibility_violations", "mean_solver_execution_time_seconds", "mean_objective_rank_cost")
    rows: list[dict[str, Any]] = []
    for key in sorted(reference):
        ref_metrics = reference[key]["metrics"]
        candidate_metrics = candidate[key]["metrics"]
        deltas = {name: (float(candidate_metrics[name]) - float(ref_metrics[name])
                         if isinstance(candidate_metrics.get(name), (int, float))
                         and isinstance(ref_metrics.get(name), (int, float)) else None)
                  for name in metric_names}
        rows.append({"scenario": key[0], "fleet_profile": key[1], "seed": key[2],
                     "reference_metrics": dict(ref_metrics), "candidate_metrics": dict(candidate_metrics),
                     "candidate_minus_reference": deltas})
    summary: dict[str, dict[str, float | int | None]] = {}
    for name in metric_names:
        values = [row["candidate_minus_reference"][name] for row in rows
                  if isinstance(row["candidate_minus_reference"][name], (int, float))]
        summary[name] = {"case_count": len(values), "mean_delta": sum(values) / len(values) if values else None,
                         "population_standard_deviation": pstdev(values) if values else None,
                         "minimum_delta": min(values) if values else None,
                         "maximum_delta": max(values) if values else None}
    return {"case_count": len(rows), "case_level_differences": rows, "metric_delta_summary": summary,
            "interpretation": "Paired by identical synthetic demand scenario, explicit fleet profile, and deterministic simulator seed. Seed variation is not environment randomness."}
