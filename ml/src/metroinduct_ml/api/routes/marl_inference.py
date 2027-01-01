"""Single-period MAPPO inference against the canonical TypeScript simulator."""

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator

from metroinduct_ml.config import get_settings
from metroinduct_ml.mmts_synthetic.route_load_profile import ASSUMPTION, build_synthetic_od_route_load_profile

router = APIRouter(prefix="/marl", tags=["marl-inference"])


class MarlInferenceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    simulator_version: str = Field(pattern=r"^1\.3\.0$")
    episode_input: dict[str, Any]

    @field_validator("episode_input")
    @classmethod
    def valid_episode_input(cls, value: dict[str, Any]) -> dict[str, Any]:
        if value.get("scenario") not in {"BASELINE", "SURGE"}:
            raise ValueError("A supported synthetic train-load-window scenario is required.")
        if value.get("fleetSource") != "OFFLINE_FIXTURE":
            raise ValueError("MAPPO inference accepts the current application fleet only as an offline simulation fixture.")
        fleet = value.get("fleetSnapshot")
        if not isinstance(fleet, list) or not fleet or len(fleet) > 500:
            raise ValueError("A non-empty current fleet snapshot is required.")
        period = value.get("operatingPeriod")
        if not isinstance(period, dict) or not isinstance(period.get("start"), str) or not isinstance(period.get("end"), str):
            raise ValueError("A selected operating period is required.")
        seed = value.get("randomSeed")
        if type(seed) is not int or seed < 0:
            raise ValueError("A non-negative simulator seed is required.")
        return value


@router.post("/inference")
def infer_mappo(payload: MarlInferenceRequest) -> dict[str, Any]:
    """Produce one simulated MAPPO allocation and never persist or dispatch it."""
    try:
        from metroinduct_ml.marl.inference import run_mappo_period
        period = payload.episode_input["operatingPeriod"]
        profile = build_synthetic_od_route_load_profile(period["operatingDate"], period["hour"])
        override = {
            "datasetId": profile["sourceDatasetId"],
            "sourceReference": f"{profile['sourceDatasetId']}:{profile['sourceSha256']}:{period['operatingDate']}:{period['hour']:02d}",
            "sourceSha256": profile["sourceSha256"],
            "operatingDate": period["operatingDate"],
            "hour": period["hour"],
            "predictedPassengersPerTrainLoadWindow": profile["peakConcurrentSyntheticPassengerCount"],
            "peakRouteId": profile["peakRouteId"],
            "peakSectionId": profile["peakSectionId"],
            "aggregationMethod": profile["aggregationMethod"],
            "assumption": ASSUMPTION,
        }
        result = run_mappo_period(payload.episode_input, get_settings().mappo_checkpoint_path, override)
        result["demandIntegration"] = profile
        result["xgboostUsed"] = False
        return result
    except (FileNotFoundError, ImportError, RuntimeError) as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except (ValueError, TypeError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
