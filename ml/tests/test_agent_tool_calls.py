"""Agent-to-forecast-tool orchestration tests; no Gemini calls are made."""

import asyncio
from contextlib import asynccontextmanager

from metroinduct_ml.api.agent_service import run_llm_agent
from metroinduct_ml.api.agent_schemas import AgentRequest
from metroinduct_ml.api.forecast_tool import AvailableDemandForecastTool
from metroinduct_ml.api.llm_provider import ModelFunctionCall, ModelTurn
from metroinduct_ml.config import Settings
from forecast_test_support import create_prediction_run


class ScriptedProvider:
    def __init__(self, turns: list[ModelTurn]):
        self.turns = list(turns)
        self.tools: list[dict[str, object]] = []
        self.responses = []
        self.system_instruction = ""
        self.user_message = ""

    @asynccontextmanager
    async def open_conversation(self, *, system_instruction: str, user_message: str, tools: list[dict[str, object]]):
        self.system_instruction = system_instruction
        self.user_message = user_message
        self.tools = tools
        provider = self

        class Conversation:
            async def next_turn(self, *, tool_response=None):
                if tool_response is not None:
                    provider.responses.append(tool_response)
                if not provider.turns:
                    raise AssertionError("Agent requested more model turns than scripted")
                return provider.turns.pop(0)

        yield Conversation()


def _request(message: str = "Show the saved forecast overview") -> AgentRequest:
    return AgentRequest(apiVersion="v1", requestId="tool-test-1", message=message)


def _run_tool(tmp_path):
    create_prediction_run(tmp_path)
    return AvailableDemandForecastTool(Settings(forecast_predictions_directory=tmp_path))


def test_saved_forecast_call_is_allowlisted_and_result_returns_to_model(tmp_path) -> None:
    provider = ScriptedProvider([
        ModelTurn(function_calls=(ModelFunctionCall("get_available_demand_forecast", {"view": "overview"}, "call-1"),)),
        ModelTurn(text="The saved run has three station series and a NEEDS_REVIEW source."),
    ])

    result = asyncio.run(run_llm_agent(_request(), provider, _run_tool(tmp_path)))

    assert result.status == "completed"
    assert result.requestId == "tool-test-1"
    assert result.toolUsed is True
    assert result.execution.toolIds == ["get_available_demand_forecast"]
    assert result.toolResults[0].status == "SUCCESS"
    assert result.toolResults[0].durationMs >= 0
    assert result.execution.iterationCount == 2
    assert provider.responses[0].name == "get_available_demand_forecast"
    assert provider.responses[0].response["output"]["provenance"]["prediction_run_id"] == "prediction_20251001T000000Z_1234abcd"
    assert [tool["name"] for tool in provider.tools] == ["get_available_demand_forecast"]


def test_unregistered_operational_action_is_rejected_without_execution(tmp_path) -> None:
    provider = ScriptedProvider([ModelTurn(function_calls=(ModelFunctionCall("dispatch_train", {"train_id": "T1"}),))])
    result = asyncio.run(run_llm_agent(_request("Dispatch the next train"), provider, _run_tool(tmp_path)))

    assert result.status == "failed"
    assert result.error.code == "UNKNOWN_TOOL"
    assert result.toolResults[0].status == "UNKNOWN_TOOL"
    assert result.toolUsed is True
    assert len(provider.responses) == 0


def test_invalid_tool_arguments_fail_safely(tmp_path) -> None:
    provider = ScriptedProvider([ModelTurn(function_calls=(ModelFunctionCall(
        "get_available_demand_forecast", {"view": "station"}
    ),))])
    result = asyncio.run(run_llm_agent(_request(), provider, _run_tool(tmp_path)))

    assert result.status == "failed"
    assert result.error.code == "INVALID_ARGUMENTS"
    assert "No forecast was retrieved" in result.message
    assert result.toolResults[0].status == "INVALID_ARGUMENTS"


def test_repeat_tool_call_is_blocked_and_does_not_retrieve_twice(tmp_path) -> None:
    call = ModelFunctionCall("get_available_demand_forecast", {"view": "overview"}, "repeated")
    provider = ScriptedProvider([
        ModelTurn(function_calls=(call,)),
        ModelTurn(function_calls=(call,)),
    ])
    result = asyncio.run(run_llm_agent(_request(), provider, _run_tool(tmp_path)))

    assert result.status == "failed"
    assert result.error.code == "REPEATED_TOOL_CALL"
    assert result.execution.toolCount == 2
    assert len(provider.responses) == 1


def test_multiple_calls_are_rejected_as_a_batch(tmp_path) -> None:
    call = ModelFunctionCall("get_available_demand_forecast", {"view": "overview"})
    provider = ScriptedProvider([ModelTurn(function_calls=(call, call))])
    result = asyncio.run(run_llm_agent(_request(), provider, _run_tool(tmp_path)))

    assert result.status == "failed"
    assert result.error.code == "MULTIPLE_TOOL_CALLS_REJECTED"
    assert result.toolResults == []
