"""Reproducible synthetic stress profiles for offline MAPPO experiments.

Profiles are controlled fixture transformations, not descriptions of real MMTS
operations. They are accepted only for an explicitly synthetic demo fleet.
"""

from __future__ import annotations

from copy import deepcopy
import math
from typing import Any, Literal

FleetProfile = Literal["FULL_FLEET", "REDUCED_FLEET", "MAINTENANCE_STRESS", "HIGH_MAINTENANCE_STRESS"]
FLEET_PROFILES: tuple[FleetProfile, ...] = (
    "FULL_FLEET", "REDUCED_FLEET", "MAINTENANCE_STRESS", "HIGH_MAINTENANCE_STRESS",
)


def apply_fleet_profile(template: dict[str, Any], profile: FleetProfile) -> dict[str, Any]:
    """Return an isolated, deterministic fixture variant without editing input.

    REDUCED_FLEET keeps the first ceil(n/2) records by train ID. MAINTENANCE_STRESS
    marks every fourth sorted fixture record; HIGH_MAINTENANCE_STRESS marks every
    second sorted fixture record as under maintenance.
    These fixed transformations provide reproducible stress cases, not learned
    prevalence estimates or operational assumptions.
    """
    if profile not in FLEET_PROFILES:
        raise ValueError(f"Unsupported synthetic fleet profile: {profile}.")
    result = deepcopy(template)
    fleet = result.get("fleetSnapshot")
    if not isinstance(fleet, list) or not fleet:
        raise ValueError("Fleet profiles require a non-empty offline fleet snapshot.")
    if profile == "FULL_FLEET":
        result["fleetProfile"] = profile
        return result
    if result.get("fleetSource") != "SYNTHETIC_DEMO":
        raise ValueError("Fleet stress profiles require a SYNTHETIC_DEMO fleet snapshot.")
    if any(not isinstance(row, dict) or row.get("dataProvenance") != "SYNTHETIC_DEMO" for row in fleet):
        raise ValueError("Fleet stress profiles require every record to retain SYNTHETIC_DEMO provenance.")
    ordered = sorted(fleet, key=lambda row: str(row.get("trainId", "")))
    if profile == "REDUCED_FLEET":
        result["fleetSnapshot"] = ordered[: math.ceil(len(ordered) / 2)]
    elif profile in {"MAINTENANCE_STRESS", "HIGH_MAINTENANCE_STRESS"}:
        affected = {str(row.get("trainId")) for row in ordered[:: (2 if profile == "HIGH_MAINTENANCE_STRESS" else 4)]}
        for row in result["fleetSnapshot"]:
            if str(row.get("trainId")) in affected:
                row["maintenanceStatus"] = "IN_PROGRESS"
                row["operationalStatus"] = "MAINTENANCE"
                row["operationalReadiness"] = False
    result["fleetProfile"] = profile
    return result
