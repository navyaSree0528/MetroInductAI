"""Small synthetic fixtures for the offline CP-SAT allocation engine."""

from dataclasses import replace

import pytest

from metroinduct_ml.optimization.cp_sat import (
    CpSatAllocationRequest,
    CpSatDemand,
    CpSatOptimizationConfig,
    CpSatTrain,
    OptimizationInputError,
    solve_allocation,
)


def _request(trains: tuple[CpSatTrain, ...] | None = None, **updates) -> CpSatAllocationRequest:
    request = CpSatAllocationRequest(
        planning_run_id="synthetic-run-1",
        snapshot_id="synthetic-snapshot-1",
        fleet_snapshot_reference="synthetic-fleet-hash-1",
        depot_id="synthetic-depot",
        period_start="2026-12-01T02:30:00.000Z",
        period_end="2026-12-01T03:30:00.000Z",
        demand=CpSatDemand(
            source_kind="SYNTHETIC_SCENARIO", source_label="Synthetic test scenario",
            source_reference="test://synthetic-only", target_measurement="PASSENGERS_PER_TRAIN_LOAD_WINDOW",
            units="passengers per train-load window", provenance="SYNTHETIC", source_verification_status="SYNTHETIC", quality_status="NOT_APPLICABLE",
            compatible_with_train_planning=True, passenger_count=1500,
        ),
        effective_capacity_per_train=1000,
        required_deployment_count=2,
        required_standby_count=1,
        trains=trains if trains is not None else (
            CpSatTrain("T-LOW", 100, True, True),
            CpSatTrain("T-MID", 200, True, True),
            CpSatTrain("T-HIGH", 300, True, True),
            CpSatTrain("T-BLOCKED", 10, False, False),
        ),
    )
    return replace(request, **updates)


def test_returns_optimal_allocation_and_prefers_low_mileage_eligible_trains() -> None:
    result = solve_allocation(_request())
    assert result.status == "OPTIMAL"
    assert result.deployment_ids == ("T-LOW", "T-MID")
    assert result.standby_ids == ("T-HIGH",)
    assert result.unassigned_ids == ("T-BLOCKED",)
    assert result.demand_covered_passengers == 1500
    assert result.unmet_demand_passengers == 0
    assert result.eligible_deployment_count == 3
    assert result.eligible_standby_count == 3


def test_eligibility_is_hard_and_one_train_cannot_hold_two_roles() -> None:
    result = solve_allocation(_request())
    assert "T-BLOCKED" not in result.deployment_ids
    assert "T-BLOCKED" not in result.standby_ids
    assert set(result.deployment_ids).isdisjoint(result.standby_ids)


def test_shortages_are_reported_without_relaxing_or_reducing_requirements() -> None:
    trains = (CpSatTrain("T-OK", 50, True, True), CpSatTrain("T-NO-STANDBY", 60, True, False))
    result = solve_allocation(_request(trains=trains, required_deployment_count=2, required_standby_count=2))
    assert result.status == "OPTIMAL"
    assert result.deployment_ids == ("T-OK", "T-NO-STANDBY")
    assert result.standby_ids == ()
    assert result.deployment_shortage == 0
    assert result.standby_shortage == 2


def test_incompatible_station_entry_demand_is_rejected() -> None:
    demand = replace(_request().demand, target_measurement="HOURLY_STATION_ENTRIES", units="entries per station per hour")
    with pytest.raises(OptimizationInputError, match="not train loads"):
        solve_allocation(_request(demand=demand))


def test_quality_gate_failure_and_mismatched_requirement_are_rejected() -> None:
    demand = replace(_request().demand, quality_status="NEEDS_REVIEW")
    with pytest.raises(OptimizationInputError, match="quality"):
        solve_allocation(_request(demand=demand))
    demand = replace(_request().demand, passenger_count=1500)
    with pytest.raises(OptimizationInputError, match="requirement"):
        solve_allocation(_request(demand=demand, required_deployment_count=1))
    demand = replace(_request().demand, passenger_count=1500.5)  # type: ignore[arg-type]
    with pytest.raises(OptimizationInputError, match="integer"):
        solve_allocation(_request(demand=demand))


def test_non_synthetic_unverified_demand_is_rejected() -> None:
    demand = replace(_request().demand, source_kind="OTHER", provenance="HISTORICAL", source_verification_status="UNVERIFIED", quality_status="VALID")
    with pytest.raises(OptimizationInputError, match="verified source provenance"):
        solve_allocation(_request(demand=demand))


def test_duplicate_ids_conflicting_eligibility_and_bad_period_are_rejected() -> None:
    duplicate = (CpSatTrain("T-1", 10, True, True), CpSatTrain("T-1", 20, True, True))
    with pytest.raises(OptimizationInputError, match="duplicate"):
        solve_allocation(_request(trains=duplicate))
    invalid = (CpSatTrain("T-1", 10, False, True),)
    with pytest.raises(OptimizationInputError, match="Standby eligibility"):
        solve_allocation(_request(trains=invalid))
    with pytest.raises(OptimizationInputError, match="exclusive end"):
        solve_allocation(_request(period_end="2026-12-01T02:30:00.000Z"))


def test_zero_demand_empty_fleet_and_repeatability() -> None:
    demand = replace(_request().demand, passenger_count=0)
    request = _request(demand=demand, required_deployment_count=0, required_standby_count=0, trains=())
    first = solve_allocation(request)
    second = solve_allocation(request)
    assert first.status == second.status == "OPTIMAL"
    assert first.deployment_ids == second.deployment_ids == ()
    assert first.standby_ids == second.standby_ids == ()
    assert first.unmet_demand_passengers == 0
    assert first.deployment_shortage == first.standby_shortage == 0


def test_solver_configuration_is_bounded_and_reproducible() -> None:
    with pytest.raises(OptimizationInputError, match="one solver worker"):
        solve_allocation(_request(), CpSatOptimizationConfig(num_search_workers=2))
    with pytest.raises(OptimizationInputError, match="time limit"):
        solve_allocation(_request(), CpSatOptimizationConfig(max_time_seconds=301))
