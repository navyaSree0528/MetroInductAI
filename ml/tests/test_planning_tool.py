"""Tests for the bounded Python-to-TypeScript deterministic planner tool."""

import pytest

from metroinduct_ml.api.forecast_tool import TOOL_DECLARATION as FORECAST_TOOL_DECLARATION
from pydantic import ValidationError

from metroinduct_ml.api.planning_tool import IllustrativeInductionPlanningTool, PlanningToolArguments, PlanningToolError


def arguments(**overrides):
    return {
        "passenger_load": 1600,
        "demand_measure": "PASSENGERS_PER_TRAIN_LOAD_WINDOW",
        "demand_scope": {"type": "ROUTE", "id": "route-user-supplied"},
        "operating_date": "2026-12-01",
        "operating_hour": 12,
        "timezone_name": "Asia/Kolkata",
        "utc_offset_minutes": 330,
        "nominal_capacity_per_train": 1000,
        "target_load_factor": 0.8,
        "service_cycles_per_train_per_window": 2,
        "standby_target": 0,
        **overrides,
    }


def train_record(**overrides):
    return {
        "id": "user-record-1",
        "trainId": "USER-T-001",
        "depotId": "user-supplied-depot",
        "trainType": "User-supplied prototype",
        "passengerCapacity": 1000,
        "mileage": 10000,
        "operationalStatus": "AVAILABLE",
        "maintenanceStatus": "OK",
        "maintenanceDueDate": "2027-01-01T00:00:00Z",
        "mileageLimitKm": 50000,
        "cleaningStatus": "CLEAN",
        "lastCleaningDate": "2026-11-30T20:00:00Z",
        "fitnessCertificate": {
            "status": "VALID",
            "validFrom": "2026-01-01T00:00:00Z",
            "validUntil": "2027-01-01T00:00:00Z",
        },
        "operationalReadiness": True,
        "currentAssignment": None,
        "activeRestrictions": [],
        "standbyEligible": True,
        "dataProvenance": "USER_PROVIDED",
        "currentStatus": "DEPOT_STATIONARY",
        "trackNumber": 1,
        "lastMaintenanceDate": "2026-09-01",
        "updatedAt": "2026-11-30T00:00:00Z",
        **overrides,
    }


def test_runs_canonical_planner_for_user_supplied_comparable_load() -> None:
    result = IllustrativeInductionPlanningTool().execute(arguments())
    planner = result["planner_result"]

    assert result["calculation_type"] == "ILLUSTRATIVE_DETERMINISTIC_PLANNING"
    assert result["input_origin"] == "USER_SUPPLIED_COMPARABLE_PASSENGER_LOAD"
    assert result["forecast_used"] is False
    assert result["train_records_supplied"] is False
    assert planner["effectivePassengerCapacityPerTrainPerWindow"] == 1600
    assert planner["requiredTrainEquivalents"] == 1
    assert planner["status"] == "SHORTAGE"
    assert "eligibleDeploymentTrainIds" not in planner
    assert "deploymentShortage" not in planner
    assert result["fleet_assessment"] == {
        "status": "NOT_PROVIDED",
        "records_evaluated": 0,
        "records_verified_as_current": False,
    }
    assert any("not an operational induction decision" in item for item in result["limitations"])
    assert any("No train records were supplied" in item for item in result["limitations"])


def test_supplied_train_record_uses_existing_eligibility_and_is_never_verified_as_live() -> None:
    result = IllustrativeInductionPlanningTool().execute(arguments(
        train_records=[train_record()],
        standby_target=0,
    ))
    planner = result["planner_result"]

    assert planner["status"] == "READY"
    assert planner["eligibleDeploymentTrainIds"] == ["USER-T-001"]
    assert result["train_records_supplied"] is True
    assert result["train_record_count"] == 1
    assert any("not independently verified" in item for item in result["limitations"])


def test_supplied_ineligible_train_is_evaluated_by_existing_eligibility_rules() -> None:
    result = IllustrativeInductionPlanningTool().execute(arguments(
        train_records=[train_record(maintenanceStatus="IN_PROGRESS")],
    ))
    planner = result["planner_result"]

    assert planner["eligibleDeploymentTrainIds"] == []
    assert planner["eligibilityResults"][0]["eligibleForDeployment"] is False
    assert "UNDER_MAINTENANCE" in [
        reason["code"] for reason in planner["eligibilityResults"][0]["rejectionReasons"]
    ]


def test_zero_comparable_load_is_valid() -> None:
    zero = IllustrativeInductionPlanningTool().execute(arguments(passenger_load=0))
    assert zero["planner_result"]["status"] == "READY"
    assert zero["planner_result"]["requiredTrainEquivalents"] == 0


@pytest.mark.parametrize(
    "measure,scope",
    [
        ("HOURLY_STATION_ENTRIES", {"type": "STATION", "id": "Attiguppe"}),
        ("HOURLY_ROUTE_ENTRIES", {"type": "ROUTE", "id": "route-a"}),
        ("HOURLY_SYSTEM_ENTRIES", {"type": "SYSTEM"}),
        ("UNKNOWN", {"type": "SYSTEM"}),
    ],
)
def test_incompatible_or_unknown_demand_is_non_plannable(measure, scope) -> None:
    result = IllustrativeInductionPlanningTool().execute(arguments(
        demand_measure=measure,
        demand_scope=scope,
    ))
    planner = result["planner_result"]

    assert planner["status"] == "BLOCKED"
    assert planner["effectivePassengerCapacityPerTrainPerWindow"] is None
    assert planner["requiredTrainEquivalents"] is None
    assert any("not directly comparable" in item for item in planner["constraintViolations"])
    assert any("No train-equivalent estimate" in item for item in planner["warnings"])


@pytest.mark.parametrize(
    "overrides",
    [
        {"passenger_load": -1},
        {"passenger_load": 1_000_000_001},
        {"target_load_factor": 0},
        {"target_load_factor": 1.01},
        {"service_cycles_per_train_per_window": 0},
        {"service_cycles_per_train_per_window": 101},
        {"nominal_capacity_per_train": 0},
        {"standby_target": -1},
        {"operating_hour": 24},
        {"operating_date": "2025-02-31"},
        {"demand_measure": "SOME_OTHER_MEASURE"},
        {"passenger_load": "1600 passengers/hour"},
        {"demand_scope": {"type": "LINE", "id": "line-a"}},
        {"unexpected": True},
    ],
)
def test_invalid_missing_or_unreasonable_inputs_are_rejected_before_bridge(overrides) -> None:
    with pytest.raises(PlanningToolError) as error:
        IllustrativeInductionPlanningTool().execute(arguments(**overrides))
    assert error.value.code == "INVALID_ARGUMENTS"


def test_required_assumptions_cannot_be_omitted() -> None:
    incomplete = arguments()
    del incomplete["target_load_factor"]
    with pytest.raises(PlanningToolError, match="invalid or incomplete"):
        IllustrativeInductionPlanningTool().execute(incomplete)


def test_missing_demand_measure_is_rejected_without_inference() -> None:
    incomplete = arguments()
    del incomplete["demand_measure"]
    with pytest.raises(PlanningToolError) as error:
        IllustrativeInductionPlanningTool().execute(incomplete)
    assert error.value.code == "INVALID_ARGUMENTS"
    assert "No calculation was run" in error.value.safe_message


def test_invalid_nested_train_data_is_rejected_without_running_planner() -> None:
    with pytest.raises(PlanningToolError) as error:
        IllustrativeInductionPlanningTool().execute(arguments(train_records=[train_record(mileage=-1)]))
    assert error.value.code == "INVALID_ARGUMENTS"


def test_duplicate_train_ids_and_too_many_records_are_rejected() -> None:
    duplicate = train_record(id="record-2")
    with pytest.raises(PlanningToolError):
        IllustrativeInductionPlanningTool().execute(arguments(train_records=[train_record(), duplicate]))
    with pytest.raises(PlanningToolError):
        IllustrativeInductionPlanningTool().execute(arguments(train_records=[train_record(trainId=f"T-{index}") for index in range(201)]))


def test_missing_node_is_reported_without_fallback_formula(monkeypatch) -> None:
    monkeypatch.setattr("metroinduct_ml.api.planning_tool.shutil.which", lambda _name: None)
    with pytest.raises(PlanningToolError) as error:
        IllustrativeInductionPlanningTool().execute(arguments())
    assert error.value.code == "PLANNER_UNAVAILABLE"


def test_function_declaration_schema_is_bounded_and_contains_supported_inputs() -> None:
    from google.genai import types

    declaration = IllustrativeInductionPlanningTool.declaration
    sdk_declaration = types.FunctionDeclaration(
        name=declaration["name"],
        description=declaration["description"],
        parameters_json_schema=declaration["parameters_json_schema"],
    )
    assert sdk_declaration.name == "calculate_demand_to_induction_plan"
    props = declaration["parameters_json_schema"]["properties"]
    assert "passenger_load" in props
    assert "service_cycles_per_train_per_window" in props
    assert "train_records" not in props
    assert "timezone_name" not in props
    assert "utc_offset_minutes" not in props

    supported_keywords = {"type", "properties", "required", "enum", "description"}

    def schema_keywords(value):
        if not isinstance(value, dict):
            return set()
        keywords = set(value)
        properties = value.get("properties", {})
        if isinstance(properties, dict):
            keywords |= set().union(*(schema_keywords(child) for child in properties.values()))
        return keywords

    schema = declaration["parameters_json_schema"]
    assert schema_keywords(schema) <= supported_keywords
    assert {"type", "properties", "required", "enum", "description"} <= schema_keywords(schema)

    forbidden_nested_fields = {
        "trainId", "depotId", "trainType", "passengerCapacity", "mileage",
        "fitnessCertificate", "currentAssignment", "activeRestrictions", "maintenanceStatus",
    }

    def schema_property_names(value):
        if isinstance(value, dict):
            names = set(value.get("properties", {}))
            return names | set().union(*(schema_property_names(child) for child in value.values()))
        if isinstance(value, list):
            return set().union(*(schema_property_names(child) for child in value))
        return set()

    assert not forbidden_nested_fields.intersection(schema_property_names(schema))


def test_model_facing_plan_without_train_records_remains_explicitly_non_operational() -> None:
    result = IllustrativeInductionPlanningTool().execute(arguments())
    assert result["train_records_supplied"] is False
    assert result["fleet_assessment"] == {
        "status": "NOT_PROVIDED",
        "records_evaluated": 0,
        "records_verified_as_current": False,
    }
    assert any("No train records were supplied" in item for item in result["limitations"])


def test_planning_tool_arguments_keep_strict_validation_with_simplified_model_schema() -> None:
    valid = PlanningToolArguments.model_validate(arguments())
    assert valid.train_records is None

    with pytest.raises(ValidationError):
        PlanningToolArguments.model_validate(arguments(unexpected="not allowed"))
    with pytest.raises(ValidationError):
        PlanningToolArguments.model_validate(arguments(
            demand_measure="UNSUPPORTED_MEASURE",
        ))


def test_forecast_function_declaration_is_unchanged() -> None:
    assert FORECAST_TOOL_DECLARATION == {
        "name": "get_available_demand_forecast",
        "description": (
            "Retrieve only saved, completed next-hour passenger-demand predictions from the latest local inference run. "
            "Use overview for a summary, station for an exact station ID, or top_stations for highest predicted station/route series. "
            "Never infer unsupported stations or timestamps."
        ),
        "parameters_json_schema": {
            "type": "object",
            "properties": {
                "view": {
                    "type": "string",
                    "enum": ["overview", "station", "top_stations"],
                    "description": "Which saved forecast view to retrieve.",
                },
                "station_id": {
                    "type": "string",
                    "description": "Exact station identifier from the saved forecast; required for station view.",
                },
                "forecast_timestamp": {
                    "type": "string",
                    "description": "Optional exact timezone-aware ISO timestamp filter; no other time is generated.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 10,
                    "description": "Maximum number of station/route series to return (1–10).",
                },
            },
            "additionalProperties": False,
        },
    }
