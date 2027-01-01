"""Pydantic models for the Task 22 versioned agent API contract."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, field_validator


class AgentApiModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class AgentRequest(AgentApiModel):
    apiVersion: Literal["v1"]
    requestId: str = Field(min_length=1, max_length=128)
    message: str = Field(min_length=1, max_length=2_000)
    sessionId: str | None = Field(default=None, min_length=1, max_length=128)
    context: dict[str, str | int | float | bool | None] | None = Field(default=None, max_length=32)

    @field_validator("requestId", "message", "sessionId")
    @classmethod
    def reject_blank_strings(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("String must not be blank")
        return value


class AgentError(AgentApiModel):
    code: str = Field(pattern=r"^[A-Z0-9_]+$", min_length=1)
    category: Literal["VALIDATION", "AGENT", "TOOL", "LIMIT"]
    message: str = Field(min_length=1)


class AgentToolSuccess(AgentApiModel):
    toolId: str = Field(min_length=1)
    status: Literal["SUCCESS"]
    durationMs: float = Field(ge=0)
    result: JsonValue


class AgentToolFailure(AgentApiModel):
    toolId: str = Field(min_length=1)
    status: Literal["UNKNOWN_TOOL", "INVALID_ARGUMENTS", "INVALID_OUTPUT", "EXECUTION_FAILED"]
    durationMs: float = Field(ge=0)
    error: AgentError


AgentToolResult = AgentToolSuccess | AgentToolFailure


class AgentExecution(AgentApiModel):
    iterationCount: int = Field(ge=0, le=20)
    toolCount: int = Field(ge=0, le=20)
    toolIds: list[str]
    reachedIterationLimit: bool


class AgentResponse(AgentApiModel):
    apiVersion: Literal["v1"]
    requestId: str = Field(min_length=1)
    status: Literal["completed", "failed", "max_iterations_reached"]
    message: str = Field(min_length=1)
    toolUsed: bool
    toolResults: list[AgentToolResult]
    execution: AgentExecution
    error: AgentError | None = None

    def model_post_init(self, __context: object) -> None:
        if self.execution.toolCount != len(self.toolResults):
            raise ValueError("execution.toolCount must match toolResults length")
        if self.execution.toolIds != [result.toolId for result in self.toolResults]:
            raise ValueError("execution.toolIds must match toolResults order")
        if self.toolUsed != (self.execution.toolCount > 0):
            raise ValueError("toolUsed must match toolCount")
        if self.execution.toolCount > self.execution.iterationCount:
            raise ValueError("toolCount cannot exceed iterationCount")
        if self.execution.reachedIterationLimit != (self.status == "max_iterations_reached"):
            raise ValueError("reachedIterationLimit must match response status")
        if (self.status == "completed") != (self.error is None):
            raise ValueError("Only completed responses may omit error")
