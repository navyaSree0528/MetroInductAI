"""Cooperative MAPPO actors, centralized critic, rollout update, and safe checkpoints."""

from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
import json
import math
from pathlib import Path
from typing import Any, Mapping

try:
    import torch
    from torch import Tensor, nn
    from torch.distributions import Categorical
except ImportError as error:  # pragma: no cover - exercised when optional extra is absent
    raise ImportError('MAPPO requires the optional dependencies: pip install -e ".[marl,dev]"') from error

from metroinduct_ml.marl.checkpoints import CheckpointStore
from metroinduct_ml.marl.configuration import (
    MAPPOHyperparameters,
    MarlRunConfiguration,
    OBSERVATION_NORMALIZATION_VERSION,
    OBSERVATION_SCHEMA_VERSION,
    POLICY_ARCHITECTURE_VERSION,
    POLICY_CONTRACT_VERSION,
    REWARD_FUNCTION_VERSION,
    CREDIT_ASSIGNMENT_VERSION,
)
from metroinduct_ml.marl.scenarios import apply_fleet_profile
from metroinduct_ml.marl.episode import CooperativeEpisodeRunner, EpisodeResult, PolicyPair

TRAIN_ID_BUCKETS = 16
TRAIN_TYPE_BUCKETS = 8
SERVICE_ACTIONS = ("KEEP_REQUIREMENT", "REQUEST_ONE_FEWER", "REQUEST_ONE_MORE")

DEMAND_MEASURES = ("PASSENGERS_PER_TRAIN_LOAD_WINDOW", "HOURLY_STATION_ENTRIES", "HOURLY_ROUTE_ENTRIES",
                   "HOURLY_SYSTEM_ENTRIES", "UNKNOWN")
DEMAND_PROVENANCE = ("SYNTHETIC", "HISTORICAL", "MODEL_GENERATED", "UNKNOWN")
DEMAND_QUALITY = ("NOT_APPLICABLE", "VALID", "NEEDS_REVIEW", "INVALID", "UNKNOWN")
DEMAND_SOURCE_KIND = ("SYNTHETIC_SCENARIO", "XGBOOST_STATION_SERIES", "OTHER")
OPERATIONAL_STATUSES = ("AVAILABLE", "UNAVAILABLE", "MAINTENANCE", "DEPOT_STATIONARY", "DEPLOYED", "STANDBY")
MAINTENANCE_STATUSES = ("OK", "DUE", "OVERDUE", "IN_PROGRESS")
CLEANING_STATUSES = ("CLEAN", "DIRTY", "IN_PROGRESS")
CERTIFICATE_STATUSES = ("VALID", "INVALID", "EXPIRED", "SUSPENDED", "UNKNOWN")
ASSIGNMENT_TYPES = ("DEPLOYMENT", "STANDBY", "MAINTENANCE")
REJECTION_REASON_CODES = (
    "INVALID_OPERATING_PERIOD", "UNKNOWN_OPERATIONAL_STATUS", "UNAVAILABLE", "UNDER_MAINTENANCE",
    "MAINTENANCE_DUE", "MAINTENANCE_OVERDUE", "CRITICAL_MAINTENANCE", "CERTIFICATE_INVALID",
    "CERTIFICATE_EXPIRED", "CERTIFICATE_SUSPENDED", "CERTIFICATE_UNKNOWN",
    "CERTIFICATE_NOT_VALID_FOR_PERIOD", "MILEAGE_LIMIT_NOT_CONFIGURED", "MILEAGE_LIMIT_EXCEEDED",
    "CLEANING_IN_PROGRESS", "CLEANING_REQUIRED", "NOT_OPERATIONALLY_READY",
    "CONFLICTING_SCHEDULE_ASSIGNMENT", "ACTIVE_RESTRICTION", "NOT_STANDBY_ELIGIBLE",
)

SERVICE_STATE_FEATURE_NAMES = (
    "demand_ratio_bounded", "demand_value_valid", "demand_value_missing", "demand_value_invalid",
    *(f"demand_measure_{item.lower()}" for item in (*DEMAND_MEASURES, "OTHER", "MISSING")),
    *(f"demand_provenance_{item.lower()}" for item in (*DEMAND_PROVENANCE, "OTHER", "MISSING")),
    *(f"demand_quality_{item.lower()}" for item in (*DEMAND_QUALITY, "OTHER", "MISSING")),
    *(f"demand_source_{item.lower()}" for item in (*DEMAND_SOURCE_KIND, "OTHER", "MISSING")),
    "demand_compatible_true", "demand_compatible_false", "demand_compatible_missing", "demand_compatible_invalid",
    "hour_sin", "hour_cos", "hour_missing", "hour_invalid",
    *(f"weekday_{index}" for index in range(7)), "weekday_missing", "weekday_invalid",
    "scenario_baseline", "scenario_surge", "scenario_other", "scenario_missing",
    "required_deployment_fraction", "required_deployment_over_capacity",
    "required_standby_fraction", "required_standby_over_capacity", "effective_capacity_to_nominal_ratio",
    "nominal_capacity_valid", "nominal_capacity_missing", "nominal_capacity_invalid",
    "comfort_factor_value", "comfort_factor_valid", "comfort_factor_missing", "comfort_factor_invalid",
    "total_fleet_fraction", "eligible_deployment_fraction", "eligible_standby_fraction",
    "unavailable_fleet_fraction", "maintenance_due_fleet_fraction", "restricted_fleet_fraction",
    "unverified_fleet_fraction", "ineligible_fleet_fraction", "remaining_deployment_capacity_fraction",
    "previous_assignment_available", "previous_coverage_ratio", "previous_coverage_valid",
    "previous_coverage_missing", "previous_coverage_invalid",
    *(f"previous_{name}_{suffix}" for name in ("deployment", "standby", "deployment_shortage", "standby_shortage", "maintenance")
      for suffix in ("fraction", "valid", "missing", "invalid")),
)
FLEET_STATE_FEATURE_NAMES = (
    "hour_sin", "hour_cos", "hour_missing", "hour_invalid",
    *(f"weekday_{index}" for index in range(7)), "weekday_missing", "weekday_invalid",
    "scenario_baseline", "scenario_surge", "scenario_other", "scenario_missing",
    "phase_deployment", "phase_standby", "phase_missing", "phase_other",
    "service_action_keep", "service_action_fewer", "service_action_more", "service_action_other", "service_action_missing",
    "baseline_deployment_fraction", "requested_deployment_fraction", "deployment_request_over_capacity",
    "requested_standby_fraction", "standby_request_over_capacity",
    "eligible_deployment_fraction", "eligible_standby_fraction",
    "selected_deployment_fraction", "selected_standby_fraction",
    "remaining_deployment_fraction", "remaining_standby_fraction", "remaining_total_fleet_fraction",
    "legal_candidate_fraction", "deployment_feasibility_shortage_fraction", "standby_feasibility_shortage_fraction",
    "service_request_clamped", "maximum_capacity_valid",
)
CANDIDATE_STATE_FEATURE_NAMES = (
    *(f"train_id_bucket_{index}" for index in range(TRAIN_ID_BUCKETS)),
    *(f"train_type_bucket_{index}" for index in range(TRAIN_TYPE_BUCKETS)),
    "mileage_to_configured_limit_bounded", "mileage_valid", "mileage_missing", "mileage_invalid",
    "mileage_limit_configured", "mileage_limit_invalid",
    *(f"operational_status_{item.lower()}" for item in (*OPERATIONAL_STATUSES, "MISSING", "OTHER")),
    "operational_readiness_true", "operational_readiness_false", "operational_readiness_missing", "operational_readiness_invalid",
    *(f"maintenance_status_{item.lower()}" for item in (*MAINTENANCE_STATUSES, "MISSING", "OTHER")),
    *(f"cleaning_status_{item.lower()}" for item in (*CLEANING_STATUSES, "MISSING", "OTHER")),
    *(f"certificate_status_{item.lower()}" for item in (*CERTIFICATE_STATUSES, "MISSING", "OTHER")),
    "eligible_deployment", "eligible_standby", "selected_deployment", "selected_standby", "legal_in_current_phase",
    "eligibility_record_available", "active_restriction", "critical_maintenance_restriction",
    "assignment_none", *(f"assignment_{item.lower()}" for item in ASSIGNMENT_TYPES),
    "assignment_other", "assignment_invalid",
    *(f"eligibility_reason_{item.lower()}" for item in REJECTION_REASON_CODES), "eligibility_reason_other",
)

SERVICE_STATE_SIZE = len(SERVICE_STATE_FEATURE_NAMES)
FLEET_STATE_SIZE = len(FLEET_STATE_FEATURE_NAMES)
CANDIDATE_STATE_SIZE = len(CANDIDATE_STATE_FEATURE_NAMES)
CRITIC_STATE_SIZE = SERVICE_STATE_SIZE + FLEET_STATE_SIZE + (2 * CANDIDATE_STATE_SIZE) + 1
# Compatibility name retained for tools that inspected the previous Service actor dimension.
GLOBAL_STATE_SIZE = SERVICE_STATE_SIZE


def service_action_mask(observation: Mapping[str, Any]) -> list[bool]:
    """Return legal Service actions for the bounded deployment requirement."""
    baseline = observation.get("baselineRequirement")
    if not isinstance(baseline, Mapping):
        raise ValueError("Service observation is missing its baseline requirement.")
    required = baseline.get("requiredDeploymentTrains")
    maximum = observation.get("maximumDeploymentRequest")
    if (isinstance(required, bool) or not isinstance(required, int) or required < 0
            or isinstance(maximum, bool) or not isinstance(maximum, int) or maximum < 0):
        raise ValueError("Service requirement bounds must be non-negative integers.")
    bounded_requirement = min(required, maximum)
    fewer_result = max(0, min(maximum, required - 1))
    more_result = max(0, min(maximum, required + 1))
    return [True, fewer_result != bounded_requirement, more_result != bounded_requirement]


def _finite_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _required_count(value: Any, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"MAPPO observation field {name} must be a non-negative integer.")
    return value


def _count_fraction(value: int, maximum: int) -> tuple[float, float]:
    if maximum <= 0:
        raise ValueError("MAPPO count normalization requires a positive maximum.")
    return min(1.0, value / maximum), float(value > maximum)


def _optional_number(value: Any) -> tuple[float, float, float, float]:
    """Value and explicit valid/missing/invalid indicators, using fixed non-learned scaling."""
    if value is None:
        return 0.0, 0.0, 1.0, 0.0
    if not _finite_number(value) or value < 0:
        return 0.0, 0.0, 0.0, 1.0
    return float(value), 1.0, 0.0, 0.0


def _one_hot(value: Any, categories: tuple[str, ...]) -> list[float]:
    if value is None:
        selected = "MISSING"
    elif not isinstance(value, str) or value not in categories:
        selected = "OTHER"
    else:
        selected = value
    return [float(selected == category) for category in (*categories, "OTHER", "MISSING")]


def _bool_category(value: Any) -> list[float]:
    return [float(value is True), float(value is False), float(value is None),
            float(value is not True and value is not False and value is not None)]


def _period_features(period: Mapping[str, Any]) -> list[float]:
    hour = period.get("hour")
    if hour is None:
        hour_features = [0.0, 0.0, 1.0, 0.0]
    elif isinstance(hour, int) and not isinstance(hour, bool) and 0 <= hour <= 23:
        angle = 2.0 * math.pi * hour / 24.0
        hour_features = [math.sin(angle), math.cos(angle), 0.0, 0.0]
    else:
        hour_features = [0.0, 0.0, 0.0, 1.0]
    weekday = [0.0] * 9
    raw_date = period.get("operatingDate")
    if raw_date is None:
        weekday[-2] = 1.0
    elif isinstance(raw_date, str):
        try:
            from datetime import date
            weekday[date.fromisoformat(raw_date).weekday()] = 1.0
        except ValueError:
            weekday[-1] = 1.0
    else:
        weekday[-1] = 1.0
    return hour_features + weekday


def _scenario_features(value: Any) -> list[float]:
    if value is None:
        return [0.0, 0.0, 0.0, 1.0]
    if value == "BASELINE":
        return [1.0, 0.0, 0.0, 0.0]
    if value == "SURGE":
        return [0.0, 1.0, 0.0, 0.0]
    return [0.0, 0.0, 1.0, 0.0]


def _service_parts(service: Mapping[str, Any]) -> tuple[Mapping[str, Any], Mapping[str, Any], int, float]:
    demand = service.get("demand")
    baseline = service.get("baselineRequirement")
    if not isinstance(demand, Mapping) or not isinstance(baseline, Mapping):
        raise ValueError("MAPPO observation is missing demand or baseline requirement fields.")
    maximum = _required_count(service.get("maximumDeploymentRequest"), "maximumDeploymentRequest")
    capacity = baseline.get("effectivePassengerCapacityPerTrain")
    if maximum <= 0 or not _finite_number(capacity) or capacity <= 0:
        raise ValueError("MAPPO observation requires positive request and effective capacity bounds.")
    _required_count(baseline.get("requiredDeploymentTrains"), "requiredDeploymentTrains")
    _required_count(baseline.get("configuredStandbyTrains"), "configuredStandbyTrains")
    return demand, baseline, maximum, float(capacity)


def encode_service_state(service: Mapping[str, Any]) -> list[float]:
    demand, baseline, maximum, capacity = _service_parts(service)
    demand_value, demand_valid, demand_missing, demand_invalid = _optional_number(demand.get("predictedDemand"))
    ratio = demand_value / capacity if demand_valid else 0.0
    total = _required_count(service.get("totalFleetCount"), "totalFleetCount")
    eligible_deployment = _required_count(service.get("eligibleDeploymentCandidateCount"), "eligibleDeploymentCandidateCount")
    eligible_standby = _required_count(service.get("eligibleStandbyCandidateCount"), "eligibleStandbyCandidateCount")
    unavailable = _required_count(service.get("unavailableTrainCount"), "unavailableTrainCount")
    maintenance_due = _required_count(service.get("maintenanceDueTrainCount"), "maintenanceDueTrainCount")
    restricted = _required_count(service.get("restrictedTrainCount"), "restrictedTrainCount")
    unverified = _required_count(service.get("unverifiedTrainCount"), "unverifiedTrainCount")
    required = int(baseline["requiredDeploymentTrains"])
    standby = int(baseline["configuredStandbyTrains"])
    required_fraction, required_over = _count_fraction(required, maximum)
    standby_fraction, standby_over = _count_fraction(standby, maximum)
    nominal = service.get("nominalPassengerCapacityPerTrain")
    effective_ratio = float(capacity / nominal) if _finite_number(nominal) and nominal > 0 else 0.0
    if nominal is None:
        nominal_features = [0.0, 1.0, 0.0]
    elif _finite_number(nominal) and nominal > 0:
        nominal_features = [1.0, 0.0, 0.0]
    else:
        nominal_features = [0.0, 0.0, 1.0]
    comfort = service.get("comfortFactor")
    if comfort is None:
        comfort_features = [0.0, 0.0, 1.0, 0.0]
    elif _finite_number(comfort) and comfort >= 0:
        comfort_features = [float(comfort), 1.0, 0.0, 0.0]
    else:
        comfort_features = [0.0, 0.0, 0.0, 1.0]
    previous = service.get("previousAssignments")
    if previous is not None and not isinstance(previous, Mapping):
        raise ValueError("MAPPO previousAssignments must be an object or null.")
    previous_available = isinstance(previous, Mapping)
    if previous_available:
        coverage = previous.get("demandCoverageRatio")
        if coverage is None:
            coverage_features = [0.0, 0.0, 1.0, 0.0]
        elif _finite_number(coverage) and 0 <= coverage <= 1:
            coverage_features = [float(coverage), 1.0, 0.0, 0.0]
        else:
            coverage_features = [0.0, 0.0, 0.0, 1.0]
        prior_features: list[float] = []
        for field in ("deployedTrainIds", "standbyTrainIds", "deploymentShortage", "standbyShortage", "maintenanceTrainIds"):
            value = previous.get(field)
            if field.endswith("TrainIds"):
                if value is None:
                    prior_features += [0.0, 0.0, 1.0, 0.0]
                elif isinstance(value, list):
                    prior_features += [min(1.0, len(value) / maximum), 1.0, 0.0, 0.0]
                else:
                    prior_features += [0.0, 0.0, 0.0, 1.0]
            else:
                numeric, valid, missing, invalid = _optional_number(value)
                prior_features += [min(1.0, numeric / maximum) if valid else 0.0, valid, missing, invalid]
    else:
        coverage_features = [0.0, 0.0, 1.0, 0.0]
        prior_features = [0.0, 0.0, 1.0, 0.0] * 5
    period = service.get("operatingPeriod")
    if not isinstance(period, Mapping):
        raise ValueError("MAPPO Service observation requires an operatingPeriod object.")
    values = [ratio / (1.0 + ratio) if demand_valid else 0.0, demand_valid, demand_missing, demand_invalid]
    values += _one_hot(demand.get("demandMeasure"), DEMAND_MEASURES)
    values += _one_hot(demand.get("provenance"), DEMAND_PROVENANCE)
    values += _one_hot(demand.get("qualityStatus"), DEMAND_QUALITY)
    values += _one_hot(demand.get("sourceKind"), DEMAND_SOURCE_KIND)
    values += _bool_category(demand.get("compatibleWithTrainPlanning"))
    values += _period_features(period) + _scenario_features(service.get("scenario"))
    values += [required_fraction, required_over, standby_fraction, standby_over, effective_ratio,
               *nominal_features, *comfort_features]
    values += [min(1.0, value / maximum) for value in (
        total, eligible_deployment, eligible_standby, unavailable, maintenance_due, restricted, unverified,
        max(0, total - eligible_deployment), max(0, maximum - min(required, maximum)),
    )]
    values += [float(previous_available), *coverage_features, *prior_features]
    if len(values) != SERVICE_STATE_SIZE or any(not math.isfinite(value) for value in values):
        raise ValueError(f"MAPPO Service state is malformed: got {len(values)}, expected {SERVICE_STATE_SIZE}.")
    return [float(value) for value in values]


def _stable_bucket(value: Any, bucket_count: int) -> list[float]:
    if value is None:
        return [0.0] * bucket_count
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Train identifiers and types must be non-empty strings or null.")
    bucket = int.from_bytes(sha256(value.encode("utf-8")).digest()[:4], "big") % bucket_count
    return [float(index == bucket) for index in range(bucket_count)]


def encode_candidate(candidate: Mapping[str, Any]) -> list[float]:
    mileage_status = candidate.get("mileageValueStatus")
    limit_status = candidate.get("mileageLimitStatus")
    if mileage_status not in {"VALID", "MISSING", "INVALID"} or limit_status not in {"VALID", "MISSING", "INVALID"}:
        raise ValueError("Candidate mileage values require explicit validity statuses.")
    mileage, limit = candidate.get("mileageKm"), candidate.get("mileageLimitKm")
    if mileage_status == "VALID" and (not _finite_number(mileage) or mileage < 0):
        raise ValueError("Candidate mileage marked valid must be a finite non-negative number.")
    if mileage_status != "VALID" and mileage is not None:
        raise ValueError("Candidate mileage must be null unless marked valid.")
    if limit_status == "VALID" and (not _finite_number(limit) or limit <= 0):
        raise ValueError("Candidate mileage limit marked valid must be positive and finite.")
    if limit_status != "VALID" and limit is not None:
        raise ValueError("Candidate mileage limit must be null unless marked valid.")
    relative = float(mileage) / float(limit) if mileage_status == "VALID" and limit_status == "VALID" else None
    bounded_relative = relative / (1.0 + relative) if relative is not None else 0.0
    assignment = candidate.get("currentAssignment")
    assignment_valid = assignment is None or isinstance(assignment, Mapping)
    assignment_type = assignment.get("assignmentType") if isinstance(assignment, Mapping) else None
    reason_codes = candidate.get("eligibilityReasonCodes")
    if not isinstance(reason_codes, list) or any(not isinstance(code, str) for code in reason_codes):
        raise ValueError("Candidate eligibilityReasonCodes must be a string array.")
    reasons = set(reason_codes)
    values = _stable_bucket(candidate.get("trainId"), TRAIN_ID_BUCKETS)
    values += _stable_bucket(candidate.get("trainType"), TRAIN_TYPE_BUCKETS)
    values += [bounded_relative, float(mileage_status == "VALID"), float(mileage_status == "MISSING"),
               float(mileage_status == "INVALID"), float(limit_status == "VALID"), float(limit_status == "INVALID")]
    values += _one_hot(candidate.get("operationalStatus"), OPERATIONAL_STATUSES)
    values += _bool_category(candidate.get("operationalReadiness"))
    values += _one_hot(candidate.get("maintenanceStatus"), MAINTENANCE_STATUSES)
    values += _one_hot(candidate.get("cleaningStatus"), CLEANING_STATUSES)
    values += _one_hot(candidate.get("certificateStatus"), CERTIFICATE_STATUSES)
    values += [float(candidate.get(key) is True) for key in
               ("eligibleForDeployment", "eligibleForStandby", "selectedForDeployment", "selectedForStandby",
                "legalForCurrentPhase", "eligibilityDataAvailable", "activeRestriction", "criticalMaintenanceRestriction")]
    values += [float(assignment is None), *[float(assignment_type == item) for item in ASSIGNMENT_TYPES],
               float(assignment_valid and assignment is not None and assignment_type not in ASSIGNMENT_TYPES),
               float(not assignment_valid)]
    values += [float(code in reasons) for code in REJECTION_REASON_CODES]
    values += [float(bool(reasons - set(REJECTION_REASON_CODES)))]
    if len(values) != CANDIDATE_STATE_SIZE or any(not math.isfinite(value) for value in values):
        raise ValueError(f"MAPPO candidate state is malformed: got {len(values)}, expected {CANDIDATE_STATE_SIZE}.")
    return [float(value) for value in values]


def encode_fleet_state(service: Mapping[str, Any], fleet: Mapping[str, Any] | None) -> list[float]:
    _demand, baseline, maximum, _capacity = _service_parts(service)
    period = service.get("operatingPeriod")
    if not isinstance(period, Mapping):
        raise ValueError("MAPPO Fleet state requires the shared operating period.")
    base_required = int(baseline["requiredDeploymentTrains"])
    base_standby = int(baseline["configuredStandbyTrains"])
    if fleet is None:
        phase = [0.0, 0.0, 1.0, 0.0]
        action = [0.0, 0.0, 0.0, 0.0, 1.0]
        requested = base_required
        requested_standby = base_standby
        eligible_deployment = _required_count(service.get("eligibleDeploymentCandidateCount"), "eligibleDeploymentCandidateCount")
        eligible_standby = _required_count(service.get("eligibleStandbyCandidateCount"), "eligibleStandbyCandidateCount")
        selected_deployment = selected_standby = legal_count = dep_short = standby_short = 0
        clamped = False
    else:
        phase_value = fleet.get("phase")
        phase_is_valid = isinstance(phase_value, str) and phase_value in {"DEPLOYMENT", "STANDBY"}
        phase = [float(phase_value == "DEPLOYMENT"), float(phase_value == "STANDBY"),
                 float(phase_value is None), float(phase_value is not None and not phase_is_valid)]
        action = _one_hot(fleet.get("serviceAction"), SERVICE_ACTIONS)
        requested = _required_count(fleet.get("requestedDeploymentTrainCount"), "requestedDeploymentTrainCount")
        requested_standby = _required_count(fleet.get("requestedStandbyCount"), "requestedStandbyCount")
        selected_deployment = len(fleet.get("selectedDeploymentTrainIds", []))
        selected_standby = len(fleet.get("selectedStandbyTrainIds", []))
        dep_ids, standby_ids, legal_ids = (fleet.get(key) for key in
                                           ("eligibleDeploymentCandidateIds", "eligibleStandbyCandidateIds", "legalTrainIds"))
        if not all(isinstance(items, list) for items in (dep_ids, standby_ids, legal_ids)):
            raise ValueError("MAPPO Fleet observation candidate IDs must be arrays.")
        eligible_deployment, eligible_standby, legal_count = len(dep_ids), len(standby_ids), len(legal_ids)
        feasibility = fleet.get("feasibilityResponse")
        result = feasibility.get("result") if isinstance(feasibility, Mapping) else None
        dep_short = result.get("deploymentShortage", 0) if isinstance(result, Mapping) else 0
        standby_short = result.get("standbyShortage", 0) if isinstance(result, Mapping) else 0
        dep_short = _required_count(dep_short, "deploymentFeasibilityShortage")
        standby_short = _required_count(standby_short, "standbyFeasibilityShortage")
        request = fleet.get("serviceRequest")
        warnings = request.get("warnings", []) if isinstance(request, Mapping) else []
        clamped = isinstance(warnings, list) and any(isinstance(item, Mapping) and item.get("code") == "REQUEST_CLAMPED" for item in warnings)
    selected_total = selected_deployment + selected_standby
    values = _period_features(period) + _scenario_features(service.get("scenario")) + phase + action
    values += [_count_fraction(base_required, maximum)[0], _count_fraction(requested, maximum)[0], float(requested > maximum),
               _count_fraction(requested_standby, maximum)[0], float(requested_standby > maximum),
               _count_fraction(eligible_deployment, maximum)[0], _count_fraction(eligible_standby, maximum)[0],
               _count_fraction(selected_deployment, maximum)[0], _count_fraction(selected_standby, maximum)[0],
               _count_fraction(max(0, requested - selected_deployment), maximum)[0],
               _count_fraction(max(0, requested_standby - selected_standby), maximum)[0],
               _count_fraction(max(0, maximum - selected_total), maximum)[0],
               _count_fraction(legal_count, maximum)[0], _count_fraction(dep_short, maximum)[0],
               _count_fraction(standby_short, maximum)[0], float(clamped), 1.0]
    if len(values) != FLEET_STATE_SIZE or any(not math.isfinite(value) for value in values):
        raise ValueError(f"MAPPO Fleet state is malformed: got {len(values)}, expected {FLEET_STATE_SIZE}.")
    return [float(value) for value in values]


def encode_critic_state(service: Mapping[str, Any], fleet: Mapping[str, Any] | None) -> list[float]:
    service_state = encode_service_state(service)
    fleet_state = encode_fleet_state(service, fleet)
    candidates = fleet.get("candidates", []) if isinstance(fleet, Mapping) else []
    if not isinstance(candidates, list):
        raise ValueError("MAPPO critic candidate context must be an array.")
    rows = [encode_candidate(candidate) for candidate in candidates]
    if rows:
        mean_features = [sum(row[index] for row in rows) / len(rows) for index in range(CANDIDATE_STATE_SIZE)]
        maximum_features = [max(row[index] for row in rows) for index in range(CANDIDATE_STATE_SIZE)]
    else:
        mean_features = [0.0] * CANDIDATE_STATE_SIZE
        maximum_features = [0.0] * CANDIDATE_STATE_SIZE
    capacity = _required_count(service.get("maximumDeploymentRequest"), "maximumDeploymentRequest")
    result = service_state + fleet_state + mean_features + maximum_features + [min(1.0, len(rows) / max(1, capacity))]
    if len(result) != CRITIC_STATE_SIZE or any(not math.isfinite(value) for value in result):
        raise ValueError(f"MAPPO centralized critic state is malformed: got {len(result)}, expected {CRITIC_STATE_SIZE}.")
    return [float(value) for value in result]


class ServiceActor(nn.Module):
    def __init__(self, hidden_size: int = 64) -> None:
        super().__init__()
        self.network = nn.Sequential(nn.Linear(GLOBAL_STATE_SIZE, hidden_size), nn.Tanh(),
                                     nn.Linear(hidden_size, hidden_size), nn.Tanh(), nn.Linear(hidden_size, len(SERVICE_ACTIONS)))

    def forward(self, state: Tensor) -> Tensor:
        return self.network(state)


class FleetActor(nn.Module):
    """Candidate scorer plus a distinct STOP logit; candidate outputs follow the legal mask order."""

    def __init__(self, hidden_size: int = 64) -> None:
        super().__init__()
        self.candidate_scorer = nn.Sequential(nn.Linear(FLEET_STATE_SIZE + CANDIDATE_STATE_SIZE, hidden_size),
                                              nn.Tanh(), nn.Linear(hidden_size, 1))
        self.stop_scorer = nn.Sequential(nn.Linear(FLEET_STATE_SIZE, hidden_size), nn.Tanh(), nn.Linear(hidden_size, 1))

    def forward(self, state: Tensor, candidates: Tensor, action_mask: Tensor) -> Tensor:
        if candidates.ndim != 2 or candidates.shape[1] != CANDIDATE_STATE_SIZE:
            raise ValueError("Fleet candidate feature matrix has an incompatible shape.")
        expanded = state.unsqueeze(0).expand(candidates.shape[0], -1)
        candidate_logits = self.candidate_scorer(torch.cat((expanded, candidates), dim=1)).squeeze(-1)
        logits = torch.cat((candidate_logits, self.stop_scorer(state).reshape(1)))
        if action_mask.ndim != 1 or action_mask.shape[0] != logits.shape[0] or not bool(action_mask[-1]):
            raise ValueError("Fleet action mask must match candidate actions and keep STOP available.")
        return logits.masked_fill(~action_mask.bool(), torch.finfo(logits.dtype).min)


class CentralizedCritic(nn.Module):
    def __init__(self, hidden_size: int = 64) -> None:
        super().__init__()
        self.encoder = nn.Sequential(nn.Linear(CRITIC_STATE_SIZE, hidden_size), nn.Tanh(),
                                     nn.Linear(hidden_size, hidden_size), nn.Tanh())
        self.service_value = nn.Linear(hidden_size, 1)
        self.fleet_value = nn.Linear(hidden_size, 1)

    def forward(self, state: Tensor) -> Tensor:
        encoded = self.encoder(state)
        return torch.stack((self.service_value(encoded).squeeze(-1), self.fleet_value(encoded).squeeze(-1)), dim=-1)


class MAPPONetworks:
    def __init__(self, seed: int, hidden_size: int = 64) -> None:
        torch.manual_seed(seed)
        self.service_actor = ServiceActor(hidden_size)
        self.fleet_actor = FleetActor(hidden_size)
        self.critic = CentralizedCritic(hidden_size)

    def export_policy_state(self) -> dict[str, Any]:
        return {name: {key: value.detach().cpu().tolist() for key, value in module.state_dict().items()}
                for name, module in (("service_actor", self.service_actor), ("fleet_actor", self.fleet_actor), ("critic", self.critic))}

    def import_policy_state(self, state: Mapping[str, Any]) -> None:
        expected = {"service_actor": self.service_actor, "fleet_actor": self.fleet_actor, "critic": self.critic}
        if set(state) != set(expected):
            raise ValueError(f"Checkpoint actor/critic contract does not match {POLICY_ARCHITECTURE_VERSION}.")
        converted: dict[str, dict[str, Tensor]] = {}
        for name, module in expected.items():
            raw = state.get(name)
            if not isinstance(raw, Mapping) or set(raw) != set(module.state_dict()):
                raise ValueError(f"Checkpoint tensor names do not match {name}.")
            converted[name] = {}
            for key, template in module.state_dict().items():
                tensor = torch.as_tensor(raw[key], dtype=template.dtype)
                if tensor.shape != template.shape or not bool(torch.isfinite(tensor).all()):
                    raise ValueError(f"Checkpoint tensor shape or values do not match {name}.{key}.")
                converted[name][key] = tensor
        for name, module in expected.items():
            module.load_state_dict(converted[name], strict=True)


class MAPPOPolicyPair:
    """Stochastic training or deterministic inference adapters for separate Service/Fleet actors."""

    def __init__(self, networks: MAPPONetworks, *, deterministic: bool = False) -> None:
        self.networks = networks
        self.deterministic = deterministic
        self.last_decision: dict[str, Any] | None = None
        self._service_observation: Mapping[str, Any] | None = None
        self._service_trace: dict[str, Any] | None = None

    def select_service_action(self, observation: Mapping[str, Any]) -> str:
        state = torch.tensor(encode_service_state(observation), dtype=torch.float32)
        critic_state = encode_critic_state(observation, None)
        critic_values = self.networks.critic(torch.tensor(critic_state, dtype=torch.float32)).detach()
        action_mask = torch.tensor(service_action_mask(observation), dtype=torch.bool)
        logits = self.networks.service_actor(state).masked_fill(~action_mask, -torch.inf)
        distribution = Categorical(logits=logits)
        action_index = int(torch.argmax(distribution.logits).item()) if self.deterministic else int(distribution.sample().item())
        self._service_observation = observation
        self._service_trace = {
            "agent": "SERVICE", "actor_state": state.tolist(), "critic_state": critic_state,
            "service_value": float(critic_values[0].item()), "action_index": action_index,
            "action_mask": action_mask.tolist(), "action_probabilities": distribution.probs.tolist(),
            "old_log_probability": float(distribution.log_prob(torch.tensor(action_index)).item()),
        }
        self.last_decision = self._service_trace
        return SERVICE_ACTIONS[action_index]

    def select_fleet_action(self, observation: Mapping[str, Any]) -> str | None:
        if self._service_observation is None:
            raise ValueError("Fleet inference requires the Service observation for the current period.")
        legal_ids = observation.get("legalTrainIds")
        candidates = observation.get("candidates")
        if not isinstance(legal_ids, list) or not isinstance(candidates, list):
            raise ValueError("Fleet observation is missing candidate/action-mask arrays.")
        candidate_ids = [candidate.get("trainId") for candidate in candidates if isinstance(candidate, Mapping)]
        if (len(candidate_ids) != len(candidates) or any(not isinstance(item, str) for item in candidate_ids)
                or len(set(candidate_ids)) != len(candidate_ids) or not set(legal_ids) <= set(candidate_ids)):
            raise ValueError("Fleet legal action mask must be a unique subset of all observed candidates.")
        state = torch.tensor(encode_fleet_state(self._service_observation, observation), dtype=torch.float32)
        critic_state = encode_critic_state(self._service_observation, observation)
        critic_values = self.networks.critic(torch.tensor(critic_state, dtype=torch.float32)).detach()
        candidate_features = torch.tensor([encode_candidate(candidate) for candidate in candidates], dtype=torch.float32).reshape(-1, CANDIDATE_STATE_SIZE)
        mask = torch.tensor([candidate["trainId"] in legal_ids for candidate in candidates] + [True], dtype=torch.bool)
        distribution = Categorical(logits=self.networks.fleet_actor(state, candidate_features, mask))
        action_index = int(torch.argmax(distribution.logits).item()) if self.deterministic else int(distribution.sample().item())
        selected = None if action_index == len(candidates) else candidates[action_index]["trainId"]
        self.last_decision = {
            "agent": "FLEET", "actor_state": state.tolist(), "critic_state": critic_state,
            "value": float(critic_values[1].item()), "candidate_features": candidate_features.tolist(),
            "action_mask": mask.tolist(), "action_labels": candidate_ids + ["STOP"],
            "action_probabilities": distribution.probs.tolist(), "action_index": action_index,
            "old_log_probability": float(distribution.log_prob(torch.tensor(action_index)).item()),
        }
        return selected


class MAPPOServicePolicy:
    def __init__(self, pair: MAPPOPolicyPair) -> None:
        self.pair = pair

    @property
    def last_decision(self) -> dict[str, Any] | None:
        return self.pair._service_trace

    def select_action(self, observation: Mapping[str, Any]) -> str:
        return self.pair.select_service_action(observation)


class MAPPOFleetPolicy:
    def __init__(self, pair: MAPPOPolicyPair) -> None:
        self.pair = pair

    @property
    def last_decision(self) -> dict[str, Any] | None:
        return self.pair.last_decision

    def select_action(self, observation: Mapping[str, Any]) -> str | None:
        return self.pair.select_fleet_action(observation)


@dataclass(frozen=True)
class MAPPOPolicies:
    service: MAPPOServicePolicy
    fleet: MAPPOFleetPolicy


def make_mappo_policies(networks: MAPPONetworks, *, deterministic: bool = False) -> MAPPOPolicies:
    pair = MAPPOPolicyPair(networks, deterministic=deterministic)
    return MAPPOPolicies(MAPPOServicePolicy(pair), MAPPOFleetPolicy(pair))


@dataclass(frozen=True)
class MAPPOUpdateMetrics:
    service_actor_loss: float
    fleet_actor_loss: float
    centralized_critic_loss: float
    mean_policy_entropy: float
    service_decision_count: int
    fleet_decision_count: int
    service_advantage_mean: float
    service_advantage_standard_deviation: float
    fleet_advantage_mean: float
    fleet_advantage_standard_deviation: float
    fleet_marginal_contribution_mean: float | None
    parameter_delta_l2: float
    approximate_kl: float
    clip_fraction: float
    explained_variance_service: float | None
    explained_variance_fleet: float | None
    value_prediction_mae: float
    mean_preclip_gradient_norm: float


class MAPPOTrainer:
    def __init__(self, networks: MAPPONetworks, hyperparameters: MAPPOHyperparameters) -> None:
        self.networks = networks
        self.config = hyperparameters
        lr = hyperparameters.learning_rate
        self._service_optimizer = torch.optim.Adam(networks.service_actor.parameters(), lr=lr)
        self._fleet_optimizer = torch.optim.Adam(networks.fleet_actor.parameters(), lr=lr)
        self._critic_optimizer = torch.optim.Adam(networks.critic.parameters(), lr=lr)

    @staticmethod
    def _gae(rewards: list[float], values: list[float], gamma: float, gae_lambda: float) -> tuple[list[float], list[float]]:
        advantages = [0.0] * len(rewards)
        running = 0.0
        for index in range(len(rewards) - 1, -1, -1):
            next_value = values[index + 1] if index + 1 < len(values) else 0.0
            delta = rewards[index] + gamma * next_value - values[index]
            running = delta + gamma * gae_lambda * running
            advantages[index] = running
        return advantages, [advantage + value for advantage, value in zip(advantages, values, strict=True)]

    @staticmethod
    def _snapshot(networks: MAPPONetworks) -> Tensor:
        return torch.cat([parameter.detach().reshape(-1).clone() for module in
                          (networks.service_actor, networks.fleet_actor, networks.critic)
                          for parameter in module.parameters()])

    def update(self, episodes: list[EpisodeResult]) -> MAPPOUpdateMetrics:
        if not episodes:
            raise ValueError("MAPPO update requires at least one collected episode.")
        before = self._snapshot(self.networks)
        service_records: list[tuple[dict[str, Any], float]] = []
        fleet_records: list[tuple[dict[str, Any], float]] = []
        critic_records: list[tuple[list[float], int, float]] = []
        service_advantages_all: list[float] = []
        fleet_advantages_all: list[float] = []
        marginal_differences: list[float] = []

        for episode in episodes:
            periods = episode.periods
            if len(periods) != 24:
                raise ValueError("MAPPO accepts only complete 24-period simulator episodes.")
            service_rewards: list[float] = []
            service_values: list[float] = []
            for period in periods:
                trace = period.service_policy_trace
                if not isinstance(period.service_learning_reward, (float, int)) or not isinstance(trace, dict):
                    raise ValueError("Training requires finite Service learning rewards and a MAPPO Service trace.")
                if trace.get("agent") != "SERVICE" or not isinstance(trace.get("service_value"), (float, int)):
                    raise ValueError("MAPPO Service trace is missing its role-specific centralized critic value.")
                service_rewards.append(float(period.service_learning_reward))
                service_values.append(float(trace["service_value"]))
            service_advantages, service_returns = self._gae(
                service_rewards, service_values, self.config.discount_factor, self.config.gae_lambda,
            )
            for period, advantage, target in zip(periods, service_advantages, service_returns, strict=True):
                service_trace = period.service_policy_trace
                if not isinstance(service_trace, dict):
                    raise ValueError("Service rollout trace is unavailable.")
                service_records.append((service_trace, advantage))
                critic_state = service_trace.get("critic_state")
                if not isinstance(critic_state, list):
                    raise ValueError("Training requires the pre-action centralized state for each Service critic target.")
                critic_records.append((critic_state, 0, target))
                for decision in period.fleet_decisions:
                    fleet_trace = decision.get("policy_trace")
                    if (not isinstance(fleet_trace, dict) or fleet_trace.get("agent") != "FLEET"
                            or not isinstance(decision.get("learning_reward"), (int, float))
                            or not isinstance(fleet_trace.get("value"), (int, float))):
                        raise ValueError("MAPPO training requires policy traces for every Fleet decision.")
                fleet_rewards = [float(decision["learning_reward"]) for decision in period.fleet_decisions]
                fleet_values = [float(decision["policy_trace"]["value"]) for decision in period.fleet_decisions]
                if fleet_rewards:
                    # Fleet decisions form a sequential sub-trajectory within one operating-period allocation.
                    fleet_advantages, fleet_returns = self._gae(
                        fleet_rewards, fleet_values, self.config.discount_factor, self.config.gae_lambda,
                    )
                    for decision, advantage, target in zip(period.fleet_decisions, fleet_advantages, fleet_returns, strict=True):
                        fleet_trace = decision["policy_trace"]
                        fleet_records.append((fleet_trace, advantage))
                        critic_state = fleet_trace.get("critic_state")
                        if not isinstance(critic_state, list):
                            raise ValueError("Fleet critic trace is missing its centralized pre-action state.")
                        critic_records.append((critic_state, 1, target))
                        marginal = decision.get("marginal_shared_reward_difference")
                        if isinstance(marginal, (int, float)) and math.isfinite(marginal):
                            marginal_differences.append(float(marginal))
            service_advantages_all.extend(service_advantages)
            fleet_advantages_all.extend([float(record[1]) for record in fleet_records[-len(period.fleet_decisions):]]
                                        if period.fleet_decisions else [])

        service_tensor = torch.tensor([advantage for _, advantage in service_records], dtype=torch.float32)
        service_normalized = (service_tensor - service_tensor.mean()) / service_tensor.std(unbiased=False).clamp_min(1e-8)
        service_records = [(record, float(service_normalized[index].item()))
                           for index, (record, _) in enumerate(service_records)]
        fleet_tensor = torch.tensor([advantage for _, advantage in fleet_records], dtype=torch.float32)
        fleet_normalized = ((fleet_tensor - fleet_tensor.mean()) / fleet_tensor.std(unbiased=False).clamp_min(1e-8)
                            if fleet_records else fleet_tensor)
        fleet_records = [(record, float(fleet_normalized[index].item()))
                         for index, (record, _) in enumerate(fleet_records)]
        actor_losses: dict[str, list[float]] = {"service": [], "fleet": []}
        entropies: list[float] = []
        actor_diagnostics: dict[str, list[float]] = {"approximate_kl": [], "clip_fraction": [], "gradient_norm": []}
        self._update_actor("service", service_records, actor_losses, entropies, actor_diagnostics)
        self._update_actor("fleet", fleet_records, actor_losses, entropies, actor_diagnostics)
        explained_service, explained_fleet, value_mae = self._critic_diagnostics(critic_records)
        critic_losses = self._update_critic(critic_records)
        delta = float(torch.linalg.vector_norm(self._snapshot(self.networks) - before).item())
        return MAPPOUpdateMetrics(
            service_actor_loss=sum(actor_losses["service"]) / len(actor_losses["service"]) if actor_losses["service"] else 0.0,
            fleet_actor_loss=sum(actor_losses["fleet"]) / len(actor_losses["fleet"]) if actor_losses["fleet"] else 0.0,
            centralized_critic_loss=sum(critic_losses) / len(critic_losses) if critic_losses else 0.0,
            mean_policy_entropy=sum(entropies) / len(entropies) if entropies else 0.0,
            service_decision_count=len(service_records), fleet_decision_count=len(fleet_records),
            service_advantage_mean=(sum(service_advantages_all) / len(service_advantages_all)) if service_advantages_all else 0.0,
            service_advantage_standard_deviation=self._population_standard_deviation(service_advantages_all),
            fleet_advantage_mean=(sum(fleet_advantages_all) / len(fleet_advantages_all)) if fleet_advantages_all else 0.0,
            fleet_advantage_standard_deviation=self._population_standard_deviation(fleet_advantages_all),
            fleet_marginal_contribution_mean=(sum(marginal_differences) / len(marginal_differences)) if marginal_differences else None,
            parameter_delta_l2=delta,
            approximate_kl=(sum(actor_diagnostics["approximate_kl"]) / len(actor_diagnostics["approximate_kl"])
                            if actor_diagnostics["approximate_kl"] else 0.0),
            clip_fraction=(sum(actor_diagnostics["clip_fraction"]) / len(actor_diagnostics["clip_fraction"])
                           if actor_diagnostics["clip_fraction"] else 0.0),
            explained_variance_service=explained_service,
            explained_variance_fleet=explained_fleet,
            value_prediction_mae=value_mae,
            mean_preclip_gradient_norm=(sum(actor_diagnostics["gradient_norm"]) / len(actor_diagnostics["gradient_norm"])
                                        if actor_diagnostics["gradient_norm"] else 0.0),
        )

    @staticmethod
    def _population_standard_deviation(values: list[float]) -> float:
        if not values:
            return 0.0
        mean = sum(values) / len(values)
        return math.sqrt(sum((value - mean) ** 2 for value in values) / len(values))

    def _distribution(self, agent: str, trace: dict[str, Any]) -> Categorical:
        state = torch.tensor(trace["actor_state"], dtype=torch.float32)
        if agent == "SERVICE":
            action_mask = torch.tensor(trace["action_mask"], dtype=torch.bool)
            if action_mask.shape != (len(SERVICE_ACTIONS),) or not bool(action_mask.any()):
                raise ValueError("Service policy trace has an invalid action mask.")
            return Categorical(logits=self.networks.service_actor(state).masked_fill(~action_mask, -torch.inf))
        candidates = torch.tensor(trace["candidate_features"], dtype=torch.float32).reshape(-1, CANDIDATE_STATE_SIZE)
        mask = torch.tensor(trace["action_mask"], dtype=torch.bool)
        return Categorical(logits=self.networks.fleet_actor(state, candidates, mask))

    def _update_actor(self, agent: str, records: list[tuple[dict[str, Any], float]],
                      losses: dict[str, list[float]], entropies: list[float],
                      diagnostics: dict[str, list[float]]) -> None:
        if not records:
            return
        optimizer = self._service_optimizer if agent == "service" else self._fleet_optimizer
        for _ in range(self.config.update_epochs):
            order = torch.randperm(len(records)).tolist()
            for start in range(0, len(order), self.config.minibatch_size):
                batch = [records[index] for index in order[start:start + self.config.minibatch_size]]
                log_probabilities: list[Tensor] = []
                entropy_values: list[Tensor] = []
                old_log_probabilities: list[float] = []
                advantages: list[float] = []
                for trace, advantage in batch:
                    distribution = self._distribution(agent.upper(), trace)
                    action = torch.tensor(int(trace["action_index"]))
                    log_probabilities.append(distribution.log_prob(action))
                    entropy_values.append(distribution.entropy())
                    old_log_probabilities.append(float(trace["old_log_probability"]))
                    advantages.append(advantage)
                log_prob = torch.stack(log_probabilities)
                entropy = torch.stack(entropy_values).mean()
                old_log_prob = torch.tensor(old_log_probabilities, dtype=torch.float32)
                advantage_tensor = torch.tensor(advantages, dtype=torch.float32)
                log_ratio = log_prob - old_log_prob
                ratio = torch.exp(log_ratio)
                clipped = ratio.clamp(1 - self.config.clip_ratio, 1 + self.config.clip_ratio)
                surrogate = torch.minimum(ratio * advantage_tensor, clipped * advantage_tensor)
                loss = -surrogate.mean() - self.config.entropy_coefficient * entropy
                diagnostics["approximate_kl"].append(float((((ratio - 1) - log_ratio).mean()).detach().item()))
                diagnostics["clip_fraction"].append(float(((ratio - 1).abs() > self.config.clip_ratio).float().mean().detach().item()))
                optimizer.zero_grad(set_to_none=True)
                loss.backward()
                module = self.networks.service_actor if agent == "service" else self.networks.fleet_actor
                gradient_norm = nn.utils.clip_grad_norm_(module.parameters(), self.config.max_gradient_norm)
                diagnostics["gradient_norm"].append(float(gradient_norm.detach().item()))
                optimizer.step()
                losses[agent].append(float(loss.detach().item()))
                entropies.append(float(entropy.detach().item()))

    def _critic_diagnostics(self, records: list[tuple[list[float], int, float]]) -> tuple[float | None, float | None, float]:
        if not records:
            return None, None, 0.0
        with torch.no_grad():
            states = torch.tensor([state for state, _, _ in records], dtype=torch.float32)
            heads = torch.tensor([head for _, head, _ in records], dtype=torch.long)
            targets = torch.tensor([target for _, _, target in records], dtype=torch.float32)
            values = self.networks.critic(states)[torch.arange(len(records)), heads]
            mae = float(torch.mean(torch.abs(values - targets)).item())
            results: list[float | None] = []
            for head in (0, 1):
                selected = heads == head
                if not bool(selected.any()):
                    results.append(None)
                    continue
                target = targets[selected]
                residual = target - values[selected]
                variance = torch.var(target, unbiased=False)
                results.append(None if float(variance.item()) <= 1e-12 else
                               float((1 - torch.var(residual, unbiased=False) / variance).item()))
            return results[0], results[1], mae

    def _update_critic(self, records: list[tuple[list[float], int, float]]) -> list[float]:
        losses: list[float] = []
        for _ in range(self.config.update_epochs):
            order = torch.randperm(len(records)).tolist()
            for start in range(0, len(order), self.config.minibatch_size):
                batch = [records[index] for index in order[start:start + self.config.minibatch_size]]
                states = torch.tensor([state for state, _, _ in batch], dtype=torch.float32)
                heads = torch.tensor([head for _, head, _ in batch], dtype=torch.long)
                targets = torch.tensor([target for _, _, target in batch], dtype=torch.float32)
                values = self.networks.critic(states)
                selected_values = values[torch.arange(len(batch)), heads]
                loss = self.config.value_loss_coefficient * nn.functional.mse_loss(selected_values, targets)
                self._critic_optimizer.zero_grad(set_to_none=True)
                loss.backward()
                nn.utils.clip_grad_norm_(self.networks.critic.parameters(), self.config.max_gradient_norm)
                self._critic_optimizer.step()
                losses.append(float(loss.detach().item()))
        return losses


def save_mappo_checkpoint(store: CheckpointStore, *, run_id: str, episode: int, environment_version: str,
                          configuration: Mapping[str, Any], networks: MAPPONetworks) -> Path:
    checkpoint_config = {
        **dict(configuration),
        "observation_schema_version": OBSERVATION_SCHEMA_VERSION,
        "policy_architecture_version": POLICY_ARCHITECTURE_VERSION,
        "observation_normalization_version": OBSERVATION_NORMALIZATION_VERSION,
        "policy_contract_version": POLICY_CONTRACT_VERSION,
        "reward_function_version": REWARD_FUNCTION_VERSION,
        "credit_assignment_version": CREDIT_ASSIGNMENT_VERSION,
    }
    return store.save(run_id=run_id, episode=episode, algorithm="MAPPO", environment_version=environment_version,
                      configuration=checkpoint_config, policy_state=networks.export_policy_state())


def load_mappo_checkpoint(store: CheckpointStore, path: Path, *, expected_environment_version: str,
                          networks: MAPPONetworks) -> dict[str, Any]:
    checkpoint = store.load(path)
    config = checkpoint.get("configuration")
    if checkpoint.get("algorithm") != "MAPPO" or checkpoint.get("environment_version") != expected_environment_version:
        raise ValueError("MAPPO checkpoint algorithm or simulator environment version mismatch.")
    expected_versions = {
        "observation_schema_version": OBSERVATION_SCHEMA_VERSION,
        "policy_architecture_version": POLICY_ARCHITECTURE_VERSION,
        "observation_normalization_version": OBSERVATION_NORMALIZATION_VERSION,
        "policy_contract_version": POLICY_CONTRACT_VERSION,
        "reward_function_version": REWARD_FUNCTION_VERSION,
        "credit_assignment_version": CREDIT_ASSIGNMENT_VERSION,
    }
    if not isinstance(config, dict) or any(config.get(key) != value for key, value in expected_versions.items()):
        raise ValueError("MAPPO checkpoint observation, normalization, architecture, or policy contract is incompatible; retraining is required.")
    state = checkpoint.get("policy_state")
    if not isinstance(state, dict):
        raise ValueError("MAPPO checkpoint has no actor/critic policy state.")
    networks.import_policy_state(state)
    return checkpoint


def train_mappo(environment: Any, run_config: MarlRunConfiguration, episode_template: dict[str, Any],
                *, checkpoint_store: CheckpointStore | None = None) -> tuple[MAPPONetworks, list[dict[str, Any]]]:
    """Run explicit offline simulator rollouts and MAPPO updates; caller supplies offline fixture only."""
    if run_config.algorithm != "MAPPO":
        raise ValueError("This trainer accepts only the configured MAPPO algorithm.")
    networks = MAPPONetworks(run_config.base_seed)
    policies = make_mappo_policies(networks)
    runner = CooperativeEpisodeRunner(environment, PolicyPair(policies.service, policies.fleet))
    trainer = MAPPOTrainer(networks, run_config.hyperparameters)
    rows: list[dict[str, Any]] = []
    best_validation_reward: float | None = None
    best_validation_episode: int | None = None
    template_bytes = json.dumps(episode_template, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    template_hash = sha256(template_bytes).hexdigest()
    for index in range(run_config.episode_count):
        episode_input = apply_fleet_profile(episode_template, run_config.episode_fleet_profile(index))
        episode_input["scenario"] = run_config.episode_scenario(index)
        episode_input["randomSeed"] = run_config.episode_seed(index)
        episode = runner.run(episode_input, run_config.reward_weights)
        if episode.environment_version != run_config.environment_version:
            raise ValueError("Run configuration environment version does not match the TypeScript simulator.")
        update = trainer.update([episode])
        numeric_diagnostics = {
            "service_actor_loss": update.service_actor_loss,
            "fleet_actor_loss": update.fleet_actor_loss,
            "centralized_critic_loss": update.centralized_critic_loss,
            "mean_policy_entropy": update.mean_policy_entropy,
            "approximate_kl": update.approximate_kl,
            "clip_fraction": update.clip_fraction,
            "value_prediction_mae": update.value_prediction_mae,
            "mean_preclip_gradient_norm": update.mean_preclip_gradient_norm,
            "parameter_delta_l2": update.parameter_delta_l2,
        }
        if any(not math.isfinite(value) for value in numeric_diagnostics.values()):
            raise ValueError("MAPPO training produced a non-finite optimization diagnostic; run aborted.")
        stability_warnings: list[str] = []
        if update.approximate_kl > 0.1:
            stability_warnings.append("approximate_kl_above_0.1")
        if update.clip_fraction > 0.5:
            stability_warnings.append("clip_fraction_above_0.5")
        if update.mean_policy_entropy < 0.05:
            stability_warnings.append("policy_entropy_below_0.05")
        if update.parameter_delta_l2 <= 1e-10:
            stability_warnings.append("parameters_did_not_change")
        row = {"episode": index + 1, "seed": episode.seed, "scenario": run_config.episode_scenario(index),
               "fleet_profile": run_config.episode_fleet_profile(index),
               "simulation_id": episode.simulation_id, "episode_template_sha256": template_hash,
               "stability_diagnostic_status": "ALERT" if stability_warnings else "MONITORED",
               "stability_warnings": stability_warnings,
               **episode.metrics, **update.__dict__}
        if run_config.validation_scenarios and run_config.validation_fleet_profiles:
            validation_policies = make_mappo_policies(networks, deterministic=True)
            validation_runner = CooperativeEpisodeRunner(
                environment, PolicyPair(validation_policies.service, validation_policies.fleet),
            )
            validation_rewards: list[float] = []
            validation_cases: list[dict[str, Any]] = []
            case_index = 0
            for scenario in run_config.validation_scenarios:
                for fleet_profile in run_config.validation_fleet_profiles:
                    validation_input = apply_fleet_profile(episode_template, fleet_profile)
                    validation_input.update({
                        "scenario": scenario,
                        "randomSeed": run_config.validation_seed_start + case_index,
                    })
                    validation_cases.append({"scenario": scenario, "fleet_profile": fleet_profile,
                                             "seed": validation_input["randomSeed"]})
                    validation_result = validation_runner.run(validation_input, run_config.reward_weights)
                    reward = validation_result.metrics.get("shared_reward_mean")
                    if isinstance(reward, (int, float)) and math.isfinite(reward):
                        validation_rewards.append(float(reward))
                    case_index += 1
            if not validation_rewards:
                raise ValueError("MAPPO validation cases did not produce a finite shared reward.")
            validation_mean = sum(validation_rewards) / len(validation_rewards)
            is_best = best_validation_reward is None or validation_mean > best_validation_reward
            if is_best:
                best_validation_reward = validation_mean
                best_validation_episode = index + 1
            row.update({"validation_cases": validation_cases,
                        "validation_shared_reward_mean": validation_mean,
                        "validation_shared_reward_min": min(validation_rewards),
                        "validation_shared_reward_max": max(validation_rewards),
                        "best_validation_checkpoint": is_best})
        if checkpoint_store is not None:
            checkpoint_path = save_mappo_checkpoint(
                checkpoint_store, run_id=run_config.run_id, episode=index + 1,
                environment_version=run_config.environment_version,
                configuration={**run_config.to_dict(), "episode_template_sha256": template_hash},
                networks=networks,
            )
            row["checkpoint_path"] = str(checkpoint_path)
        rows.append(row)
    if best_validation_episode is not None:
        for row in rows:
            row["best_validation_episode"] = best_validation_episode
            row["best_validation_reward"] = best_validation_reward
    return networks, rows
