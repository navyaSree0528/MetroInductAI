"""Mocked Gemini integration checks for the deterministic planning tool."""

import asyncio
from contextlib import asynccontextmanager

from metroinduct_ml.api.agent_service import run_llm_agent
from metroinduct_ml.api.agent_schemas import AgentRequest
from metroinduct_ml.api.forecast_tool import AvailableDemandForecastTool
from metroinduct_ml.api.llm_provider import ModelFunctionCall, ModelTurn
from metroinduct_ml.api.planning_tool import IllustrativeInductionPlanningTool
from metroinduct_ml.config import Settings
from forecast_test_support import create_prediction_run
from test_planning_tool import arguments


class ScriptedProvider:
    def __init__(self, turns):
        self.turns = list(turns)
        self.tool_responses = []
        self.tools = []

    @asynccontextmanager
    async def open_conversation(self, *, system_instruction, user_message, tools):
        self.tools = tools
        provider = self

        class Conversation:
            async def next_turn(self, *, tool_response=None):
                if tool_response is not None:
                    provider.tool_responses.append(tool_response)
                if not provider.turns:
                    raise AssertionError("Unexpected extra model turn")
                return provider.turns.pop(0)

        yield Conversation()


def _request() -> AgentRequest:
    return AgentRequest(apiVersion="v1", requestId="plan-agent-1", message="Calculate illustrative train equivalents.")


def test_agent_runs_planning_tool_and_reports_result_metadata() -> None:
    provider = ScriptedProvider([
        ModelTurn(function_calls=(ModelFunctionCall("calculate_demand_to_induction_plan", arguments()),)),
        ModelTurn(text="The user-supplied load gives one theoretical train equivalent. No real fleet records were supplied."),
    ])
    response = asyncio.run(run_llm_agent(_request(), provider, planning_tool=IllustrativeInductionPlanningTool()))

    assert response.status == "completed"
    assert response.requestId == "plan-agent-1"
    assert response.toolUsed is True
    assert response.execution.toolIds == ["calculate_demand_to_induction_plan"]
    assert response.toolResults[0].status == "SUCCESS"
    result = response.toolResults[0].result
    assert result["forecast_used"] is False
    assert result["planner_result"]["requiredTrainEquivalents"] == 1
    assert provider.tool_responses[0].name == "calculate_demand_to_induction_plan"


def test_planner_comparison_uses_two_distinct_bounded_deterministic_calls() -> None:
    first = arguments()
    second = arguments(target_load_factor=0.7)
    provider = ScriptedProvider([
        ModelTurn(function_calls=(ModelFunctionCall("calculate_demand_to_induction_plan", first, "plan-1"),)),
        ModelTurn(function_calls=(ModelFunctionCall("calculate_demand_to_induction_plan", second, "plan-2"),)),
        ModelTurn(text="The lower load-factor assumption changes the effective capacity and may increase equivalents."),
    ])
    response = asyncio.run(run_llm_agent(_request(), provider, planning_tool=IllustrativeInductionPlanningTool()))

    assert response.status == "completed"
    assert response.execution.iterationCount == 3
    assert response.execution.toolCount == 2
    assert response.execution.toolIds == [
        "calculate_demand_to_induction_plan",
        "calculate_demand_to_induction_plan",
    ]
    assert len(provider.tool_responses) == 2
    outputs = [tool_response.response["output"] for tool_response in provider.tool_responses]
    assert outputs[0]["planner_result"]["effectivePassengerCapacityPerTrainPerWindow"] == 1600
    assert outputs[1]["planner_result"]["effectivePassengerCapacityPerTrainPerWindow"] == 1400


def test_forecast_then_planning_is_blocked_before_planner_execution(tmp_path) -> None:
    create_prediction_run(tmp_path)

    class CountingPlanningTool(IllustrativeInductionPlanningTool):
        called = False

        def execute(self, raw_arguments):
            self.called = True
            return super().execute(raw_arguments)

    forecast_tool = AvailableDemandForecastTool(Settings(forecast_predictions_directory=tmp_path))
    planning_tool = CountingPlanningTool()
    provider = ScriptedProvider([
        ModelTurn(function_calls=(ModelFunctionCall("get_available_demand_forecast", {"view": "overview"}),)),
        ModelTurn(function_calls=(ModelFunctionCall("calculate_demand_to_induction_plan", arguments()),)),
    ])

    response = asyncio.run(run_llm_agent(_request(), provider, forecast_tool, planning_tool))

    assert response.status == "failed"
    assert response.error.code == "INCOMPATIBLE_TOOL_SEQUENCE"
    assert response.execution.toolCount == 2
    assert planning_tool.called is False


def test_unknown_operational_tool_is_rejected_by_agent_allowlist() -> None:
    provider = ScriptedProvider([
        ModelTurn(function_calls=(ModelFunctionCall("dispatch_train", {"trainId": "T-1"}),)),
    ])
    response = asyncio.run(run_llm_agent(
        _request(), provider, planning_tool=IllustrativeInductionPlanningTool()
    ))
    assert response.status == "failed"
    assert response.error.code == "UNKNOWN_TOOL"
    assert response.execution.toolIds == ["dispatch_train"]
    assert "No operation was run" in response.message


def test_planner_runtime_failure_is_sanitized_and_reported_as_tool_failure(monkeypatch) -> None:
    monkeypatch.setattr("metroinduct_ml.api.planning_tool.shutil.which", lambda _name: None)
    provider = ScriptedProvider([
        ModelTurn(function_calls=(ModelFunctionCall("calculate_demand_to_induction_plan", arguments()),)),
    ])

    response = asyncio.run(run_llm_agent(
        _request(), provider, planning_tool=IllustrativeInductionPlanningTool()
    ))

    assert response.status == "failed"
    assert response.error.code == "PLANNER_UNAVAILABLE"
    assert response.toolUsed is True
    assert response.toolResults[0].status == "EXECUTION_FAILED"
    assert "unavailable" in response.message


def test_malformed_model_arguments_fail_without_running_the_planner() -> None:
    provider = ScriptedProvider([
        ModelTurn(function_calls=(ModelFunctionCall(
            "calculate_demand_to_induction_plan", {"passenger_load": 1600}
        ),)),
    ])

    response = asyncio.run(run_llm_agent(
        _request(), provider, planning_tool=IllustrativeInductionPlanningTool()
    ))

    assert response.status == "failed"
    assert response.error.code == "INVALID_ARGUMENTS"
    assert response.toolUsed is True
    assert response.toolResults[0].status == "INVALID_ARGUMENTS"
    assert "No calculation was run" in response.message
