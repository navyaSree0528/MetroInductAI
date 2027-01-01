
"""Bounded Gemini orchestration through a server-side tool allowlist."""

import asyncio
import json
import re
import time
from typing import Any

from pydantic import ValidationError

from metroinduct_ml.api.agent_prompt import METROINDUCTAI_SYSTEM_INSTRUCTION
from metroinduct_ml.api.agent_schemas import (
    AgentError,
    AgentRequest,
    AgentResponse,
    AgentToolFailure,
    AgentToolSuccess,
    AgentToolResult,
)
from metroinduct_ml.api.forecast_tool import AvailableDemandForecastTool, ForecastToolError
from metroinduct_ml.api.benchmark_tool import BenchmarkToolError, ModelEvaluationBenchmarkTool
from metroinduct_ml.api.planning_tool import IllustrativeInductionPlanningTool, PlanningToolError
from metroinduct_ml.api.llm_provider import (
    LlmMalformedResponseError,
    LlmNotConfiguredError,
    LlmProviderError,
    LlmRateLimitError,
    LlmTimeoutError,
    LlmUnavailableError,
    ModelFunctionCall,
    ModelToolResponse,
    TextGenerationProvider,
)

MAX_AGENT_TURNS = 4
MAX_TOOL_CALLS = 3
MAX_TOTAL_EXECUTION_SECONDS = 60
_SAFE_TOOL_NAME = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_MAX_TOOL_ARGUMENT_JSON_BYTES = 65_536


def _agent_error(code: str, category: str, message: str) -> AgentError:
    return AgentError(code=code, category=category, message=message)  # type: ignore[arg-type]


def _error_for_provider(error: LlmProviderError) -> AgentError:
    if isinstance(error, LlmNotConfiguredError):
        return _agent_error("LLM_NOT_CONFIGURED", "AGENT", "The conversational agent is not configured.")
    if isinstance(error, LlmTimeoutError):
        return _agent_error("LLM_TIMEOUT", "AGENT", "The conversational provider did not respond before the configured timeout.")
    if isinstance(error, LlmRateLimitError):
        return _agent_error("LLM_RATE_LIMITED", "AGENT", "The conversational provider is rate limited. Try again later.")
    if isinstance(error, LlmMalformedResponseError):
        return _agent_error("LLM_INVALID_RESPONSE", "AGENT", "The conversational provider returned an unusable response.")
    return _agent_error("LLM_UNAVAILABLE", "AGENT", "The conversational provider is temporarily unavailable.")


def _safe_tool_id(value: object) -> str:
    return value if isinstance(value, str) and _SAFE_TOOL_NAME.fullmatch(value) else "unrecognized_tool"


def _response(
    request_id: str,
    *,
    status: str,
    message: str,
    iteration_count: int,
    tool_results: list[AgentToolResult],
    error: AgentError | None = None,
) -> AgentResponse:
    return AgentResponse(
        apiVersion="v1",
        requestId=request_id,
        status=status,  # type: ignore[arg-type]
        message=message,
        toolUsed=bool(tool_results),
        toolResults=tool_results,
        execution={
            "iterationCount": iteration_count,
            "toolCount": len(tool_results),
            "toolIds": [result.toolId for result in tool_results],
            "reachedIterationLimit": status == "max_iterations_reached",
        },
        error=error,
    )


def _failed(request_id: str, iteration: int, results: list[AgentToolResult], error: AgentError) -> AgentResponse:
    return _response(
        request_id,
        status="failed",
        message=error.message,
        iteration_count=max(0, iteration),
        tool_results=results,
        error=error,
    )


def _tool_failure(
    tool_id: str,
    status: str,
    code: str,
    category: str,
    message: str,
) -> AgentToolFailure:
    return AgentToolFailure(
        toolId=_safe_tool_id(tool_id),
        status=status,  # type: ignore[arg-type]
        durationMs=0,
        error=_agent_error(code, category, message),
    )


def _call_key(call: ModelFunctionCall) -> str | None:
    try:
        encoded = json.dumps(
            [call.name, call.arguments],
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        )
    except (TypeError, ValueError):
        return None

    return encoded if len(encoded.encode("utf-8")) <= _MAX_TOOL_ARGUMENT_JSON_BYTES else None


async def run_llm_agent(
    request: AgentRequest,
    provider: TextGenerationProvider,
    forecast_tool: AvailableDemandForecastTool | None = None,
    planning_tool: IllustrativeInductionPlanningTool | None = None,
    benchmark_tool: ModelEvaluationBenchmarkTool | None = None,
) -> AgentResponse:
    """Run bounded model turns; all tool calls pass through this explicit allowlist."""

    tool_results: list[AgentToolResult] = []

    allowlisted_tools: dict[str, Any] = {}

    if forecast_tool is not None:
        allowlisted_tools[forecast_tool.tool_id] = forecast_tool
    if planning_tool is not None:
        allowlisted_tools[planning_tool.tool_id] = planning_tool
    if benchmark_tool is not None:
        allowlisted_tools[benchmark_tool.tool_id] = benchmark_tool

    declarations = [tool.declaration for tool in allowlisted_tools.values()]

    seen_calls: set[str] = set()
    turn_number = 0
    tool_response: ModelToolResponse | None = None

    try:
        async with asyncio.timeout(MAX_TOTAL_EXECUTION_SECONDS):
            async with provider.open_conversation(
                system_instruction=METROINDUCTAI_SYSTEM_INSTRUCTION,
                user_message=request.message,
                tools=declarations,
            ) as conversation:

                for turn_number in range(1, MAX_AGENT_TURNS + 1):
                    turn = await conversation.next_turn(tool_response=tool_response)
                    tool_response = None

                    if not hasattr(turn, "function_calls") or not hasattr(turn, "text"):
                        return _failed(
                            request.requestId,
                            turn_number,
                            tool_results,
                            _agent_error(
                                "LLM_INVALID_RESPONSE",
                                "AGENT",
                                "The conversational provider returned an unusable response.",
                            ),
                        )

                    calls = turn.function_calls

                    if calls:
                        if len(calls) != 1:
                            return _failed(
                                request.requestId,
                                turn_number,
                                tool_results,
                                _agent_error(
                                    "MULTIPLE_TOOL_CALLS_REJECTED",
                                    "LIMIT",
                                    "The agent requested an unsupported batch of tool calls. No call in that batch was run.",
                                ),
                            )

                        call = calls[0]

                        if not isinstance(call, ModelFunctionCall):
                            return _failed(
                                request.requestId,
                                turn_number,
                                tool_results,
                                _agent_error(
                                    "LLM_INVALID_RESPONSE",
                                    "AGENT",
                                    "The conversational provider returned an unusable tool request.",
                                ),
                            )

                        tool_id = _safe_tool_id(call.name)
                        tool = allowlisted_tools.get(call.name) if isinstance(call.name, str) else None

                        if tool is None:
                            failure = _tool_failure(
                                tool_id,
                                "UNKNOWN_TOOL",
                                "UNKNOWN_TOOL",
                                "TOOL",
                                "The requested tool is not available. No operation was run.",
                            )
                            tool_results.append(failure)

                            error = _agent_error(
                                "UNKNOWN_TOOL",
                                "TOOL",
                                "The requested tool is not available. No operation was run.",
                            )
                            return _failed(request.requestId, turn_number, tool_results, error)

                        completed_tool_ids = {result.toolId for result in tool_results}

                        if (
                            (
                                tool_id == IllustrativeInductionPlanningTool.tool_id
                                and AvailableDemandForecastTool.tool_id in completed_tool_ids
                            )
                            or (
                                tool_id == AvailableDemandForecastTool.tool_id
                                and IllustrativeInductionPlanningTool.tool_id in completed_tool_ids
                            )
                        ):
                            failure = _tool_failure(
                                tool_id,
                                "INVALID_ARGUMENTS",
                                "INCOMPATIBLE_TOOL_SEQUENCE",
                                "VALIDATION",
                                "Saved station forecasts cannot be passed into the induction planner. No planning calculation was run from forecast data.",
                            )
                            tool_results.append(failure)
                            return _failed(request.requestId, turn_number, tool_results, failure.error)

                        canonical_call = _call_key(call)

                        if canonical_call is None:
                            failure = _tool_failure(
                                tool_id,
                                "INVALID_ARGUMENTS",
                                "INVALID_TOOL_ARGUMENTS",
                                "VALIDATION",
                                "The tool request had invalid arguments. No tool operation was run.",
                            )
                            tool_results.append(failure)
                            return _failed(request.requestId, turn_number, tool_results, failure.error)

                        if canonical_call in seen_calls:
                            failure = _tool_failure(
                                tool_id,
                                "EXECUTION_FAILED",
                                "REPEATED_TOOL_CALL",
                                "LIMIT",
                                "The tool request repeated an earlier call. No additional operation was performed.",
                            )
                            tool_results.append(failure)
                            return _failed(request.requestId, turn_number, tool_results, failure.error)

                        if len(seen_calls) >= MAX_TOOL_CALLS:
                            error = _agent_error(
                                "TOOL_CALL_LIMIT_REACHED",
                                "LIMIT",
                                "The agent reached its configured tool-call limit.",
                            )
                            return _response(
                                request.requestId,
                                status="max_iterations_reached",
                                message=error.message,
                                iteration_count=turn_number,
                                tool_results=tool_results,
                                error=error,
                            )

                        seen_calls.add(canonical_call)

                        try:
                            started_at = time.perf_counter()
                            output = await asyncio.to_thread(tool.execute, call.arguments)

                            success = AgentToolSuccess(
                                toolId=tool_id,
                                status="SUCCESS",
                                durationMs=max(
                                    0.0,
                                    (time.perf_counter() - started_at) * 1_000,
                                ),
                                result=output,
                            )

                        except (ForecastToolError, PlanningToolError, BenchmarkToolError) as error:
                            invalid_arguments = error.code == "INVALID_ARGUMENTS"
                            status = "INVALID_ARGUMENTS" if invalid_arguments else "EXECUTION_FAILED"
                            category = "VALIDATION" if invalid_arguments else "TOOL"

                            if (
                                isinstance(error, PlanningToolError)
                                and error.code == "PLANNING_INPUT_TOO_LARGE"
                            ):
                                status = "INVALID_ARGUMENTS"
                                category = "LIMIT"

                            failure = _tool_failure(
                                tool_id,
                                status,
                                error.code,
                                category,
                                error.safe_message,
                            )
                            tool_results.append(failure)
                            return _failed(request.requestId, turn_number, tool_results, failure.error)

                        except ValidationError:
                            failure = _tool_failure(
                                tool_id,
                                "INVALID_OUTPUT",
                                "INVALID_TOOL_OUTPUT",
                                "TOOL",
                                "The requested tool returned data that failed response validation.",
                            )
                            tool_results.append(failure)
                            return _failed(request.requestId, turn_number, tool_results, failure.error)

                        except Exception:
                            failure = _tool_failure(
                                tool_id,
                                "EXECUTION_FAILED",
                                "TOOL_EXECUTION_FAILED",
                                "TOOL",
                                "The requested tool could not complete. No successful result is available.",
                            )
                            tool_results.append(failure)
                            return _failed(request.requestId, turn_number, tool_results, failure.error)

                        tool_results.append(success)

                        call_id = call.call_id if isinstance(call.call_id, str) else None

                        tool_response = ModelToolResponse(
                            name=tool_id,
                            call_id=call_id,
                            response={"output": output},
                        )
                        continue

                    if isinstance(turn.text, str) and turn.text.strip():
                        return _response(
                            request.requestId,
                            status="completed",
                            message=turn.text.strip(),
                            iteration_count=turn_number,
                            tool_results=tool_results,
                        )

                    return _failed(
                        request.requestId,
                        turn_number,
                        tool_results,
                        _agent_error(
                            "LLM_INVALID_RESPONSE",
                            "AGENT",
                            "The conversational provider returned no answer.",
                        ),
                    )

        error = _agent_error(
            "MAX_ITERATIONS_REACHED",
            "LIMIT",
            "The agent reached its configured turn limit.",
        )

        return _response(
            request.requestId,
            status="max_iterations_reached",
            message=error.message,
            iteration_count=MAX_AGENT_TURNS,
            tool_results=tool_results,
            error=error,
        )

    except LlmProviderError as error:
        return _failed(
            request.requestId,
            max(1, turn_number),
            tool_results,
            _error_for_provider(error),
        )

    except TimeoutError:
        error = _agent_error(
            "LLM_TIMEOUT",
            "AGENT",
            "The agent exceeded its configured execution time limit.",
        )
        return _failed(request.requestId, max(1, turn_number), tool_results, error)

    except Exception:
        return _failed(
            request.requestId,
            max(1, turn_number),
            tool_results,
            _agent_error(
                "AGENT_EXECUTION_FAILED",
                "AGENT",
                "The agent could not complete this request.",
            ),
        )
