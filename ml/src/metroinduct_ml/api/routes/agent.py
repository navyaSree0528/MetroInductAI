"""Development-only, loopback-restricted agent API boundary."""

import ipaddress
import json
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from metroinduct_ml.api.agent_schemas import AgentError, AgentRequest, AgentResponse
from metroinduct_ml.api.agent_service import run_llm_agent
from metroinduct_ml.api.forecast_tool import AvailableDemandForecastTool
from metroinduct_ml.api.benchmark_tool import ModelEvaluationBenchmarkTool
from metroinduct_ml.api.planning_tool import IllustrativeInductionPlanningTool
from metroinduct_ml.api.llm_provider import (
    LlmMalformedResponseError,
    LlmNotConfiguredError,
    LlmRateLimitError,
    LlmTimeoutError,
    LlmUnavailableError,
    create_llm_provider,
)
from metroinduct_ml.config import get_settings

router = APIRouter(prefix="/agent", tags=["agent"])


def _request_id(request: Request, payload: Any = None) -> str:
    if isinstance(payload, dict) and isinstance(payload.get("requestId"), str) and payload["requestId"].strip():
        return payload["requestId"][:128]
    correlation = request.headers.get("x-request-id", "")
    return correlation[:128] if correlation.strip() else str(uuid4())


def _error_response(request: Request, *, status_code: int, code: str, category: str, message: str, payload: Any = None) -> JSONResponse:
    body = AgentResponse(
        apiVersion="v1",
        requestId=_request_id(request, payload),
        status="failed",
        message=message,
        toolUsed=False,
        toolResults=[],
        execution={"iterationCount": 0, "toolCount": 0, "toolIds": [], "reachedIterationLimit": False},
        error=AgentError(code=code, category=category, message=message),
    )
    return JSONResponse(status_code=status_code, content=body.model_dump(mode="json", exclude_none=True))


def _is_loopback(request: Request) -> bool:
    host = request.client.host if request.client else ""
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _reject_nonstandard_json_constant(value: str) -> None:
    raise ValueError(f"Unsupported JSON constant: {value}")


@router.get("/health")
async def agent_health(request: Request) -> JSONResponse:
    if not _is_loopback(request):
        return _error_response(request, status_code=403, code="ACCESS_DENIED", category="VALIDATION", message="This development agent endpoint is available only from the local machine.")
    try:
        settings = get_settings()
        mode = "GEMINI_LLM" if settings.llm_api_key else "LLM_NOT_CONFIGURED"
    except (TypeError, ValueError):
        mode = "INVALID_CONFIGURATION"
    return JSONResponse({"status": "healthy", "service": "MetroInductAI Agent", "apiVersion": "v1", "mode": mode})


@router.post("/run", response_model=AgentResponse)
async def invoke_agent(request: Request) -> JSONResponse:
    if not _is_loopback(request):
        return _error_response(request, status_code=403, code="ACCESS_DENIED", category="VALIDATION", message="This development agent endpoint is available only from the local machine.")

    try:
        settings = get_settings()
    except (TypeError, ValueError):
        return _error_response(request, status_code=503, code="LLM_CONFIGURATION_INVALID", category="AGENT", message="The agent service configuration is invalid.")
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > settings.max_agent_request_bytes:
                return _error_response(request, status_code=413, code="REQUEST_TOO_LARGE", category="LIMIT", message="Agent request exceeds the configured size limit.")
        except ValueError:
            return _error_response(request, status_code=400, code="INVALID_AGENT_REQUEST", category="VALIDATION", message="Agent request could not be processed.")

    if "application/json" not in request.headers.get("content-type", "").lower():
        return _error_response(request, status_code=415, code="INVALID_AGENT_REQUEST", category="VALIDATION", message="Agent requests must use application/json.")

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > settings.max_agent_request_bytes:
            return _error_response(request, status_code=413, code="REQUEST_TOO_LARGE", category="LIMIT", message="Agent request exceeds the configured size limit.")
        body.extend(chunk)

    try:
        raw = json.loads(body, parse_constant=_reject_nonstandard_json_constant)
    except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
        return _error_response(request, status_code=400, code="INVALID_AGENT_REQUEST", category="VALIDATION", message="Agent request could not be processed.")

    try:
        agent_request = AgentRequest.model_validate(raw)
    except ValidationError:
        return _error_response(request, status_code=422, code="INVALID_AGENT_REQUEST", category="VALIDATION", message="Agent request could not be processed.", payload=raw)

    try:
        provider = create_llm_provider(settings)
        forecast_tool = AvailableDemandForecastTool(settings)
        planning_tool = IllustrativeInductionPlanningTool()
        benchmark_tool = ModelEvaluationBenchmarkTool()
        result = await run_llm_agent(agent_request, provider, forecast_tool, planning_tool, benchmark_tool)
        status_code = 200
        if result.status == "failed" and result.error is not None:
            status_code = {
                "LLM_NOT_CONFIGURED": 503,
                "LLM_TIMEOUT": 504,
                "LLM_RATE_LIMITED": 429,
                "LLM_INVALID_RESPONSE": 502,
                "LLM_UNAVAILABLE": 503,
                "UNKNOWN_STATION": 404,
                "FORECAST_TIMESTAMP_UNAVAILABLE": 404,
                "NO_FORECAST_AVAILABLE": 404,
                "FORECAST_STORAGE_UNAVAILABLE": 503,
                "FORECAST_ARTIFACT_TOO_LARGE": 413,
                "FORECAST_ARTIFACT_INVALID": 422,
                "SOURCE_DATA_INVALID": 422,
                "INVALID_ARGUMENTS": 422,
                "INVALID_TOOL_ARGUMENTS": 422,
                "INCOMPATIBLE_TOOL_SEQUENCE": 422,
                "PLANNING_INPUT_TOO_LARGE": 413,
                "PLANNER_UNAVAILABLE": 503,
                "PLANNER_TIMEOUT": 504,
                "PLANNER_REJECTED_INPUT": 422,
                "PLANNER_INVALID_OUTPUT": 502,
                "PLANNER_OUTPUT_TOO_LARGE": 502,
                "BENCHMARK_STORAGE_UNAVAILABLE": 503,
                "BENCHMARK_ARTIFACT_INVALID": 502,
                "BENCHMARK_RESULT_TOO_LARGE": 502,
            }.get(result.error.code, 500 if result.error.category == "AGENT" else 200)
        return JSONResponse(status_code=status_code, content=result.model_dump(mode="json", exclude_none=True))
    except LlmNotConfiguredError:
        return _error_response(request, status_code=503, code="LLM_NOT_CONFIGURED", category="AGENT", message="The conversational agent is not configured. Set the server-side LLM API key to enable it.", payload=raw)
    except LlmTimeoutError:
        return _error_response(request, status_code=504, code="LLM_TIMEOUT", category="AGENT", message="The conversational provider did not respond before the configured timeout.", payload=raw)
    except LlmRateLimitError:
        return _error_response(request, status_code=429, code="LLM_RATE_LIMITED", category="AGENT", message="The conversational provider is rate limited. Try again later.", payload=raw)
    except LlmMalformedResponseError:
        return _error_response(request, status_code=502, code="LLM_INVALID_RESPONSE", category="AGENT", message="The conversational provider returned an unusable response.", payload=raw)
    except LlmUnavailableError:
        return _error_response(request, status_code=503, code="LLM_UNAVAILABLE", category="AGENT", message="The conversational provider is temporarily unavailable.", payload=raw)
    except Exception:
        # Do not expose exception messages, local paths, or stack traces.
        return _error_response(request, status_code=500, code="AGENT_EXECUTION_FAILED", category="AGENT", message="The agent could not complete this request.", payload=raw)
