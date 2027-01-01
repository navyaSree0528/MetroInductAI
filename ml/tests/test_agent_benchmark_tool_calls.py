import asyncio
from contextlib import asynccontextmanager

from metroinduct_ml.api.agent_schemas import AgentRequest
from metroinduct_ml.api.agent_service import run_llm_agent
from metroinduct_ml.api.benchmark_tool import ModelEvaluationBenchmarkTool
from metroinduct_ml.api.llm_provider import ModelFunctionCall, ModelTurn


class ScriptedProvider:
    def __init__(self, turns):
        self.turns = list(turns)
        self.tools = []
        self.responses = []

    @asynccontextmanager
    async def open_conversation(self, *, system_instruction, user_message, tools):
        self.tools = tools
        provider = self

        class Conversation:
            async def next_turn(self, *, tool_response=None):
                if tool_response is not None:
                    provider.responses.append(tool_response)
                return provider.turns.pop(0)

        yield Conversation()


def test_agent_allowlists_benchmark_tool_and_returns_grounded_tool_evidence(monkeypatch) -> None:
    from metroinduct_ml.api import benchmark_tool

    monkeypatch.setattr(benchmark_tool, "get_ablation_benchmarks", lambda: {
        "historical_run": None,
        "study": {"study": {"study_id": "study-1", "status": "BLOCKED"}, "dataset": {"quality_gate_status": "NEEDS_REVIEW"},
                  "experiments": [{"name": "xgboost_full", "status": "BLOCKED", "feature_groups": [], "metrics": None}]},
    })
    provider = ScriptedProvider([
        ModelTurn(function_calls=(ModelFunctionCall("get_model_evaluation_benchmarks", {"scope": "latest_saved"}, "bench-1"),)),
        ModelTurn(text="There are no new completed ablations; the study is blocked."),
    ])
    request = AgentRequest(apiVersion="v1", requestId="benchmark-agent-1", message="How did each ablation perform?")
    response = asyncio.run(run_llm_agent(request, provider, benchmark_tool=ModelEvaluationBenchmarkTool()))

    assert response.status == "completed"
    assert response.toolResults[0].toolId == "get_model_evaluation_benchmarks"
    assert response.toolResults[0].status == "SUCCESS"
    assert response.toolResults[0].result["latest_ablation_study"]["status"] == "BLOCKED"
    assert provider.responses[0].name == "get_model_evaluation_benchmarks"
    assert [item["name"] for item in provider.tools] == ["get_model_evaluation_benchmarks"]


def test_benchmark_tool_failure_is_not_reported_as_success(monkeypatch) -> None:
    from metroinduct_ml.api import benchmark_tool

    def failed_read():
        raise OSError("local path secret")

    monkeypatch.setattr(benchmark_tool, "get_ablation_benchmarks", failed_read)
    provider = ScriptedProvider([ModelTurn(function_calls=(ModelFunctionCall("get_model_evaluation_benchmarks", {"scope": "latest_saved"}),))])
    request = AgentRequest(apiVersion="v1", requestId="benchmark-agent-2", message="Show model metrics")
    response = asyncio.run(run_llm_agent(request, provider, benchmark_tool=ModelEvaluationBenchmarkTool()))

    assert response.status == "failed"
    assert response.toolResults[0].status == "EXECUTION_FAILED"
    assert "local path secret" not in response.message
    assert provider.responses == []
