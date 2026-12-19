"""Health check independent of datasets, storage, and model dependencies."""

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

from metroinduct_ml.config import get_settings

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    status: Literal["healthy"]
    service: str
    version: str


@router.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    settings = get_settings()
    return HealthResponse(status="healthy", service=settings.service_name, version=settings.api_version)
