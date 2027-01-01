"""FastAPI application entry point for the isolated ML service."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from metroinduct_ml.config import get_settings
from metroinduct_ml.api.routes.health import router as health_router
from metroinduct_ml.api.routes.datasets import router as datasets_router
from metroinduct_ml.api.routes.agent import router as agent_router
from metroinduct_ml.api.routes.forecasts import router as forecasts_router
from metroinduct_ml.api.routes.hyderabad_forecasts import router as hyderabad_forecasts_router
from metroinduct_ml.api.routes.optimization import router as optimization_router
from metroinduct_ml.api.routes.benchmarks import router as benchmarks_router
from metroinduct_ml.api.routes.marl_inference import router as marl_inference_router

settings = get_settings()

app = FastAPI(title=settings.service_name, version=settings.api_version)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3011",
        "http://127.0.0.1:3011",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
app.include_router(health_router, prefix="/api/v1")
app.include_router(datasets_router, prefix="/api/v1")
app.include_router(forecasts_router, prefix="/api/v1")
app.include_router(hyderabad_forecasts_router, prefix="/api/v1")
app.include_router(optimization_router, prefix="/api/v1")
app.include_router(benchmarks_router, prefix="/api/v1")
app.include_router(agent_router, prefix="/api/v1")
app.include_router(marl_inference_router, prefix="/api/v1")
