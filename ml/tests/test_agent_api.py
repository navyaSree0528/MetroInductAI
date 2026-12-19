"""Tests for the loopback-only Gemini conversational agent boundary."""

import asyncio
import logging
from contextlib import asynccontextmanager
from types import SimpleNamespace

import httpx

from metroinduct_ml.api.agent_prompt import METROINDUCTAI_SYSTEM_INSTRUCTION
from metroinduct_ml.api.agent_service import run_llm_agent
from metroinduct_ml.api.agent_schemas import AgentRequest
from metroinduct_ml.api.llm_provider import (
    GeminiTextProvider,
    ModelFunctionCall,
    ModelTurn,
    LlmMalformedResponseError,
    LlmNotConfiguredError,
    LlmRateLimitError,
    LlmTimeoutError,
    LlmUnavailableError,
)
from metroinduct_ml.api.main import app
from metroinduct_ml.config import Settings, get_settings


def _request(method: str, path: str, *, host: str = "127.0.0.1", json_body=None, content=None, headers=None):
    async def send():
        transport = httpx.ASGITransport(app=app, client=(host, 43123))
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            return await client.request(method, path, json=json_body, content=content, headers=headers)

    return asyncio.run(send())


def _valid_request(**overrides: object) -> dict[str, object]:
    return {"apiVersion": "v1", "requestId": "test-request-1", "message": "Explain how demand planning works.", **overrides}


class FakeProvider:
    def __init__(self, answer: str = "A generated response about the project.", error: Exception | None = None):
        self.answer = answer
        self.error = error
        self.system_instruction: str | None = None
        self.user_message: str | None = None

    async def generate(self, *, system_instruction: str, user_message: str) -> str:
        self.system_instruction = system_instruction
        self.user_message = user_message
        if self.error:
            raise self.error
        return self.answer

    @asynccontextmanager
    async def open_conversation(self, *, system_instruction: str, user_message: str, tools: list[dict[str, object]]):
        self.system_instruction = system_instruction
        self.user_message = user_message
        self.tools = tools
        provider = self

        class Conversation:
            async def next_turn(self, *, tool_response=None):
                if provider.error:
                    raise provider.error
                return ModelTurn(text=provider.answer)

        yield Conversation()


def test_valid_request_returns_mocked_llm_answer_without_claiming_tool_use(monkeypatch) -> None:
    fake = FakeProvider("XGBoost forecasts demand; deterministic rules assess train eligibility.")
    from metroinduct_ml.api.routes import agent

    monkeypatch.setenv("METROINDUCT_LLM_API_KEY", "test-key-not-for-logging")
    monkeypatch.setattr(agent, "create_llm_provider", lambda _settings: fake)
    response = _request("POST", "/api/v1/agent/run", json_body=_valid_request())

    assert response.status_code == 200
    body = response.json()
    assert body["apiVersion"] == "v1"
    assert body["requestId"] == "test-request-1"
    assert body["status"] == "completed"
    assert body["message"] == fake.answer
    assert body["toolUsed"] is False
    assert body["toolResults"] == []
    assert body["execution"] == {"iterationCount": 1, "toolCount": 0, "toolIds": [], "reachedIterationLimit": False}
    assert fake.user_message == "Explain how demand planning works."
    assert fake.system_instruction == METROINDUCTAI_SYSTEM_INSTRUCTION
    assert [tool["name"] for tool in fake.tools] == [
        "get_available_demand_forecast",
        "calculate_demand_to_induction_plan",
        "get_model_evaluation_benchmarks",
    ]


def test_missing_fields_malformed_json_and_unknown_version_return_contract_errors() -> None:
    responses = [
        (_request("POST", "/api/v1/agent/run", json_body={"apiVersion": "v1", "requestId": "id"}), 422),
        (_request("POST", "/api/v1/agent/run", json_body=_valid_request(apiVersion="v2")), 422),
        (_request("POST", "/api/v1/agent/run", content="{", headers={"content-type": "application/json"}), 400),
    ]
    for response, expected_status in responses:
        assert response.status_code == expected_status
        body = response.json()
        assert body["status"] == "failed"
        assert body["error"]["category"] == "VALIDATION"
        assert body["execution"]["toolCount"] == 0


def test_unregistered_tools_and_user_supplied_tool_selection_are_rejected() -> None:
    from metroinduct_ml.api import llm_provider

    assert not hasattr(llm_provider, "SAFE_TOOL_ALLOWLIST")
    response = _request("POST", "/api/v1/agent/run", json_body=_valid_request(toolName="dispatch_train"))
    assert response.status_code == 422
    assert response.json()["toolUsed"] is False
    assert response.json()["toolResults"] == []


def test_remote_client_is_denied_for_run_and_health() -> None:
    run_response = _request("POST", "/api/v1/agent/run", host="203.0.113.9", json_body=_valid_request())
    health_response = _request("GET", "/api/v1/agent/health", host="203.0.113.9")
    assert run_response.status_code == 403
    assert run_response.json()["error"]["code"] == "ACCESS_DENIED"
    assert health_response.status_code == 403


def test_cors_allows_only_local_vite_origins_without_credentials() -> None:
    allowed = _request(
        "GET", "/api/v1/agent/health", headers={"origin": "http://localhost:3000"}
    )
    blocked = _request(
        "GET", "/api/v1/agent/health", headers={"origin": "https://example.invalid"}
    )
    preflight = _request(
        "OPTIONS",
        "/api/v1/agent/run",
        headers={
            "origin": "http://127.0.0.1:3000",
            "access-control-request-method": "POST",
            "access-control-request-headers": "content-type",
        },
    )
    emulator_frontend = _request(
        "GET", "/api/v1/agent/health", headers={"origin": "http://127.0.0.1:3011"}
    )

    assert allowed.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert "access-control-allow-origin" not in blocked.headers
    assert preflight.status_code == 200
    assert preflight.headers["access-control-allow-origin"] == "http://127.0.0.1:3000"
    assert "access-control-allow-credentials" not in preflight.headers
    assert emulator_frontend.headers["access-control-allow-origin"] == "http://127.0.0.1:3011"


def test_agent_request_body_limit_is_enforced(monkeypatch) -> None:
    monkeypatch.setenv("METROINDUCT_AGENT_MAX_REQUEST_BYTES", "32")
    response = _request("POST", "/api/v1/agent/run", json_body=_valid_request())
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "REQUEST_TOO_LARGE"


def test_health_reports_llm_configuration_without_disclosing_key(monkeypatch) -> None:
    monkeypatch.setenv("METROINDUCT_LLM_API_KEY", "do-not-return-this")
    response = _request("GET", "/api/v1/agent/health")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy", "service": "MetroInductAI Agent", "apiVersion": "v1", "mode": "GEMINI_LLM"}
    assert "do-not-return-this" not in response.text


def test_missing_api_key_returns_safe_configuration_error(monkeypatch) -> None:
    monkeypatch.delenv("METROINDUCT_LLM_API_KEY", raising=False)
    response = _request("POST", "/api/v1/agent/run", json_body=_valid_request())
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "LLM_NOT_CONFIGURED"
    assert response.json()["requestId"] == "test-request-1"


def test_provider_timeout_rate_limit_unavailable_and_malformed_responses_are_sanitized(monkeypatch) -> None:
    from metroinduct_ml.api.routes import agent

    cases = [
        (FakeProvider(error=LlmTimeoutError("secret timeout detail")), 504, "LLM_TIMEOUT"),
        (FakeProvider(error=LlmRateLimitError("secret quota detail")), 429, "LLM_RATE_LIMITED"),
        (FakeProvider(error=LlmUnavailableError("secret API detail")), 503, "LLM_UNAVAILABLE"),
        (FakeProvider(error=LlmMalformedResponseError("malformed secret")), 502, "LLM_INVALID_RESPONSE"),
    ]
    monkeypatch.setenv("METROINDUCT_LLM_API_KEY", "test-secret")
    for fake, status, code in cases:
        monkeypatch.setattr(agent, "create_llm_provider", lambda _settings, fake=fake: fake)
        response = _request("POST", "/api/v1/agent/run", json_body=_valid_request())
        assert response.status_code == status
        assert response.json()["error"]["code"] == code
        assert "secret" not in response.text


def test_unexpected_provider_failure_does_not_leak_error_or_key(monkeypatch, caplog) -> None:
    from metroinduct_ml.api.routes import agent

    secret = "very-secret-key-value"
    fake = FakeProvider(error=RuntimeError(f"provider failed using {secret}"))
    monkeypatch.setenv("METROINDUCT_LLM_API_KEY", secret)
    monkeypatch.setattr(agent, "create_llm_provider", lambda _settings: fake)
    with caplog.at_level(logging.DEBUG):
        response = _request("POST", "/api/v1/agent/run", json_body=_valid_request())

    assert response.status_code == 500
    assert secret not in response.text
    assert secret not in caplog.text
    assert "provider failed" not in response.text


def test_provider_configuration_is_environment_backed_and_secret_is_hidden_from_repr(monkeypatch) -> None:
    monkeypatch.setenv("METROINDUCT_LLM_API_KEY", "never-print-secret")
    monkeypatch.setenv("METROINDUCT_LLM_MODEL", "test-model")
    monkeypatch.setenv("METROINDUCT_LLM_TIMEOUT", "4")
    settings = get_settings()
    assert settings.llm_model == "test-model"
    assert settings.llm_timeout_seconds == 4
    assert "never-print-secret" not in repr(settings)


def test_service_preserves_request_id_and_message_when_context_is_supplied() -> None:
    request = AgentRequest.model_validate(_valid_request(context={"requestType": "explanation"}))
    fake = FakeProvider("This is the answer.")
    response = asyncio.run(run_llm_agent(request, fake))

    assert response.requestId == request.requestId
    assert response.message == "This is the answer."
    assert response.toolUsed is False
    assert response.toolResults == []
    assert fake.user_message == request.message
    assert fake.system_instruction == METROINDUCTAI_SYSTEM_INSTRUCTION


def test_service_rejects_blank_provider_response() -> None:
    request = AgentRequest.model_validate(_valid_request())
    response = asyncio.run(run_llm_agent(request, FakeProvider("  ")))
    assert response.status == "failed"
    assert response.error.code == "LLM_INVALID_RESPONSE"
    assert response.toolUsed is False


def test_provider_without_key_fails_before_sdk_import_or_request() -> None:
    try:
        GeminiTextProvider(Settings(llm_api_key=None))
    except LlmNotConfiguredError:
        pass
    else:
        raise AssertionError("Provider should require an API key")


def test_gemini_sdk_adapter_calls_model_with_system_instruction_and_no_tools(monkeypatch) -> None:
    from google import genai

    captured: dict[str, object] = {}

    class FakeModels:
        async def generate_content(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(
                text="SDK-backed mock answer",
                candidates=[SimpleNamespace(content=SimpleNamespace(parts=[]))],
                function_calls=[],
            )

    class FakeAsyncClient:
        models = FakeModels()

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

    class FakeClient:
        def __init__(self, **kwargs):
            captured["client_options"] = kwargs
            self.aio = FakeAsyncClient()

    monkeypatch.setattr(genai, "Client", FakeClient)
    provider = GeminiTextProvider(Settings(llm_api_key="sdk-test-key", llm_model="test-gemini-model", llm_timeout_seconds=3))
    result = asyncio.run(provider.generate(system_instruction=METROINDUCTAI_SYSTEM_INSTRUCTION, user_message="How does eligibility work?"))

    assert result == "SDK-backed mock answer"
    assert captured["model"] == "test-gemini-model"
    assert captured["contents"][0].role == "user"
    assert captured["contents"][0].parts[0].text == "How does eligibility work?"
    assert captured["config"].system_instruction == METROINDUCTAI_SYSTEM_INSTRUCTION
    assert captured["config"].tools is None
    assert captured["client_options"]["api_key"] == "sdk-test-key"
    assert captured["client_options"]["http_options"].timeout == 3_000
    assert captured["client_options"]["http_options"].retry_options.attempts == 1


def test_gemini_tool_calls_are_manual_and_receive_only_server_declarations(monkeypatch) -> None:
    from google import genai
    from google.genai import types
    from metroinduct_ml.api.llm_provider import ModelToolResponse
    from metroinduct_ml.api.forecast_tool import TOOL_DECLARATION

    captured: list[dict[str, object]] = []

    class FakeModels:
        async def generate_content(self, **kwargs):
            captured.append({**kwargs, "contents": list(kwargs["contents"])})
            if len(captured) == 1:
                function_call = types.FunctionCall(id="call-7", name="get_available_demand_forecast", args={"view": "overview"})
                return SimpleNamespace(
                    candidates=[SimpleNamespace(content=types.Content(role="model", parts=[types.Part(function_call=function_call)]))],
                    function_calls=[function_call],
                    text=None,
                )
            return SimpleNamespace(
                candidates=[SimpleNamespace(content=types.Content(role="model", parts=[]))],
                function_calls=[],
                text="Saved forecast retrieved.",
            )

    class FakeAsyncClient:
        models = FakeModels()

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

    class FakeClient:
        def __init__(self, **_kwargs):
            self.aio = FakeAsyncClient()

    monkeypatch.setattr(genai, "Client", FakeClient)
    provider = GeminiTextProvider(Settings(llm_api_key="sdk-test-key", llm_timeout_seconds=3))

    async def run():
        async with provider.open_conversation(
            system_instruction="system", user_message="show forecast", tools=[TOOL_DECLARATION]
        ) as conversation:
            call_turn = await conversation.next_turn()
            assert call_turn.function_calls[0].name == "get_available_demand_forecast"
            answer_turn = await conversation.next_turn(tool_response=ModelToolResponse(
                name="get_available_demand_forecast", call_id="call-7", response={"output": {"ok": True}}
            ))
            return answer_turn

    answer = asyncio.run(run())
    assert answer.text == "Saved forecast retrieved."
    assert len(captured) == 2
    first_config = captured[0]["config"]
    assert first_config.tools[0].function_declarations[0].name == "get_available_demand_forecast"
    assert first_config.automatic_function_calling.disable is True
    second_contents = captured[1]["contents"]
    assert len(second_contents) == 3
    assert second_contents[0].role == "user"
    assert second_contents[1].role == "model"
    assert second_contents[1].parts[0].function_call.id == "call-7"
    assert second_contents[1].parts[0].function_call.name == "get_available_demand_forecast"
    assert second_contents[2].role == "tool"
    function_responses = [
        part.function_response
        for content in captured[1]["contents"]
        for part in content.parts
        if getattr(part, "function_response", None) is not None
    ]
    assert function_responses[0].name == "get_available_demand_forecast"
    assert function_responses[0].id == "call-7"
    assert function_responses[0].response == {"output": {"ok": True}}


def test_gemini_sdk_adapter_maps_timeout_rate_limit_and_malformed_response(monkeypatch) -> None:
    from google import genai
    from google.genai import errors

    class FakeModels:
        error: Exception | None = None
        answer: str | None = "response"

        async def generate_content(self, **_kwargs):
            if self.error:
                raise self.error
            if self.answer == "sleep":
                await asyncio.sleep(0.05)
            return SimpleNamespace(text=None if self.answer == "empty" else self.answer)

    class FakeAsyncClient:
        def __init__(self, models):
            self.models = models

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

    models = FakeModels()

    class FakeClient:
        def __init__(self, **_kwargs):
            self.aio = FakeAsyncClient(models)

    monkeypatch.setattr(genai, "Client", FakeClient)
    provider = GeminiTextProvider(Settings(llm_api_key="sdk-test-key", llm_timeout_seconds=0.01))

    models.answer = "sleep"
    try:
        asyncio.run(provider.generate(system_instruction="system", user_message="user"))
    except LlmTimeoutError:
        pass
    else:
        raise AssertionError("Provider timeout was not mapped")

    models.error = errors.APIError(code=429, response_json={"error": {"message": "private provider detail"}})
    try:
        asyncio.run(provider.generate(system_instruction="system", user_message="user"))
    except LlmRateLimitError:
        pass
    else:
        raise AssertionError("Gemini rate limit was not mapped")

    models.error = errors.APIError(code=503, response_json={"error": {"message": "private provider detail"}})
    try:
        asyncio.run(provider.generate(system_instruction="system", user_message="user"))
    except LlmUnavailableError:
        pass
    else:
        raise AssertionError("Gemini service failure was not mapped")

    models.error = None
    models.answer = "sdk-test-key"
    try:
        asyncio.run(provider.generate(system_instruction="system", user_message="user"))
    except LlmMalformedResponseError:
        pass
    else:
        raise AssertionError("Provider response containing the configured key was not suppressed")

    models.answer = "empty"
    try:
        asyncio.run(provider.generate(system_instruction="system", user_message="user"))
    except LlmMalformedResponseError:
        pass
    else:
        raise AssertionError("Empty Gemini response was not rejected")
