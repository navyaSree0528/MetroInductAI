"""Safe Gemini diagnostic classification and logging tests; no live calls."""

import asyncio
import json
import logging
from types import SimpleNamespace

import httpx
import pytest
from google import genai
from google.genai import errors

from metroinduct_ml.api.llm_provider import (
    GeminiTextProvider,
    LlmMalformedResponseError,
    LlmUnavailableError,
    _classify_gemini_failure,
    _log_gemini_failure,
    _sanitize_temp_debug_provider_message,
    _tool_response_metadata,
    ModelToolResponse,
)
from metroinduct_ml.config import Settings


@pytest.mark.parametrize(
    ("status", "expected"),
    [
        (400, "INVALID_REQUEST"),
        (401, "AUTHENTICATION_ERROR"),
        (403, "PERMISSION_ERROR"),
        (404, "MODEL_NOT_FOUND"),
        (408, "TIMEOUT"),
        (429, "RATE_LIMIT"),
        (500, "PROVIDER_ERROR"),
        (503, "PROVIDER_ERROR"),
        (504, "TIMEOUT"),
    ],
)
def test_sdk_http_statuses_have_conservative_diagnostic_categories(status, expected) -> None:
    error = errors.APIError(code=status, response_json={"error": {"message": "private response detail"}})
    assert _classify_gemini_failure(error, status) == expected


def _diagnostic_event(caplog):
    record = next(item for item in caplog.records if item.message.startswith("gemini_provider_failure "))
    return json.loads(record.message.removeprefix("gemini_provider_failure "))


def test_safe_structured_schema_validation_message_is_reduced_to_allowlisted_detail(caplog) -> None:
    error = errors.ClientError(
        code=400,
        response_json={"error": {
            "status": "INVALID_ARGUMENT",
            "message": "Invalid JSON payload received. Unknown name \"exclusiveMinimum\" at "
                       "'tools[0].function_declarations[1].parameters.properties.nominal_capacity_per_train': "
                       "Cannot find field.",
            "details": [{"private": "must not be read or logged"}],
        }},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(error, phase="request_execution", http_status=400)

    event = _diagnostic_event(caplog)
    assert event["http_status"] == 400
    assert event["provider_status"] == "INVALID_ARGUMENT"
    assert event["provider_detail"] == (
        "Unsupported schema field 'exclusiveMinimum' at "
        "'tools[0].function_declarations[1].parameters.properties.nominal_capacity_per_train'."
    )
    assert "private" not in caplog.text


def test_safe_function_turn_error_message_is_allowlisted(caplog) -> None:
    error = errors.ClientError(
        code=400,
        response_json={"error": {
            "status": "INVALID_ARGUMENT",
            "message": "Please ensure that function call turns come immediately after a user turn or after a function response turn.",
        }},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(error, phase="request_execution", http_status=400)

    event = _diagnostic_event(caplog)
    assert event["provider_status"] == "INVALID_ARGUMENT"
    assert event["provider_message"] == "Gemini rejected the function-call turn ordering."
    assert "Please ensure" not in caplog.text


def test_sensitive_content_in_provider_error_is_not_logged(caplog) -> None:
    secret = "AIza-sensitive-key"
    prompt = "confidential passenger message"
    error = errors.ClientError(
        code=400,
        response_json={"error": {
            "status": "INVALID_ARGUMENT",
            "message": f"Invalid JSON payload received. Unknown name \"{secret}\" at '{prompt}': Cannot find field.",
        }},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(error, phase="request_execution", http_status=400)

    event = _diagnostic_event(caplog)
    assert event["provider_status"] == "INVALID_ARGUMENT"
    assert "provider_detail" not in event
    assert secret not in caplog.text
    assert prompt not in caplog.text


def test_missing_structured_provider_fields_falls_back_to_safe_diagnostic(caplog) -> None:
    error = errors.ClientError(code=400, response_json={})

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(error, phase="request_execution", http_status=400)

    event = _diagnostic_event(caplog)
    assert event["http_status"] == 400
    assert "provider_status" not in event
    assert "provider_detail" not in event


@pytest.mark.parametrize(
    ("detail_type", "field_path", "expected_category"),
    [
        (
            "type.googleapis.com/google.rpc.BadRequest",
            "contents[2].role",
            "invalid_content_role",
        ),
        (
            "type.googleapis.com/google.rpc.BadRequest",
            "contents[2].parts[0].functionResponse.name",
            "invalid_function_response_format",
        ),
    ],
)
def test_structured_bad_request_logs_only_allowlisted_path_and_category(
    caplog, detail_type, field_path, expected_category
) -> None:
    secret = "private prompt and tool output"
    error = errors.ClientError(
        code=400,
        response_json={"error": {
            "status": "INVALID_ARGUMENT",
            "message": secret,
            "details": [{
                "@type": detail_type,
                "fieldViolations": [{"field": field_path, "description": secret}],
                "requestPayload": {"private": secret},
            }],
        }},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(
            error,
            phase="request_execution",
            http_status=400,
            request_phase="tool_follow_up",
        )

    event = _diagnostic_event(caplog)
    assert event["provider_field_paths"] == [field_path]
    assert event["structured_validation_category"] == expected_category
    assert event["request_phase"] == "tool_follow_up"
    assert secret not in caplog.text
    assert "requestPayload" not in caplog.text


def test_structured_error_info_reason_is_allowlisted(caplog) -> None:
    error = errors.ClientError(
        code=400,
        response_json={"error": {
            "status": "INVALID_ARGUMENT",
            "details": [{
                "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                "reason": "INVALID_FUNCTION_RESPONSE",
                "domain": "untrusted.example",
                "metadata": {"private": "must not be logged"},
            }],
        }},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(error, phase="request_execution", http_status=400)

    event = _diagnostic_event(caplog)
    assert event["provider_reason"] == "INVALID_FUNCTION_RESPONSE"
    assert event["structured_validation_category"] == "invalid_function_response_format"
    assert "untrusted.example" not in caplog.text
    assert "must not be logged" not in caplog.text


def test_unrecognized_structured_provider_detail_uses_fixed_fallback(caplog) -> None:
    secret = "untrusted detail text"
    error = errors.ClientError(
        code=400,
        response_json={"error": {
            "status": "INVALID_ARGUMENT",
            "details": [{"@type": "type.googleapis.com/private.CustomError", "secret": secret}],
        }},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(error, phase="request_execution", http_status=400)

    event = _diagnostic_event(caplog)
    assert event["structured_validation_category"] == "structured_validation_details_unavailable"
    assert "provider_field_paths" not in event
    assert "provider_reason" not in event
    assert secret not in caplog.text
    assert "private.CustomError" not in caplog.text


def test_unvalidated_field_path_and_description_are_never_logged(caplog) -> None:
    secret = "private_tool_output_field"
    error = errors.ClientError(
        code=400,
        response_json={"error": {
            "status": "INVALID_ARGUMENT",
            "details": [{
                "@type": "type.googleapis.com/google.rpc.BadRequest",
                "fieldViolations": [{
                    "field": f"contents[2].parts[0].functionResponse.response.{secret}",
                    "description": secret,
                }],
            }],
        }},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(error, phase="request_execution", http_status=400)

    event = _diagnostic_event(caplog)
    assert event["structured_validation_category"] == "structured_validation_details_unavailable"
    assert "provider_field_paths" not in event
    assert secret not in caplog.text


@pytest.mark.parametrize("details", [None, "malformed", ["not-an-object"], {"details": "not-a-list"}])
def test_missing_or_malformed_structured_details_use_fixed_fallback(caplog, details) -> None:
    error = errors.ClientError(
        code=400,
        response_json={"error": {"status": "INVALID_ARGUMENT", "details": details}},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(error, phase="request_execution", http_status=400)

    event = _diagnostic_event(caplog)
    assert event["structured_validation_category"] == "structured_validation_details_unavailable"
    assert "provider_field_paths" not in event
    assert "provider_reason" not in event


def test_temporary_followup_message_redacts_entire_supplied_value(caplog) -> None:
    api_key = "AIzaSyD-private-token"
    authorization = "Bearer private-authorization-token"
    prompt_and_tool_data = "User asked: private prompt; tool output: private forecast"
    raw_message = (
        "Invalid value at 'contents[2].parts[0].functionResponse.response' "
        f"(TYPE_STRING), \"{api_key} {authorization} {prompt_and_tool_data}\""
    )
    error = errors.ClientError(
        code=400,
        response_json={"error": {"status": "INVALID_ARGUMENT", "message": raw_message}},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(
            error,
            phase="request_execution",
            http_status=400,
            request_phase="tool_follow_up",
        )

    event = _diagnostic_event(caplog)
    assert event["temporary_provider_message"] == (
        "Gemini rejected a TYPE_STRING value at "
        "'contents[2].parts[0].functionResponse.response'; supplied value redacted."
    )
    for sensitive in (api_key, authorization, prompt_and_tool_data, raw_message):
        assert sensitive not in caplog.text


def test_temporary_followup_message_has_strict_300_character_limit() -> None:
    safe_path = ".".join(["properties", "passenger_load"] * 40)
    message = (
        "Invalid JSON payload received. Unknown name \"exclusiveMinimum\" at "
        f"'tools[0].function_declarations[1].parameters.{safe_path}': Cannot find field."
    )

    sanitized = _sanitize_temp_debug_provider_message(message)

    assert len(sanitized) == 300
    assert sanitized.startswith("Unsupported schema field 'exclusiveMinimum'")


def test_empty_temporary_provider_message_uses_fixed_fallback() -> None:
    assert _sanitize_temp_debug_provider_message("") == "sanitized_provider_message_unavailable"
    assert _sanitize_temp_debug_provider_message(None) == "sanitized_provider_message_unavailable"


def test_unsafe_temporary_provider_message_uses_fixed_fallback(caplog) -> None:
    private_content = "private user prompt and forecast payload"
    authorization = "Authorization: Bearer secret-value"
    message = f"Invalid request caused by {private_content}; {authorization}"
    error = errors.ClientError(
        code=400,
        response_json={"error": {"status": "INVALID_ARGUMENT", "message": message}},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(
            error,
            phase="request_execution",
            http_status=400,
            request_phase="tool_follow_up",
        )

    event = _diagnostic_event(caplog)
    assert event["temporary_provider_message"] == "sanitized_provider_message_unavailable"
    assert private_content not in caplog.text
    assert authorization not in caplog.text


@pytest.mark.parametrize(
    ("http_status", "provider_status", "request_phase"),
    [
        (400, "INVALID_ARGUMENT", "initial_request"),
        (400, "PERMISSION_DENIED", "tool_follow_up"),
        (401, "INVALID_ARGUMENT", "tool_follow_up"),
    ],
)
def test_temporary_provider_message_is_not_logged_outside_exact_scope(
    caplog, http_status, provider_status, request_phase
) -> None:
    error = errors.ClientError(
        code=http_status,
        response_json={"error": {
            "status": provider_status,
            "message": "Please use valid role: user, model.",
        }},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(
            error, phase="request_execution", http_status=http_status, request_phase=request_phase
        )

    assert "temporary_provider_message" not in _diagnostic_event(caplog)


def test_unexpected_exception_attributes_are_never_used_for_provider_details(caplog) -> None:
    class UnexpectedProviderError(Exception):
        status = "INVALID_ARGUMENT"
        message = "Invalid JSON payload received. Unknown name \"exclusiveMinimum\" at 'tools[0]': Cannot find field."

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(UnexpectedProviderError("must remain hidden"), phase="request_execution")

    event = _diagnostic_event(caplog)
    assert event["failure_category"] == "UNKNOWN_ERROR"
    assert "provider_status" not in event
    assert "provider_detail" not in event
    assert "must remain hidden" not in caplog.text


def test_safe_provider_detail_is_truncated_to_strict_length_limit(caplog) -> None:
    safe_path = ".".join(["properties", "passenger_load"] * 40)
    message = (
        "Invalid JSON payload received. Unknown name \"exclusiveMinimum\" at "
        f"'tools[0].function_declarations[1].parameters.{safe_path}': Cannot find field."
    )
    error = errors.ClientError(
        code=400,
        response_json={"error": {"status": "INVALID_ARGUMENT", "message": message}},
    )

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(error, phase="request_execution", http_status=400)

    detail = _diagnostic_event(caplog)["provider_detail"]
    assert len(detail) == 180
    assert detail.startswith("Unsupported schema field 'exclusiveMinimum'")


def test_network_timeout_and_unknown_exception_types_are_classified_safely() -> None:
    assert _classify_gemini_failure(httpx.ConnectError("private connection detail")) == "NETWORK_ERROR"
    assert _classify_gemini_failure(httpx.ReadTimeout("private timeout detail")) == "TIMEOUT"
    assert _classify_gemini_failure(RuntimeError("private request and key data")) == "UNKNOWN_ERROR"


def test_sdk_error_log_has_safe_status_and_no_provider_or_request_content(monkeypatch, caplog) -> None:
    secret_key = "api-key-must-not-appear"
    private_prompt = "user-prompt-must-not-appear"
    private_response = "raw-provider-body-must-not-appear"

    class FakeModels:
        async def generate_content(self, **_kwargs):
            raise errors.ClientError(
                code=401,
                response_json={"error": {"message": f"{private_response} {secret_key} {private_prompt}"}},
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
    provider = GeminiTextProvider(Settings(llm_api_key=secret_key, llm_timeout_seconds=1))

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        with pytest.raises(LlmUnavailableError):
            asyncio.run(provider.generate(system_instruction="private system prompt", user_message=private_prompt))

    record = next(item for item in caplog.records if item.message.startswith("gemini_provider_failure "))
    event = json.loads(record.message.removeprefix("gemini_provider_failure "))
    assert event == {
        "contains_function_response": False,
        "diagnostic": "Gemini rejected authentication.",
        "exception_type": "ClientError",
        "failure_category": "AUTHENTICATION_ERROR",
        "function_call_id_present": False,
        "function_response_size_bytes": None,
        "http_status": 401,
        "phase": "request_execution",
        "provider": "Gemini",
        "request_phase": "initial_request",
        "tool_name": None,
    }
    for sensitive_value in (secret_key, private_prompt, private_response, "private system prompt"):
        assert sensitive_value not in caplog.text


def test_api_error_contract_remains_safe_and_unchanged_with_provider_diagnostics(monkeypatch, caplog) -> None:
    from test_agent_api import _request, _valid_request

    secret_key = "api-key-must-not-appear"
    private_prompt = "private user prompt"
    private_response = "raw response must not appear"

    class FakeModels:
        async def generate_content(self, **_kwargs):
            raise errors.ClientError(
                code=403,
                response_json={"error": {"message": f"{private_response} {secret_key} {private_prompt}"}},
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
    monkeypatch.setenv("METROINDUCT_LLM_API_KEY", secret_key)
    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        response = _request("POST", "/api/v1/agent/run", json_body=_valid_request())

    body = response.json()
    assert response.status_code == 503
    assert body["requestId"] == "test-request-1"
    assert body["status"] == "failed"
    assert body["error"] == {
        "code": "LLM_UNAVAILABLE",
        "category": "AGENT",
        "message": "The conversational provider is temporarily unavailable.",
    }
    for sensitive_value in (secret_key, private_prompt, private_response):
        assert sensitive_value not in response.text
        assert sensitive_value not in caplog.text


def test_tool_followup_failure_logs_only_safe_request_metadata(caplog) -> None:
    secret = "private forecast payload and call id"
    response = ModelToolResponse(
        name="get_available_demand_forecast",
        call_id=secret,
        response={"output": {"sensitive": secret}},
    )
    metadata = _tool_response_metadata(response)
    error = errors.ClientError(code=400, response_json={"error": {
        "status": "INVALID_ARGUMENT",
        "message": f"Rejected: {secret}",
    }})

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(
            error,
            phase="request_execution",
            http_status=400,
            request_phase="tool_follow_up",
            tool_metadata=metadata,
        )

    event = _diagnostic_event(caplog)
    assert event["request_phase"] == "tool_follow_up"
    assert event["contains_function_response"] is True
    assert event["tool_name"] == "get_available_demand_forecast"
    assert event["function_call_id_present"] is True
    assert event["function_response_size_bytes"] == len(
        json.dumps({"output": {"sensitive": secret}}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    )
    assert event["provider_status"] == "INVALID_ARGUMENT"
    assert secret not in caplog.text


def test_initial_request_failure_has_no_tool_response_metadata(caplog) -> None:
    error = errors.ClientError(code=400, response_json={"error": {"message": "private detail"}})

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        _log_gemini_failure(
            error,
            phase="request_execution",
            http_status=400,
            request_phase="initial_request",
            tool_metadata=_tool_response_metadata(None),
        )

    event = _diagnostic_event(caplog)
    assert event["request_phase"] == "initial_request"
    assert event["contains_function_response"] is False
    assert event["tool_name"] is None
    assert event["function_call_id_present"] is False
    assert event["function_response_size_bytes"] is None


def test_client_initialization_failure_logs_only_safe_metadata(monkeypatch, caplog) -> None:
    secret = "credential and prompt must stay private"

    class FakeClient:
        def __init__(self, **_kwargs):
            raise RuntimeError(secret)

    monkeypatch.setattr(genai, "Client", FakeClient)
    provider = GeminiTextProvider(Settings(llm_api_key="test-key", llm_timeout_seconds=1))

    with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
        with pytest.raises(LlmUnavailableError):
            asyncio.run(provider.generate(system_instruction="system-private", user_message="prompt-private"))

    record = next(item for item in caplog.records if item.message.startswith("gemini_provider_failure "))
    event = json.loads(record.message.removeprefix("gemini_provider_failure "))
    assert event["failure_category"] == "UNKNOWN_ERROR"
    assert event["exception_type"] == "RuntimeError"
    assert event["http_status"] is None
    assert event["phase"] == "client_initialization"
    for sensitive_value in (secret, "system-private", "prompt-private", "test-key"):
        assert sensitive_value not in caplog.text


def test_unusable_sdk_response_is_logged_as_response_processing(caplog) -> None:
    class FakeModels:
        async def generate_content(self, **_kwargs):
            return SimpleNamespace(text=None, candidates=[], function_calls=[])

    class FakeAsyncClient:
        models = FakeModels()

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

    class FakeClient:
        def __init__(self, **_kwargs):
            self.aio = FakeAsyncClient()

    # Replace the SDK client without making a provider request.
    original_client = genai.Client
    genai.Client = FakeClient
    try:
        provider = GeminiTextProvider(Settings(llm_api_key="test-key", llm_timeout_seconds=1))
        with caplog.at_level(logging.WARNING, logger="metroinduct_ml.api.llm_provider"):
            with pytest.raises(LlmMalformedResponseError):
                asyncio.run(provider.generate(system_instruction="system", user_message="user"))
    finally:
        genai.Client = original_client

    record = next(item for item in caplog.records if item.message.startswith("gemini_provider_failure "))
    event = json.loads(record.message.removeprefix("gemini_provider_failure "))
    assert event["failure_category"] == "RESPONSE_ERROR"
    assert event["http_status"] is None
    assert event["phase"] == "response_processing"
    assert "system" not in caplog.text
    assert "user" not in caplog.text

