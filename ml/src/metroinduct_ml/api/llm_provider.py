"""Gemini provider and manually controlled function-call conversation."""

import asyncio
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from dataclasses import dataclass
import json
import logging
import re
from typing import Protocol

from metroinduct_ml.config import Settings

logger = logging.getLogger(__name__)

_SAFE_EXCEPTION_TYPE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
_MAX_PROVIDER_DETAIL_LENGTH = 180
_MAX_TEMP_DEBUG_MESSAGE_LENGTH = 300
_TEMP_DEBUG_MESSAGE_FALLBACK = "sanitized_provider_message_unavailable"
_SAFE_PROVIDER_STATUSES = frozenset({
    "ABORTED", "ALREADY_EXISTS", "CANCELLED", "DATA_LOSS", "DEADLINE_EXCEEDED",
    "FAILED_PRECONDITION", "INTERNAL", "INVALID_ARGUMENT", "NOT_FOUND", "OK",
    "OUT_OF_RANGE", "PERMISSION_DENIED", "RESOURCE_EXHAUSTED", "UNAUTHENTICATED",
    "UNAVAILABLE", "UNIMPLEMENTED", "UNKNOWN",
})
_SAFE_VALIDATION_DETAIL_TYPES = frozenset({
    "type.googleapis.com/google.rpc.BadRequest",
    "type.googleapis.com/google.rpc.ErrorInfo",
})
_SAFE_VALIDATION_REASONS = {
    "INVALID_ARGUMENT": "invalid_argument",
    "BAD_REQUEST": "invalid_argument",
    "INVALID_VALUE": "invalid_argument",
    "INVALID_PARAMETER": "invalid_argument",
    "INVALID_CONTENT_ROLE": "invalid_content_role",
    "INVALID_FUNCTION_RESPONSE": "invalid_function_response_format",
    "INVALID_REQUEST_CONTENTS": "invalid_request_contents",
}
_SAFE_SCHEMA_KEYWORDS = frozenset({
    "additionalProperties", "anyOf", "default", "description", "enum", "exclusiveMinimum",
    "format", "items", "maximum", "maxItems", "maxLength", "minimum", "minItems",
    "minLength", "properties", "required", "title", "type",
})
_SAFE_SCHEMA_PATH_PARTS = frozenset({
    "tools", "function_declarations", "parameters", "properties", "items", "anyOf",
    "required", "enum", "type", "description", "additionalProperties", "default",
    "format", "maximum", "maxItems", "maxLength", "minimum", "minItems", "minLength",
    "title", "get_available_demand_forecast", "calculate_demand_to_induction_plan",
    "view", "station_id", "forecast_timestamp", "limit", "passenger_load", "demand_measure",
    "demand_scope", "operating_date", "operating_hour", "timezone_name", "utc_offset_minutes",
    "nominal_capacity_per_train", "target_load_factor", "service_cycles_per_train_per_window",
    "standby_target", "train_records", "id", "type", "trainId", "depotId", "trainType",
    "passengerCapacity", "mileage", "operationalStatus", "maintenanceStatus", "maintenanceDueDate",
    "mileageLimitKm", "cleaningStatus", "lastCleaningDate", "fitnessCertificate", "status",
    "certificateId", "validFrom", "validUntil", "issuingAuthority", "operationalReadiness",
    "currentAssignment", "scheduleId", "periodStart", "periodEnd", "assignmentType",
    "activeRestrictions", "code", "active", "blocksDeployment", "criticalMaintenance",
    "standbyEligible", "dataProvenance", "currentStatus", "trackNumber", "lastMaintenanceDate",
    "updatedAt",
})
_UNKNOWN_SCHEMA_FIELD_MESSAGE = re.compile(
    r"^Invalid JSON payload received\. Unknown name [\"'](?P<field>[A-Za-z_][A-Za-z0-9_]*)[\"'] "
    r"at [\"'](?P<path>[^\"'\r\n]{1,2048})[\"']: Cannot find field\.?$"
)
_SAFE_FUNCTION_TURN_MESSAGES = {
    "Please ensure that function call turns come immediately after a user turn or after a function response turn.":
        "Gemini rejected the function-call turn ordering.",
}
_SCHEMA_PATH_FORMAT = re.compile(
    r"^[A-Za-z_][A-Za-z0-9_]*(?:\[\d{1,2}\])?(?:\.[A-Za-z_][A-Za-z0-9_]*(?:\[\d{1,2}\])?)*$"
)
_SAFE_CONTENT_VALIDATION_PATH = re.compile(
    r"^contents\[(?P<content_index>[0-9])\]\.(?:role|parts\[(?P<part_index>[0-9])\]\."
    r"(?:functionResponse(?:\.(?:name|id|response))?|functionCall(?:\.(?:name|id|args))?))$"
)
_INVALID_VALUE_MESSAGE = re.compile(
    r"^Invalid value at ['\"](?P<path>[^'\"\r\n]{1,512})['\"] "
    r"\((?P<value_type>TYPE_[A-Z]+)\), (?P<value>[^\r\n]{1,4096})\.?$"
)
_SAFE_PROVIDER_VALUE_TYPES = frozenset({
    "TYPE_ARRAY", "TYPE_BOOLEAN", "TYPE_INTEGER", "TYPE_NULL", "TYPE_NUMBER",
    "TYPE_OBJECT", "TYPE_STRING",
})
_SAFE_ROLE_RESPONSE_ERROR = re.compile(
    r"^Content with role ['\"](?:user|model|tool|function)['\"] can't contain "
    r"['\"]functionResponse['\"] part\.?$"
)
_SAFE_TEMP_DEBUG_MESSAGES = {
    "Request contains an invalid argument.": "Gemini reported an invalid argument.",
    "Please use valid role: user, model.": "Gemini rejected the content role.",
}
_DIAGNOSTIC_MESSAGES = {
    "AUTHENTICATION_ERROR": "Gemini rejected authentication.",
    "PERMISSION_ERROR": "Gemini denied permission for the request.",
    "MODEL_NOT_FOUND": "The requested model or resource was not found.",
    "RATE_LIMIT": "Gemini rate or quota limits prevented the request.",
    "TIMEOUT": "The Gemini request timed out.",
    "NETWORK_ERROR": "A network transport error prevented the Gemini request.",
    "INVALID_REQUEST": "Gemini rejected the request parameters.",
    "PROVIDER_ERROR": "Gemini returned a provider error.",
    "RESPONSE_ERROR": "The Gemini response was missing or unusable.",
    "UNKNOWN_ERROR": "The Gemini operation failed with an unclassified error.",
}


def _safe_structured_validation_details(raw_details: object) -> dict[str, object]:
    """Extract only allowlisted validation paths/reasons; never copy provider text or values."""
    result: dict[str, object] = {"structured_validation_category": "structured_validation_details_unavailable"}
    if not isinstance(raw_details, dict):
        return result

    error_body = raw_details.get("error")
    envelope = error_body if isinstance(error_body, dict) else raw_details
    detail_items = envelope.get("details")
    if not isinstance(detail_items, list):
        return result

    field_paths: set[str] = set()
    categories: set[str] = set()
    for item in detail_items[:8]:
        if not isinstance(item, dict) or item.get("@type") not in _SAFE_VALIDATION_DETAIL_TYPES:
            continue

        reason = item.get("reason")
        if isinstance(reason, str) and reason in _SAFE_VALIDATION_REASONS:
            categories.add(_SAFE_VALIDATION_REASONS[reason])
            result["provider_reason"] = reason

        violations = item.get("fieldViolations")
        if not isinstance(violations, list):
            continue
        for violation in violations[:8]:
            if not isinstance(violation, dict):
                continue
            field_path = violation.get("field")
            if not isinstance(field_path, str) or not _SAFE_CONTENT_VALIDATION_PATH.fullmatch(field_path):
                continue
            field_paths.add(field_path)
            if field_path.endswith(".role"):
                categories.add("invalid_content_role")
            elif ".functionResponse" in field_path:
                categories.add("invalid_function_response_format")
            else:
                categories.add("invalid_request_contents")

            violation_reason = violation.get("reason")
            if isinstance(violation_reason, str) and violation_reason in _SAFE_VALIDATION_REASONS:
                categories.add(_SAFE_VALIDATION_REASONS[violation_reason])
                result["provider_reason"] = violation_reason

    if field_paths:
        result["provider_field_paths"] = sorted(field_paths)[:8]
    if categories:
        # Prefer a specific path category over the generic provider reason.
        result["structured_validation_category"] = next(
            (category for category in (
                "invalid_content_role",
                "invalid_function_response_format",
                "invalid_request_contents",
            ) if category in categories),
            sorted(categories)[0],
        )
    return result


def _sanitize_temp_debug_provider_message(message: object) -> str:
    """Translate recognized provider templates into safe text; reject all other prose."""
    if not isinstance(message, str) or not message or len(message) > 8_192:
        return _TEMP_DEBUG_MESSAGE_FALLBACK

    safe_message = _SAFE_TEMP_DEBUG_MESSAGES.get(message)
    if safe_message is not None:
        return safe_message[:_MAX_TEMP_DEBUG_MESSAGE_LENGTH]
    safe_function_message = _SAFE_FUNCTION_TURN_MESSAGES.get(message)
    if safe_function_message is not None:
        return safe_function_message[:_MAX_TEMP_DEBUG_MESSAGE_LENGTH]
    if _SAFE_ROLE_RESPONSE_ERROR.fullmatch(message):
        return "Gemini rejected a functionResponse part for the content role."

    match = _INVALID_VALUE_MESSAGE.fullmatch(message)
    if match is not None:
        path = match.group("path")
        value_type = match.group("value_type")
        if (
            _SAFE_CONTENT_VALIDATION_PATH.fullmatch(path)
            and value_type in _SAFE_PROVIDER_VALUE_TYPES
        ):
            # Never emit the supplied value; it can contain request or credential data.
            safe_message = f"Gemini rejected a {value_type} value at '{path}'; supplied value redacted."
            return safe_message[:_MAX_TEMP_DEBUG_MESSAGE_LENGTH]

    schema_match = _UNKNOWN_SCHEMA_FIELD_MESSAGE.fullmatch(message)
    if schema_match is not None:
        field = schema_match.group("field")
        path = schema_match.group("path")
        path_parts = re.findall(r"[A-Za-z_][A-Za-z0-9_]*|(?<=\[)\d+(?=\])", path)
        if (
            field in _SAFE_SCHEMA_KEYWORDS
            and _SCHEMA_PATH_FORMAT.fullmatch(path)
            and all(part in _SAFE_SCHEMA_PATH_PARTS or part.isdigit() for part in path_parts)
            and all(not part.isdigit() or int(part) <= 9 for part in path_parts)
        ):
            safe_message = f"Unsupported schema field '{field}' at '{path}'."
            return safe_message[:_MAX_TEMP_DEBUG_MESSAGE_LENGTH]

    return _TEMP_DEBUG_MESSAGE_FALLBACK


def _temporary_followup_error_message(error: BaseException) -> str:
    """Read only the SDK's message field; never inspect response or details here."""
    try:
        from google.genai.errors import APIError
    except ImportError:
        return _TEMP_DEBUG_MESSAGE_FALLBACK
    if not isinstance(error, APIError):
        return _TEMP_DEBUG_MESSAGE_FALLBACK
    try:
        message = error.message
    except Exception:
        message = None
    return _sanitize_temp_debug_provider_message(message)


def _safe_provider_error_details(error: BaseException) -> dict[str, object]:
    """Extract a tiny allowlisted subset from the SDK error; never inspect its body or repr."""
    try:
        from google.genai.errors import APIError
    except ImportError:
        return {}
    if not isinstance(error, APIError):
        return {}

    safe_details: dict[str, object] = {}
    try:
        provider_status = error.status
    except Exception:
        provider_status = None
    if isinstance(provider_status, str) and provider_status in _SAFE_PROVIDER_STATUSES:
        safe_details["provider_status"] = provider_status

    try:
        http_status = error.code
    except Exception:
        http_status = None
    if type(http_status) is int and http_status == 400 and provider_status == "INVALID_ARGUMENT":
        try:
            raw_details = error.details
        except Exception:
            raw_details = None
        safe_details.update(_safe_structured_validation_details(raw_details))

    # APIError.message is structured separately by google-genai, but may still echo
    # request values. Accept only its exact schema-validation form and known schema tokens.
    try:
        message = error.message
    except Exception:
        message = None
    if not isinstance(message, str) or len(message) > 8_192:
        return safe_details
    safe_function_message = _SAFE_FUNCTION_TURN_MESSAGES.get(message)
    if safe_function_message is not None:
        safe_details["provider_message"] = safe_function_message
        return safe_details
    match = _UNKNOWN_SCHEMA_FIELD_MESSAGE.fullmatch(message)
    if match is None:
        return safe_details
    schema_field = match.group("field")
    path = match.group("path")
    if schema_field not in _SAFE_SCHEMA_KEYWORDS or not _SCHEMA_PATH_FORMAT.fullmatch(path):
        return safe_details
    path_parts = re.findall(r"[A-Za-z_][A-Za-z0-9_]*|(?<=\[)\d+(?=\])", path)
    if any(part not in _SAFE_SCHEMA_PATH_PARTS and not part.isdigit() for part in path_parts):
        return safe_details
    if any(part.isdigit() and int(part) > 9 for part in path_parts):
        return safe_details

    detail = f"Unsupported schema field '{schema_field}' at '{path}'."
    safe_details["provider_detail"] = detail[:_MAX_PROVIDER_DETAIL_LENGTH]
    safe_details["provider_message"] = safe_details["provider_detail"]
    return safe_details


def _classify_gemini_failure(error: BaseException, http_status: int | None = None) -> str:
    """Classify only from safe HTTP status codes and known exception types."""
    status_categories = {
        400: "INVALID_REQUEST",
        401: "AUTHENTICATION_ERROR",
        403: "PERMISSION_ERROR",
        404: "MODEL_NOT_FOUND",
        408: "TIMEOUT",
        429: "RATE_LIMIT",
        504: "TIMEOUT",
    }
    if http_status is not None:
        if http_status in status_categories:
            return status_categories[http_status]
        if 500 <= http_status <= 599:
            return "PROVIDER_ERROR"
        return "PROVIDER_ERROR"

    if isinstance(error, (TimeoutError, LlmTimeoutError)):
        return "TIMEOUT"
    if isinstance(error, LlmRateLimitError):
        return "RATE_LIMIT"
    if isinstance(error, LlmMalformedResponseError):
        return "RESPONSE_ERROR"
    if isinstance(error, LlmUnavailableError):
        return "PROVIDER_ERROR"

    try:
        import httpx
    except ImportError:
        return "UNKNOWN_ERROR"
    if isinstance(error, httpx.TimeoutException):
        return "TIMEOUT"
    if isinstance(error, httpx.TransportError):
        return "NETWORK_ERROR"
    return "UNKNOWN_ERROR"


def _log_gemini_failure(
    error: BaseException,
    *,
    phase: str,
    http_status: int | None = None,
    request_phase: str | None = None,
    tool_metadata: dict[str, object] | None = None,
) -> None:
    """Emit a fixed-field JSON diagnostic without exception or request contents."""
    safe_status = http_status if type(http_status) is int and 100 <= http_status <= 599 else None
    category = _classify_gemini_failure(error, safe_status)
    exception_type = type(error).__name__
    if not _SAFE_EXCEPTION_TYPE.fullmatch(exception_type):
        exception_type = "UnknownException"
    if phase not in {"client_initialization", "request_execution", "response_processing"}:
        phase = "unknown"
    event = {
        "provider": "Gemini",
        "failure_category": category,
        "http_status": safe_status,
        "exception_type": exception_type,
        "phase": phase,
        "diagnostic": _DIAGNOSTIC_MESSAGES[category],
    }
    if request_phase in {"initial_request", "tool_follow_up"}:
        event["request_phase"] = request_phase
    if tool_metadata is not None:
        event.update(tool_metadata)
    safe_provider_details = _safe_provider_error_details(error)
    if (
        safe_status == 400
        and request_phase == "tool_follow_up"
        and safe_provider_details.get("provider_status") == "INVALID_ARGUMENT"
    ):
        event["temporary_provider_message"] = _temporary_followup_error_message(error)
    event.update(safe_provider_details)
    logger.warning("gemini_provider_failure %s", json.dumps(event, separators=(",", ":"), sort_keys=True))


class LlmProviderError(Exception):
    """Base error with a safe public classification; provider details stay private."""


class LlmNotConfiguredError(LlmProviderError):
    pass


class LlmTimeoutError(LlmProviderError):
    pass


class LlmRateLimitError(LlmProviderError):
    pass


class LlmUnavailableError(LlmProviderError):
    pass


class LlmMalformedResponseError(LlmProviderError):
    pass


@dataclass(frozen=True)
class ModelFunctionCall:
    name: object
    arguments: object
    call_id: object = None


@dataclass(frozen=True)
class ModelTurn:
    text: str | None = None
    function_calls: tuple[ModelFunctionCall, ...] = ()


@dataclass(frozen=True)
class ModelToolResponse:
    name: str
    response: dict[str, object]
    call_id: str | None = None


class AgentConversation(Protocol):
    async def next_turn(self, *, tool_response: ModelToolResponse | None = None) -> ModelTurn: ...


class TextGenerationProvider(Protocol):
    async def generate(self, *, system_instruction: str, user_message: str) -> str: ...

    def open_conversation(
        self,
        *,
        system_instruction: str,
        user_message: str,
        tools: list[dict[str, object]],
    ) -> AbstractAsyncContextManager[AgentConversation]: ...


class GeminiTextProvider:
    """Gemini text and manual function calling; Python functions are never SDK tools."""

    def __init__(self, settings: Settings):
        if not settings.llm_api_key:
            raise LlmNotConfiguredError
        self._api_key = settings.llm_api_key
        self.model = settings.llm_model
        self.timeout_seconds = settings.llm_timeout_seconds

    async def generate(self, *, system_instruction: str, user_message: str) -> str:
        async with self.open_conversation(
            system_instruction=system_instruction,
            user_message=user_message,
            tools=[],
        ) as conversation:
            turn = await conversation.next_turn()
        if turn.function_calls or not isinstance(turn.text, str) or not turn.text.strip():
            raise LlmMalformedResponseError
        return turn.text.strip()

    @asynccontextmanager
    async def open_conversation(
        self,
        *,
        system_instruction: str,
        user_message: str,
        tools: list[dict[str, object]],
    ):
        try:
            from google import genai
            from google.genai import errors, types
        except ImportError as error:
            _log_gemini_failure(error, phase="client_initialization")
            raise LlmUnavailableError from error

        phase = "client_initialization"
        conversation = None
        try:
            client = genai.Client(
                api_key=self._api_key,
                http_options=types.HttpOptions(
                    timeout=int(self.timeout_seconds * 1_000),
                    retry_options=types.HttpRetryOptions(attempts=1),
                ),
            )
            async with client.aio as async_client:
                conversation = _GeminiConversation(
                    async_client=async_client,
                    types=types,
                    model=self.model,
                    timeout_seconds=self.timeout_seconds,
                    api_key=self._api_key,
                    system_instruction=system_instruction,
                    user_message=user_message,
                    declarations=tools,
                )
                phase = conversation.phase
                try:
                    yield conversation
                finally:
                    phase = conversation.phase
        except TimeoutError as error:
            _log_gemini_failure(error, phase=phase, **_conversation_diagnostics(conversation))
            raise LlmTimeoutError from error
        except errors.APIError as error:
            status_code = error.code if type(error.code) is int else None
            _log_gemini_failure(
                error,
                phase=phase,
                http_status=status_code,
                **_conversation_diagnostics(conversation),
            )
            if status_code == 429:
                raise LlmRateLimitError from error
            if status_code in (408, 504):
                raise LlmTimeoutError from error
            raise LlmUnavailableError from error
        except LlmProviderError as error:
            _log_gemini_failure(error, phase=phase, **_conversation_diagnostics(conversation))
            raise
        except Exception as error:
            # SDK, transport, and parsing details never escape to the API boundary.
            _log_gemini_failure(error, phase=phase, **_conversation_diagnostics(conversation))
            raise LlmUnavailableError from error


def _conversation_diagnostics(conversation) -> dict[str, object]:
    if conversation is None:
        return {}
    return {
        "request_phase": conversation.request_phase,
        "tool_metadata": conversation.tool_metadata,
    }


def _tool_response_metadata(tool_response: ModelToolResponse | None) -> dict[str, object]:
    if tool_response is None:
        return {
            "contains_function_response": False,
            "tool_name": None,
            "function_call_id_present": False,
            "function_response_size_bytes": None,
        }

    tool_name = tool_response.name
    if not isinstance(tool_name, str) or not re.fullmatch(r"[a-z][a-z0-9_]{0,63}", tool_name):
        tool_name = "unrecognized_tool"
    try:
        response_size = len(json.dumps(
            tool_response.response,
            ensure_ascii=False,
            allow_nan=False,
            separators=(",", ":"),
        ).encode("utf-8"))
    except (TypeError, ValueError, UnicodeError):
        response_size = None
    return {
        "contains_function_response": True,
        "tool_name": tool_name,
        "function_call_id_present": isinstance(tool_response.call_id, str) and bool(tool_response.call_id.strip()),
        "function_response_size_bytes": response_size,
    }


class _GeminiConversation:
    def __init__(
        self,
        *,
        async_client,
        types,
        model: str,
        timeout_seconds: float,
        api_key: str,
        system_instruction: str,
        user_message: str,
        declarations: list[dict[str, object]],
    ):
        self._client = async_client
        self._types = types
        self._model = model
        self._timeout_seconds = timeout_seconds
        self._api_key = api_key
        self._system_instruction = system_instruction
        self._user_message = user_message
        self._declarations = declarations
        self._history = []
        self._started = False
        self.phase = "request_execution"
        self.request_phase = "initial_request"
        self.tool_metadata = _tool_response_metadata(None)

    async def next_turn(self, *, tool_response: ModelToolResponse | None = None) -> ModelTurn:
        self.phase = "request_execution"
        types = self._types
        if not self._started:
            self.request_phase = "initial_request"
            self.tool_metadata = _tool_response_metadata(None)
            self._history.append(types.Content(role="user", parts=[types.Part.from_text(text=self._user_message)]))
            self._started = True
        elif tool_response is not None:
            self.request_phase = "tool_follow_up"
            self.tool_metadata = _tool_response_metadata(tool_response)
            function_response = types.FunctionResponse(
                id=tool_response.call_id,
                name=tool_response.name,
                response=tool_response.response,
            )
            self._history.append(types.Content(role="tool", parts=[types.Part(function_response=function_response)]))
        else:
            raise LlmMalformedResponseError

        sdk_tools = None
        if self._declarations:
            sdk_declarations = [
                types.FunctionDeclaration(
                    name=declaration["name"],
                    description=declaration["description"],
                    parameters_json_schema=declaration["parameters_json_schema"],
                )
                for declaration in self._declarations
            ]
            sdk_tools = [types.Tool(function_declarations=sdk_declarations)]

        response = await asyncio.wait_for(
            self._client.models.generate_content(
                model=self._model,
                contents=self._history,
                config=types.GenerateContentConfig(
                    system_instruction=self._system_instruction,
                    temperature=0.2,
                    max_output_tokens=1_024,
                    tools=sdk_tools,
                    automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
                ),
            ),
            timeout=self._timeout_seconds,
        )
        self.phase = "response_processing"
        candidates = getattr(response, "candidates", None)
        if not candidates or getattr(candidates[0], "content", None) is None:
            raise LlmMalformedResponseError
        self._history.append(candidates[0].content)

        try:
            raw_calls = response.function_calls or []
        except Exception as error:
            raise LlmMalformedResponseError from error
        if raw_calls:
            return ModelTurn(function_calls=tuple(
                ModelFunctionCall(
                    name=getattr(call, "name", None),
                    arguments=getattr(call, "args", None),
                    call_id=getattr(call, "id", None),
                )
                for call in raw_calls
            ))

        try:
            text = response.text
        except Exception as error:
            raise LlmMalformedResponseError from error
        if not isinstance(text, str) or not text.strip() or self._api_key in text:
            raise LlmMalformedResponseError
        return ModelTurn(text=text.strip())


def create_llm_provider(settings: Settings) -> TextGenerationProvider:
    if settings.llm_provider != "gemini":
        raise LlmUnavailableError
    return GeminiTextProvider(settings)
