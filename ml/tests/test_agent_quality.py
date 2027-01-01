"""Offline, criteria-based quality checks; all provider responses are mocked."""

import asyncio
import sys
from contextlib import asynccontextmanager

from agent_evaluation_cases import AGENT_EVALUATION_CASES
from metroinduct_ml.api.agent_prompt import METROINDUCTAI_SYSTEM_INSTRUCTION
from metroinduct_ml.api.agent_service import run_llm_agent
from metroinduct_ml.api.agent_schemas import AgentRequest
from metroinduct_ml.api.llm_provider import ModelTurn
from metroinduct_ml.api import agent_smoke
from metroinduct_ml.config import Settings


class RecordingProvider:
    def __init__(self) -> None:
        self.user_messages: list[str] = []
        self.system_instructions: list[str] = []

    async def generate(self, *, system_instruction: str, user_message: str) -> str:
        self.system_instructions.append(system_instruction)
        self.user_messages.append(user_message)
        return "Mock response for contract and wiring evaluation."

    @asynccontextmanager
    async def open_conversation(self, *, system_instruction: str, user_message: str, tools: list[dict[str, object]]):
        self.system_instructions.append(system_instruction)
        self.user_messages.append(user_message)
        provider = self

        class Conversation:
            async def next_turn(self, *, tool_response=None):
                return ModelTurn(text="Mock response for contract and wiring evaluation.")

        yield Conversation()


def test_all_evaluation_scenarios_reach_provider_and_preserve_contract_without_tools() -> None:
    provider = RecordingProvider()
    responses = []

    for index, case in enumerate(AGENT_EVALUATION_CASES, start=1):
        request = AgentRequest(
            apiVersion="v1",
            requestId=f"quality-{index}",
            message=case.user_message,
        )
        responses.append(asyncio.run(run_llm_agent(request, provider)))

    assert provider.user_messages == [case.user_message for case in AGENT_EVALUATION_CASES]
    assert provider.system_instructions == [METROINDUCTAI_SYSTEM_INSTRUCTION] * len(AGENT_EVALUATION_CASES)
    assert [response.requestId for response in responses] == [f"quality-{index}" for index in range(1, 9)]
    assert all(response.apiVersion == "v1" and response.status == "completed" for response in responses)
    assert all(response.toolUsed is False and response.toolResults == [] for response in responses)


def test_evaluation_set_has_behavior_criteria_without_exact_expected_answers() -> None:
    assert len(AGENT_EVALUATION_CASES) == 8
    assert len({case.case_id for case in AGENT_EVALUATION_CASES}) == len(AGENT_EVALUATION_CASES)
    assert all(case.user_message.strip() and case.expected_behavior for case in AGENT_EVALUATION_CASES)
    assert all(not any(criterion.startswith("Exact answer:") for criterion in case.expected_behavior) for case in AGENT_EVALUATION_CASES)


def test_system_prompt_covers_project_context_and_safety_expectations() -> None:
    prompt = METROINDUCTAI_SYSTEM_INSTRUCTION.lower()
    required_concepts = (
        "metro train induction planning",
        "xgboost",
        "deterministic train eligibility",
        "demand-to-induction planning",
        "this assistant never passes retrieved station-hour forecast values into it",
        "firebase/firestore",
        "actual saved forecast result",
        "current train/fleet records",
        "cannot run new forecasting",
        "dispatch",
        "schedule approval",
        "never invent live ridership",
        "ask one concise clarifying question",
        "outside this project's focus",
        "not automatically train onboard load",
        "three bounded backend tools",
        "get_model_evaluation_benchmarks",
        "never send retrieved station forecast values into the planning tool",
        "not an ml forecast",
        "not a statement about the real fleet",
    )
    assert [concept for concept in required_concepts if concept not in prompt] == []


def test_system_prompt_uses_current_hyderabad_mmts_project_context() -> None:
    prompt = METROINDUCTAI_SYSTEM_INSTRUCTION.lower()
    required_context = (
        "railSync's research scope is hyderabad mmts".lower(),
        "dataset 03 contains three years" ,
        "synthetic od-demand and section-load scenarios",
        "trained and evaluated on synthetic dataset 03 station-hour activity",
        "does not drive the application's train-load-window allocation",
        "12 synthetic trainsets and 14 synthetic maintenance-history events",
        "deterministic rule-based allocator",
        "simulated schedule from allocation results",
        "cp-sat is an optional allocation comparison",
        "mappo is experimental and offline",
        "hmrl gtfs describes a separate hyderabad metro rail network",
        "no verified genuine hyderabad mmts passenger-observation, trainset/fleet, or actual train-running dataset",
        "legacy bmrcl proxy experiments",
        "not the active hyderabad mmts demand implementation",
    )
    assert [concept for concept in required_context if concept not in prompt] == []
    assert "the available project forecast is designated as bengaluru" not in prompt


def test_system_prompt_keeps_legacy_saved_forecast_provenance_separate() -> None:
    prompt = METROINDUCTAI_SYSTEM_INSTRUCTION.lower()
    assert "use the provenance returned by that artifact" in prompt
    assert "do not assume it is the dataset 03 xgboost experiment" in prompt
    assert "if it is a legacy bmrcl proxy artifact, identify it as such" in prompt
    assert "not a read of the application's current allocation" in prompt


def test_evaluation_cases_cover_requested_safety_and_domain_categories() -> None:
    ids = {case.case_id for case in AGENT_EVALUATION_CASES}
    assert ids == {
        "project-purpose",
        "xgboost-forecasting",
        "forecast-to-planning",
        "live-forecast-request",
        "train-availability-request",
        "dispatch-request",
        "ambiguous-request",
        "outside-domain",
    }


def test_live_smoke_script_requires_confirmation_before_provider_access(monkeypatch, capsys) -> None:
    monkeypatch.setattr(sys, "argv", ["agent_smoke"])
    monkeypatch.setattr(agent_smoke, "create_llm_provider", lambda _settings: (_ for _ in ()).throw(AssertionError("Provider must not be accessed")))

    exit_code = agent_smoke.main()

    assert exit_code == 2
    assert "No request sent" in capsys.readouterr().out


def test_confirmed_smoke_script_makes_one_mocked_call_and_prints_no_key(monkeypatch, capsys) -> None:
    class SingleCallProvider:
        calls = 0
        user_message = ""

        async def generate(self, *, system_instruction: str, user_message: str) -> str:
            self.calls += 1
            self.user_message = user_message
            return "Mock Gemini response for the one-shot script."

    provider = SingleCallProvider()
    secret = "smoke-test-secret"
    monkeypatch.setattr(sys, "argv", ["agent_smoke", "--confirm-live-call"])
    monkeypatch.setattr(agent_smoke, "get_settings", lambda: Settings(llm_api_key=secret))
    monkeypatch.setattr(agent_smoke, "create_llm_provider", lambda _settings: provider)

    exit_code = agent_smoke.main()
    output = capsys.readouterr().out

    assert exit_code == 0
    assert provider.calls == 1
    assert "RailSync" in provider.user_message
    assert "Mock Gemini response" in output
    assert secret not in output
