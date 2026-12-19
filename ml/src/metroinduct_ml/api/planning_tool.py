"""Validated access to the existing TypeScript demand-to-induction planner."""

from __future__ import annotations

from datetime import date, datetime
import json
import math
import shutil
import subprocess
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from metroinduct_ml.config import PROJECT_ROOT

TOOL_ID = "calculate_demand_to_induction_plan"
MAX_INPUT_BYTES = 2_000_000
MAX_BRIDGE_OUTPUT_BYTES = 2_000_000
BRIDGE_TIMEOUT_SECONDS = 10


class PlanningToolError(Exception):
    """Safe planning-tool error suitable for returning at the agent boundary."""

    def __init__(self, code: str, safe_message: str):
        super().__init__(safe_message)
        self.code = code
        self.safe_message = safe_message


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


def _valid_iso_date_or_instant(value: str | None, field_name: str) -> str | None:
    if value is None:
        return None
    try:
        if "T" in value or " " in value:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if parsed.tzinfo is None or parsed.utcoffset() is None:
                raise ValueError("timestamp must include an explicit timezone")
        else:
            date.fromisoformat(value)
    except ValueError as error:
        raise ValueError(f"{field_name} must be a valid ISO date or timestamp") from error
    return value


def _valid_aware_timestamp(value: str, field_name: str) -> str:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError(f"{field_name} must be a timezone-aware ISO timestamp") from error
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError(f"{field_name} must include an explicit timezone")
    return value


class FitnessCertificateInput(StrictModel):
    certificateId: str | None = Field(default=None, max_length=128)
    status: Literal["VALID", "INVALID", "EXPIRED", "SUSPENDED", "UNKNOWN"]
    validFrom: str = Field(min_length=1, max_length=40)
    validUntil: str = Field(min_length=1, max_length=40)
    issuingAuthority: str | None = Field(default=None, max_length=160)

    @field_validator("validFrom", "validUntil")
    @classmethod
    def valid_dates(cls, value: str) -> str:
        return _valid_aware_timestamp(value, "Certificate date")


class AssignmentInput(StrictModel):
    scheduleId: str = Field(min_length=1, max_length=128)
    periodStart: str = Field(min_length=1, max_length=40)
    periodEnd: str = Field(min_length=1, max_length=40)
    assignmentType: Literal["DEPLOYMENT", "STANDBY", "MAINTENANCE"]

    @field_validator("periodStart", "periodEnd")
    @classmethod
    def valid_dates(cls, value: str) -> str:
        return _valid_aware_timestamp(value, "Assignment date")


class RestrictionInput(StrictModel):
    code: str = Field(min_length=1, max_length=80)
    description: str = Field(min_length=1, max_length=300)
    active: bool
    blocksDeployment: bool
    criticalMaintenance: bool | None = None


class TrainRecordInput(StrictModel):
    id: str = Field(min_length=1, max_length=128)
    trainId: str = Field(min_length=1, max_length=128)
    depotId: str = Field(min_length=1, max_length=128)
    trainType: str = Field(min_length=1, max_length=128)
    passengerCapacity: float = Field(gt=0, le=100_000)
    mileage: float = Field(ge=0, le=10_000_000)
    operationalStatus: Literal["AVAILABLE", "UNAVAILABLE", "MAINTENANCE", "DEPOT_STATIONARY", "DEPLOYED", "STANDBY"] | None = None
    maintenanceStatus: Literal["OK", "DUE", "OVERDUE", "IN_PROGRESS"]
    maintenanceDueDate: str | None = Field(default=None, max_length=40)
    mileageLimitKm: float | None = Field(default=None, gt=0, le=10_000_000)
    cleaningStatus: Literal["CLEAN", "DIRTY", "IN_PROGRESS"]
    lastCleaningDate: str | None = Field(default=None, max_length=40)
    fitnessCertificate: FitnessCertificateInput | None = None
    operationalReadiness: bool
    currentAssignment: AssignmentInput | None = None
    activeRestrictions: list[RestrictionInput] = Field(default_factory=list, max_length=50)
    standbyEligible: bool | None = None
    dataProvenance: Literal["SYNTHETIC_DEMO", "USER_PROVIDED", "IMPORTED", "UNKNOWN"] | None = None
    currentStatus: Literal["DEPLOYED", "STANDBY", "MAINTENANCE", "DEPOT_STATIONARY"]
    trackNumber: int = Field(ge=0, le=100_000)
    lastMaintenanceDate: str = Field(min_length=1, max_length=40)
    updatedAt: str = Field(min_length=1, max_length=40)

    @field_validator("maintenanceDueDate", "lastCleaningDate", "lastMaintenanceDate", "updatedAt")
    @classmethod
    def valid_dates(cls, value: str | None) -> str | None:
        return _valid_iso_date_or_instant(value, "Train date")


class DemandScopeInput(StrictModel):
    type: Literal["STATION", "ROUTE", "SYSTEM"]
    id: str | None = Field(default=None, min_length=1, max_length=128)


class PlanningToolArguments(StrictModel):
    """Only fields accepted by the existing Task 18 planner and its adapters."""

    passenger_load: float = Field(ge=0, le=1_000_000_000)
    demand_measure: Literal[
        "PASSENGERS_PER_TRAIN_LOAD_WINDOW", "HOURLY_STATION_ENTRIES", "HOURLY_ROUTE_ENTRIES",
        "HOURLY_SYSTEM_ENTRIES", "UNKNOWN",
    ]
    demand_scope: DemandScopeInput
    operating_date: str = Field(min_length=10, max_length=10)
    operating_hour: int = Field(ge=0, le=23)
    timezone_name: str = Field(default="Asia/Kolkata", min_length=1, max_length=64)
    utc_offset_minutes: int = Field(default=330, ge=-840, le=840)
    nominal_capacity_per_train: float = Field(gt=0, le=100_000)
    target_load_factor: float = Field(gt=0, le=1)
    service_cycles_per_train_per_window: float = Field(gt=0, le=100)
    standby_target: int = Field(ge=0, le=200)
    train_records: list[TrainRecordInput] | None = Field(default=None, max_length=200)

    @field_validator("operating_date")
    @classmethod
    def valid_operating_date(cls, value: str) -> str:
        if len(value) != 10:
            raise ValueError("operating_date must use YYYY-MM-DD")
        try:
            date.fromisoformat(value)
        except ValueError as error:
            raise ValueError("operating_date must be a valid YYYY-MM-DD calendar date") from error
        return value

    @field_validator("passenger_load", "nominal_capacity_per_train", "target_load_factor", "service_cycles_per_train_per_window")
    @classmethod
    def finite_values(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("Numeric planning inputs must be finite")
        return value

    @model_validator(mode="after")
    def unique_train_identifiers(self) -> "PlanningToolArguments":
        records = self.train_records or []
        ids = [record.trainId.casefold() for record in records]
        if len(ids) != len(set(ids)):
            raise ValueError("train_records must not contain duplicate trainId values")
        return self


class PlannerResultContract(StrictModel):
    status: Literal["READY", "BLOCKED", "SHORTAGE"]
    demand: dict[str, object]
    assumptions: dict[str, object]
    effectivePassengerCapacityPerTrainPerWindow: int | None
    requiredTrainEquivalents: int | None
    eligibleDeploymentTrainIds: list[str]
    eligibleStandbyTrainIds: list[str]
    eligibilityResults: list[dict[str, object]]
    requiredStandbyTrains: int
    deploymentShortage: int | None
    standbyShortage: int
    constraintViolations: list[str]
    warnings: list[str]
    explanation: list[str]


def _tool_declaration() -> dict[str, object]:
    return {
        "name": TOOL_ID,
        "description": (
            "Run the existing deterministic demand-to-induction planner for an explicitly supplied comparable "
            "passenger load. This is illustrative planning only. The model-facing tool does not accept train records; "
            "without them the result reports fleet assessment as NOT_PROVIDED and evaluates no real fleet. "
            "Never pass station/route/system hourly entries or a retrieved station forecast as train load."
        ),
        # Keep this provider-facing declaration intentionally small. Strict Pydantic models
        # below remain authoritative for every argument and nested user-supplied train record.
        # Train records are intentionally omitted so Gemini does not need to emit their
        # nested certificate, assignment, and restriction structures.
        "parameters_json_schema": {
            "type": "object",
            "properties": {
                "passenger_load": {
                    "type": "number",
                    "description": "Explicit comparable passenger load for one train load window.",
                },
                "demand_measure": {
                    "type": "string",
                    "enum": [
                        "PASSENGERS_PER_TRAIN_LOAD_WINDOW",
                        "HOURLY_STATION_ENTRIES",
                        "HOURLY_ROUTE_ENTRIES",
                        "HOURLY_SYSTEM_ENTRIES",
                        "UNKNOWN",
                    ],
                    "description": "Use PASSENGERS_PER_TRAIN_LOAD_WINDOW for comparable train-load planning. Other measures are validated and may be blocked by the planner.",
                },
                "demand_scope": {
                    "type": "object",
                    "properties": {
                        "type": {
                            "type": "string",
                            "enum": ["STATION", "ROUTE", "SYSTEM"],
                        },
                        "id": {
                            "type": "string",
                            "description": "Optional user-supplied station, route, or system identifier.",
                        },
                    },
                    "required": ["type"],
                },
                "operating_date": {
                    "type": "string",
                    "description": "Operating date in YYYY-MM-DD format.",
                },
                "operating_hour": {
                    "type": "integer",
                    "description": "Operating hour from 0 through 23.",
                },
                "nominal_capacity_per_train": {
                    "type": "number",
                    "description": "Assumed nominal passenger capacity per train.",
                },
                "target_load_factor": {
                    "type": "number",
                    "description": "Assumed target load factor between 0 and 1.",
                },
                "service_cycles_per_train_per_window": {
                    "type": "number",
                    "description": "Assumed service cycles completed by each train in the load window.",
                },
                "standby_target": {
                    "type": "integer",
                    "description": "Assumed number of standby trains for this illustrative calculation.",
                },
            },
            "required": [
                "passenger_load",
                "demand_measure",
                "demand_scope",
                "operating_date",
                "operating_hour",
                "nominal_capacity_per_train",
                "target_load_factor",
                "service_cycles_per_train_per_window",
                "standby_target",
            ],
        },
    }


class IllustrativeInductionPlanningTool:
    """Calls the canonical TypeScript planner through a fixed local bridge."""

    tool_id = TOOL_ID
    declaration = _tool_declaration()
    bridge_path = PROJECT_ROOT / "ml" / "src" / "metroinduct_ml" / "api" / "planner_bridge.ts"

    def execute(self, raw_arguments: object) -> dict[str, object]:
        try:
            arguments = PlanningToolArguments.model_validate(raw_arguments)
        except ValidationError as error:
            raise PlanningToolError("INVALID_ARGUMENTS", "Planning inputs are invalid or incomplete. No calculation was run.") from error

        payload = arguments.model_dump(mode="json", exclude_none=True)
        input_bytes = json.dumps(payload, separators=(",", ":"), allow_nan=False).encode("utf-8")
        if len(input_bytes) > MAX_INPUT_BYTES:
            raise PlanningToolError("PLANNING_INPUT_TOO_LARGE", "Planning input exceeds the supported size limit. No calculation was run.")
        node = shutil.which("node")
        if node is None or not self.bridge_path.is_file():
            raise PlanningToolError("PLANNER_UNAVAILABLE", "The existing TypeScript planner bridge is unavailable.")

        try:
            completed = subprocess.run(
                [node, "--import", "tsx", str(self.bridge_path)],
                input=input_bytes,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                cwd=PROJECT_ROOT,
                timeout=BRIDGE_TIMEOUT_SECONDS,
                check=False,
                shell=False,
            )
        except subprocess.TimeoutExpired as error:
            raise PlanningToolError("PLANNER_TIMEOUT", "The planning calculation exceeded its time limit. No operational action was taken.") from error
        except OSError as error:
            raise PlanningToolError("PLANNER_UNAVAILABLE", "The existing TypeScript planner could not be started.") from error

        if len(completed.stdout) > MAX_BRIDGE_OUTPUT_BYTES:
            raise PlanningToolError("PLANNER_OUTPUT_TOO_LARGE", "The planning result exceeded the supported size limit.")
        if completed.returncode != 0:
            raise PlanningToolError("PLANNER_REJECTED_INPUT", "The existing planner rejected these inputs. No plan was produced.")
        try:
            raw_result = json.loads(completed.stdout.decode("utf-8", errors="strict"))
            planner_result = PlannerResultContract.model_validate(raw_result)
        except (UnicodeDecodeError, json.JSONDecodeError, ValidationError) as error:
            raise PlanningToolError("PLANNER_INVALID_OUTPUT", "The existing planner returned an invalid result.") from error

        train_records = arguments.train_records or []
        supplied_train_records = bool(train_records)
        planner_output = planner_result.model_dump(mode="json")
        if not supplied_train_records:
            # Keep the canonical capacity result/status, but do not present the
            # empty input array as evidence about real eligible fleet counts.
            for field_name in (
                "eligibleDeploymentTrainIds", "eligibleStandbyTrainIds", "eligibilityResults",
                "deploymentShortage", "standbyShortage",
            ):
                planner_output.pop(field_name, None)
            planner_output["constraintViolations"] = [
                message for message in planner_output["constraintViolations"]
                if not message.startswith("Eligible fleet is short")
                and not message.startswith("Eligible standby fleet is short")
            ]
            planner_output["explanation"] = [
                message for message in planner_output["explanation"]
                if not message.startswith("Eligibility reused the existing evaluator")
                and not message.endswith("standby eligible train(s) remain after reserving deployment capacity.")
            ]
        limitations = [
            "This is an illustrative deterministic calculation, not an operational induction decision or dispatch instruction.",
            "The passenger load was explicitly supplied by the user; no forecast model or saved station forecast was used.",
            "Capacity, load factor, service cycles, standby target, and fixed timezone offset are configurable project assumptions, not official railway standards.",
            "No train records were supplied; the planner's status is based on an empty fleet input and does not indicate a real fleet shortage." if not supplied_train_records else "Train records were supplied by the user and were not independently verified against an operational system.",
            "The project does not currently validate route compatibility for trains.",
        ]
        return {
            "calculation_type": "ILLUSTRATIVE_DETERMINISTIC_PLANNING",
            "input_origin": "USER_SUPPLIED_COMPARABLE_PASSENGER_LOAD",
            "forecast_used": False,
            "train_records_supplied": supplied_train_records,
            "train_record_count": len(train_records),
            "fleet_assessment": {
                "status": "USER_SUPPLIED_RECORDS_EVALUATED" if supplied_train_records else "NOT_PROVIDED",
                "records_evaluated": len(train_records),
                "records_verified_as_current": False,
            },
            "planner_result": planner_output,
            "limitations": limitations,
        }
