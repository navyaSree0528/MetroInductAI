"""Typed offline CP-SAT allocation endpoint using caller-supplied eligibility evidence."""

from dataclasses import asdict
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictBool, field_validator

from metroinduct_ml.optimization.cp_sat import (
    CpSatAllocationRequest,
    CpSatDemand,
    CpSatOptimizationConfig,
    CpSatTrain,
    OptimizationDependencyError,
    OptimizationInputError,
    solve_allocation,
)

router = APIRouter(prefix="/optimization", tags=["optimization"])


class StrictApiModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CpSatTrainRequest(StrictApiModel):
    train_id: str = Field(min_length=1, max_length=100)
    mileage_km: float = Field(ge=0, allow_inf_nan=False)
    deployment_eligible: StrictBool
    standby_eligible: StrictBool

    @field_validator("train_id")
    @classmethod
    def strip_train_id(cls, value: str) -> str:
        return value.strip()


class CpSatDemandRequest(StrictApiModel):
    source_kind: Literal["SYNTHETIC_SCENARIO", "XGBOOST_STATION_SERIES", "OTHER"]
    source_label: str = Field(min_length=1, max_length=300)
    source_reference: str = Field(min_length=1, max_length=500)
    target_measurement: str = Field(min_length=1, max_length=100)
    units: str = Field(min_length=1, max_length=150)
    provenance: Literal["SYNTHETIC", "HISTORICAL", "MODEL_GENERATED", "UNKNOWN"]
    source_verification_status: Literal["VERIFIED", "UNVERIFIED", "SYNTHETIC", "UNKNOWN"]
    quality_status: Literal["NOT_APPLICABLE", "VALID", "NEEDS_REVIEW", "INVALID", "UNKNOWN"]
    compatible_with_train_planning: StrictBool
    passenger_count: int = Field(ge=0, le=2_000_000_000)


class CpSatSolverRequest(StrictApiModel):
    max_time_seconds: float = Field(default=5.0, gt=0, le=300, allow_inf_nan=False)
    num_search_workers: int = Field(default=1, ge=1, le=1)
    random_seed: int = Field(default=42, ge=0, le=2_147_483_647)


class CpSatAllocationApiRequest(StrictApiModel):
    planning_run_id: str = Field(min_length=1, max_length=200)
    snapshot_id: str = Field(min_length=1, max_length=300)
    # The TypeScript coordinator currently carries an exact canonical fleet-content
    # token here, which is longer than an ordinary opaque ID for a multi-train snapshot.
    fleet_snapshot_reference: str = Field(min_length=1, max_length=100_000)
    depot_id: str = Field(min_length=1, max_length=200)
    period_start: AwareDatetime
    period_end: AwareDatetime
    demand: CpSatDemandRequest
    effective_capacity_per_train: int = Field(gt=0, le=2_000_000_000)
    required_deployment_count: int = Field(ge=0, le=5000)
    required_standby_count: int = Field(ge=0, le=5000)
    trains: list[CpSatTrainRequest] = Field(max_length=5000)
    solver: CpSatSolverRequest = Field(default_factory=CpSatSolverRequest)


class CpSatAllocationApiResponse(StrictApiModel):
    status: Literal["OPTIMAL", "FEASIBLE", "INFEASIBLE", "MODEL_INVALID", "UNKNOWN"]
    planning_run_id: str
    snapshot_id: str
    fleet_snapshot_reference: str
    depot_id: str
    period_start: AwareDatetime
    period_end: AwareDatetime
    demand_source: str
    demand_target: str
    demand_units: str
    demand_provenance: str
    source_verification_status: str
    demand_quality_status: str
    demand_compatible: bool
    demand_passengers: int
    deployment_ids: list[str]
    standby_ids: list[str]
    unassigned_ids: list[str]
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
    diagnostics: list[str]


@router.post("/cp-sat/allocate", response_model=CpSatAllocationApiResponse)
def optimize_allocation(payload: CpSatAllocationApiRequest) -> CpSatAllocationApiResponse:
    """Return a simulated proposal; this endpoint never persists or dispatches it."""
    if payload.period_start >= payload.period_end:
        raise HTTPException(status_code=422, detail="Planning period start must precede its exclusive end.")
    try:
        result = solve_allocation(
            CpSatAllocationRequest(
                planning_run_id=payload.planning_run_id,
                snapshot_id=payload.snapshot_id,
                fleet_snapshot_reference=payload.fleet_snapshot_reference,
                depot_id=payload.depot_id,
                period_start=payload.period_start.isoformat(),
                period_end=payload.period_end.isoformat(),
                demand=CpSatDemand(
                    source_kind="SYNTHETIC_SCENARIO" if payload.demand.source_kind == "SYNTHETIC_SCENARIO" else "OTHER",
                    source_label=payload.demand.source_label,
                    source_reference=payload.demand.source_reference,
                    target_measurement=payload.demand.target_measurement,
                    units=payload.demand.units,
                    provenance=payload.demand.provenance,
                    source_verification_status=payload.demand.source_verification_status,
                    quality_status=payload.demand.quality_status,
                    compatible_with_train_planning=payload.demand.compatible_with_train_planning,
                    passenger_count=payload.demand.passenger_count,
                ),
                effective_capacity_per_train=payload.effective_capacity_per_train,
                required_deployment_count=payload.required_deployment_count,
                required_standby_count=payload.required_standby_count,
                trains=tuple(CpSatTrain(**train.model_dump()) for train in payload.trains),
            ),
            CpSatOptimizationConfig(**payload.solver.model_dump()),
        )
    except OptimizationInputError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except OptimizationDependencyError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return CpSatAllocationApiResponse.model_validate(asdict(result))
