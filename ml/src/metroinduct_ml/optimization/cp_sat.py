"""Constraint-based simulated trainset assignment using Google OR-Tools CP-SAT.

Eligibility is supplied by the existing TypeScript train eligibility evaluator.
This module does not infer or reimplement operational eligibility rules.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import math
import time
from typing import Literal, Sequence


class OptimizationInputError(ValueError):
    """The request is malformed or uses demand incompatible with train planning."""


class OptimizationDependencyError(RuntimeError):
    """The optional OR-Tools dependency is not installed in this environment."""


@dataclass(frozen=True)
class CpSatTrain:
    train_id: str
    mileage_km: float
    deployment_eligible: bool
    standby_eligible: bool


@dataclass(frozen=True)
class CpSatDemand:
    source_kind: Literal["SYNTHETIC_SCENARIO", "OTHER"]
    source_label: str
    source_reference: str
    target_measurement: str
    units: str
    provenance: Literal["SYNTHETIC", "HISTORICAL", "MODEL_GENERATED", "UNKNOWN"]
    source_verification_status: Literal["VERIFIED", "UNVERIFIED", "SYNTHETIC", "UNKNOWN"]
    quality_status: Literal["NOT_APPLICABLE", "VALID", "NEEDS_REVIEW", "INVALID", "UNKNOWN"]
    compatible_with_train_planning: bool
    passenger_count: int


@dataclass(frozen=True)
class CpSatOptimizationConfig:
    max_time_seconds: float = 5.0
    num_search_workers: int = 1
    random_seed: int = 42

    def validate(self) -> None:
        if not math.isfinite(self.max_time_seconds) or not 0 < self.max_time_seconds <= 300:
            raise OptimizationInputError("Solver time limit must be greater than 0 and at most 300 seconds.")
        if type(self.num_search_workers) is not int or self.num_search_workers != 1:
            raise OptimizationInputError("Reproducible local optimization currently requires exactly one solver worker.")
        if type(self.random_seed) is not int or self.random_seed < 0:
            raise OptimizationInputError("Solver random seed must be a non-negative integer.")


@dataclass(frozen=True)
class CpSatAllocationRequest:
    planning_run_id: str
    snapshot_id: str
    fleet_snapshot_reference: str
    depot_id: str
    period_start: str
    period_end: str
    demand: CpSatDemand
    effective_capacity_per_train: int
    required_deployment_count: int
    required_standby_count: int
    trains: tuple[CpSatTrain, ...]


@dataclass(frozen=True)
class CpSatAllocationResult:
    status: Literal["OPTIMAL", "FEASIBLE", "INFEASIBLE", "MODEL_INVALID", "UNKNOWN"]
    planning_run_id: str
    snapshot_id: str
    fleet_snapshot_reference: str
    depot_id: str
    period_start: str
    period_end: str
    demand_source: str
    demand_target: str
    demand_units: str
    demand_provenance: str
    source_verification_status: str
    demand_quality_status: str
    demand_compatible: bool
    demand_passengers: int
    deployment_ids: tuple[str, ...]
    standby_ids: tuple[str, ...]
    unassigned_ids: tuple[str, ...]
    demand_covered_passengers: int
    unmet_demand_passengers: int
    deployment_shortage: int
    standby_shortage: int
    eligible_deployment_count: int
    eligible_standby_count: int
    selected_fleet_count: int
    eligible_fleet_count: int
    objective_rank_cost: int | None
    execution_time_seconds: float
    workers: int
    random_seed: int
    diagnostics: tuple[str, ...]


def _validate_request(request: CpSatAllocationRequest, config: CpSatOptimizationConfig) -> None:
    config.validate()
    for label, value in (
        ("planning run ID", request.planning_run_id), ("snapshot ID", request.snapshot_id),
        ("fleet snapshot reference", request.fleet_snapshot_reference), ("depot ID", request.depot_id),
        ("period start", request.period_start), ("period end", request.period_end),
    ):
        if not isinstance(value, str) or not value.strip():
            raise OptimizationInputError(f"{label} is required.")
    try:
        start = datetime.fromisoformat(request.period_start.replace("Z", "+00:00"))
        end = datetime.fromisoformat(request.period_end.replace("Z", "+00:00"))
    except ValueError as error:
        raise OptimizationInputError("Planning period must use ISO-8601 timestamps with timezone offsets.") from error
    if start.utcoffset() is None or end.utcoffset() is None:
        raise OptimizationInputError("Planning period timestamps must include timezone offsets.")
    if start >= end:
        raise OptimizationInputError("Planning period start must be earlier than its exclusive end.")
    if request.demand.target_measurement != "PASSENGERS_PER_TRAIN_LOAD_WINDOW":
        raise OptimizationInputError("Demand target is incompatible. CP-SAT accepts PASSENGERS_PER_TRAIN_LOAD_WINDOW only; station and route entries are not train loads.")
    if request.demand.units != "passengers per train-load window":
        raise OptimizationInputError("Demand units must be passengers per train-load window.")
    if request.demand.compatible_with_train_planning is not True:
        raise OptimizationInputError("Demand compatibility is not explicitly approved by the existing planning contract.")
    if request.demand.quality_status not in {"VALID", "NOT_APPLICABLE"}:
        raise OptimizationInputError("Demand quality is not eligible for optimization.")
    if request.demand.provenance == "UNKNOWN" or not request.demand.source_reference.strip() or not request.demand.source_label.strip():
        raise OptimizationInputError("Demand provenance and source references are required.")
    if request.demand.source_kind == "SYNTHETIC_SCENARIO" and request.demand.provenance != "SYNTHETIC":
        raise OptimizationInputError("Synthetic demand must retain SYNTHETIC provenance.")
    if request.demand.source_kind == "SYNTHETIC_SCENARIO" and request.demand.source_verification_status != "SYNTHETIC":
        raise OptimizationInputError("Synthetic demand must retain SYNTHETIC source status.")
    if request.demand.source_kind != "SYNTHETIC_SCENARIO" and request.demand.source_verification_status != "VERIFIED":
        raise OptimizationInputError("Non-synthetic demand requires independently verified source provenance.")
    if type(request.demand.passenger_count) is not int or request.demand.passenger_count < 0:
        raise OptimizationInputError("Compatible passenger demand must be a non-negative integer count.")
    if type(request.effective_capacity_per_train) is not int or request.effective_capacity_per_train <= 0:
        raise OptimizationInputError("Effective train capacity must be a positive integer passenger count.")
    if type(request.required_deployment_count) is not int or request.required_deployment_count < 0:
        raise OptimizationInputError("Required deployment count must be a non-negative integer.")
    if type(request.required_standby_count) is not int or request.required_standby_count < 0:
        raise OptimizationInputError("Required standby count must be a non-negative integer.")
    expected_deployment = math.ceil(request.demand.passenger_count / request.effective_capacity_per_train)
    if request.required_deployment_count != expected_deployment:
        raise OptimizationInputError("Deployment requirement does not match the existing demand/capacity requirement formula.")
    ids = [train.train_id for train in request.trains]
    if len(ids) != len(set(ids)):
        raise OptimizationInputError("Fleet snapshot contains duplicate train IDs.")
    if any(not isinstance(train.train_id, str) or not train.train_id.strip() for train in request.trains):
        raise OptimizationInputError("Every train must have a non-empty train ID.")
    if any(type(train.deployment_eligible) is not bool or type(train.standby_eligible) is not bool for train in request.trains):
        raise OptimizationInputError("Eligibility must be supplied as explicit boolean results from the existing evaluator.")
    if any(not math.isfinite(train.mileage_km) or train.mileage_km < 0 for train in request.trains):
        raise OptimizationInputError("Train mileage must be a finite non-negative value for allocation preference ordering.")
    if any(train.standby_eligible and not train.deployment_eligible for train in request.trains):
        raise OptimizationInputError("Standby eligibility cannot be true when deployment eligibility is false.")


def solve_allocation(
    request: CpSatAllocationRequest,
    config: CpSatOptimizationConfig = CpSatOptimizationConfig(),
) -> CpSatAllocationResult:
    """Solve a deterministic lexicographic allocation; never relax eligibility.

    Priority is: (1) minimize unmet demand, (2) minimize deployment shortage,
    (3) minimize standby shortage, and (4) prefer lower mileage then train ID.
    The order is an explicit project objective, not an asserted railway standard.
    """
    _validate_request(request, config)
    try:
        from ortools.sat.python import cp_model
    except ImportError as error:  # pragma: no cover - exercised in dependency-missing environments
        raise OptimizationDependencyError("Install the optional optimization extra: pip install -e '.[optimization]'.") from error

    started = time.monotonic()
    model = cp_model.CpModel()
    deployment = {train.train_id: model.NewBoolVar(f"deployment_{index}") for index, train in enumerate(request.trains)}
    standby = {train.train_id: model.NewBoolVar(f"standby_{index}") for index, train in enumerate(request.trains)}
    for train in request.trains:
        if not train.deployment_eligible:
            model.Add(deployment[train.train_id] == 0)
        if not train.standby_eligible:
            model.Add(standby[train.train_id] == 0)
        model.Add(deployment[train.train_id] + standby[train.train_id] <= 1)

    deployment_shortage = model.NewIntVar(0, request.required_deployment_count, "deployment_shortage")
    standby_shortage = model.NewIntVar(0, request.required_standby_count, "standby_shortage")
    deployment_total = sum(deployment.values())
    standby_total = sum(standby.values())
    model.Add(deployment_total + deployment_shortage == request.required_deployment_count)
    model.Add(standby_total + standby_shortage == request.required_standby_count)

    served = model.NewIntVar(0, request.demand.passenger_count, "demand_covered_passengers")
    model.AddMinEquality(served, [request.demand.passenger_count, request.effective_capacity_per_train * deployment_total])
    unmet = model.NewIntVar(0, request.demand.passenger_count, "unmet_demand_passengers")
    model.Add(unmet + served == request.demand.passenger_count)

    ordered = sorted(request.trains, key=lambda train: (train.mileage_km, train.train_id))
    rank = {train.train_id: index for index, train in enumerate(ordered)}
    deployment_rank_cost = sum(rank[train_id] * deployment[train_id] for train_id in deployment)
    standby_rank_cost = sum(rank[train_id] * standby[train_id] for train_id in standby)
    rank_cost = deployment_rank_cost + standby_rank_cost

    # Sequential solves provide a true lexicographic objective without arbitrary
    # penalty weights; each proven stage is fixed before optimizing the next.
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = config.num_search_workers
    solver.parameters.random_seed = config.random_seed
    solver.parameters.max_time_in_seconds = config.max_time_seconds
    last_solution: dict[str, object] | None = None
    statuses: list[int] = []
    objective_rank: int | None = None
    stages = [
        (unmet, "unmet_demand"),
        (deployment_shortage, "deployment_shortage"),
        (standby_shortage, "standby_shortage"),
        (deployment_rank_cost, "deployment_mileage_rank_cost"),
        (standby_rank_cost, "standby_mileage_rank_cost"),
    ]
    for expression, stage_name in stages:
        remaining = config.max_time_seconds - (time.monotonic() - started)
        if remaining <= 0:
            break
        solver.parameters.max_time_in_seconds = remaining
        model.Minimize(expression)
        status = solver.Solve(model)
        statuses.append(status)
        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            if last_solution is None:
                status_name = solver.StatusName(status)
                mapped = "INFEASIBLE" if status == cp_model.INFEASIBLE else "MODEL_INVALID" if status == cp_model.MODEL_INVALID else "UNKNOWN"
                diagnostics = ("CP-SAT model is infeasible under the submitted hard constraints.",) if mapped == "INFEASIBLE" else (f"CP-SAT ended without a feasible incumbent: {status_name}.",)
                return _result(request, mapped, {}, 0, 0, 0, None, time.monotonic() - started, config, diagnostics)
            break
        last_solution = {
            "deployment": tuple(train_id for train_id, variable in deployment.items() if solver.Value(variable)),
            "standby": tuple(train_id for train_id, variable in standby.items() if solver.Value(variable)),
            "unmet": solver.Value(unmet),
            "deployment_shortage": solver.Value(deployment_shortage),
            "standby_shortage": solver.Value(standby_shortage),
            "rank_cost": solver.Value(rank_cost),
        }
        if status == cp_model.OPTIMAL:
            model.Add(expression == solver.Value(expression))
        else:
            break
    if last_solution is None:
        return _result(request, "UNKNOWN", {}, 0, 0, 0, None, time.monotonic() - started, config, ("No feasible CP-SAT incumbent was produced within the time limit.",))
    fully_proven = len(statuses) == len(stages) and all(status == cp_model.OPTIMAL for status in statuses)
    deployment_ids = last_solution["deployment"]
    standby_ids = last_solution["standby"]
    selected = set(deployment_ids) | set(standby_ids)
    unassigned = tuple(train.train_id for train in request.trains if train.train_id not in selected)
    status_name: Literal["OPTIMAL", "FEASIBLE"] = "OPTIMAL" if fully_proven else "FEASIBLE"
    diagnostics = ("All hard eligibility and unique-role constraints were enforced.",)
    return _result(
        request, status_name, {"deployment": deployment_ids, "standby": standby_ids, "unassigned": unassigned},
        last_solution["unmet"], last_solution["deployment_shortage"], last_solution["standby_shortage"],
        last_solution["rank_cost"], time.monotonic() - started, config, diagnostics,
    )


def _result(
    request: CpSatAllocationRequest,
    status: Literal["OPTIMAL", "FEASIBLE", "INFEASIBLE", "MODEL_INVALID", "UNKNOWN"],
    assignments: dict[str, object],
    unmet: int,
    deployment_shortage: int,
    standby_shortage: int,
    rank_cost: int | None,
    elapsed: float,
    config: CpSatOptimizationConfig,
    diagnostics: tuple[str, ...],
) -> CpSatAllocationResult:
    deployment_ids = assignments.get("deployment", ())
    standby_ids = assignments.get("standby", ())
    unassigned_ids = assignments.get("unassigned", tuple(train.train_id for train in request.trains))
    selected = len(deployment_ids) + len(standby_ids)
    return CpSatAllocationResult(
        status=status, planning_run_id=request.planning_run_id, snapshot_id=request.snapshot_id,
        fleet_snapshot_reference=request.fleet_snapshot_reference, depot_id=request.depot_id,
        period_start=request.period_start, period_end=request.period_end,
        demand_source=request.demand.source_label, demand_target=request.demand.target_measurement,
        demand_units=request.demand.units, demand_provenance=request.demand.provenance,
        source_verification_status=request.demand.source_verification_status,
        demand_quality_status=request.demand.quality_status, demand_compatible=request.demand.compatible_with_train_planning,
        demand_passengers=request.demand.passenger_count,
        deployment_ids=tuple(deployment_ids), standby_ids=tuple(standby_ids), unassigned_ids=tuple(unassigned_ids),
        demand_covered_passengers=max(0, request.demand.passenger_count - unmet), unmet_demand_passengers=unmet,
        deployment_shortage=deployment_shortage, standby_shortage=standby_shortage,
        eligible_deployment_count=sum(train.deployment_eligible for train in request.trains),
        eligible_standby_count=sum(train.standby_eligible for train in request.trains),
        selected_fleet_count=selected, eligible_fleet_count=sum(train.deployment_eligible for train in request.trains),
        objective_rank_cost=rank_cost, execution_time_seconds=round(elapsed, 6),
        workers=config.num_search_workers, random_seed=config.random_seed, diagnostics=diagnostics,
    )
