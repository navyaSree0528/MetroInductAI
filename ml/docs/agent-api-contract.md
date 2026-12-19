# MetroInductAI Agent API Contract

**Current contract version: `v1`.** This is a TypeScript contract and validation layer only. It is not a deployed HTTP API, and no Express or FastAPI endpoint is registered for it.

## Purpose and relationship to Agent Core

`src/agent/apiContract.ts` defines the external JSON boundary for a future Agent API. It reuses the existing Agent Core's `AgentRequest`, `AgentResponse`, `ToolExecutionResult`, and trace structures through validation and an adapter; it does not replace or change the core loop. `toAgentCoreRequest` converts a validated v1 request. `toAgentApiResponse` projects a core result into the v1 public shape.

The public response contains an ordered summary of tool results and execution metadata. It intentionally omits the raw internal trace, original user message, decision arguments, and raw internal error text. No persistent trace reference exists today, so none is fabricated. Failed internal responses map to generic public messages while retaining a stable error code/category.

The contract cannot call tools by itself. A client cannot pass a function name/arguments pair through the request and cause arbitrary tool execution; tool selection remains internal to the already bounded Agent Core and its registered tool allowlist.

## Request

Required fields are `apiVersion`, `requestId`, and non-empty `message`. `sessionId` and flat scalar `context` metadata are optional. Context values are strings, finite numbers, booleans, or null; nested objects and arrays are rejected. Keep context non-sensitive and do not use it as authoritative fleet or operational data.

```json
{
  "apiVersion": "v1",
  "requestId": "request-2026-001",
  "message": "Describe the available planning foundation.",
  "sessionId": "session-7",
  "context": {
    "screen": "demo",
    "includeLimitations": true
  }
}
```

Unknown request fields and unsupported API versions are rejected. The adapter preserves `requestId`, message, session ID, and context. It does not invent a timestamp or operational/project-data context.

## Response and execution metadata

The response includes the contract version, correlation `requestId`, final message, finite execution status, whether a tool ran, ordered tool results, execution counts, and an optional structured error. `toolIds` correspond one-to-one and in order with `toolResults`.

```json
{
  "apiVersion": "v1",
  "requestId": "request-2026-001",
  "status": "completed",
  "message": "The planning foundation is informational only.",
  "toolUsed": true,
  "toolResults": [
    {
      "toolId": "planning_foundation_information",
      "status": "SUCCESS",
      "durationMs": 0.42,
      "result": {
        "status": "AVAILABLE_AS_LIBRARY",
        "readOnly": true
      }
    }
  ],
  "execution": {
    "iterationCount": 2,
    "toolCount": 1,
    "toolIds": ["planning_foundation_information"],
    "reachedIterationLimit": false
  }
}
```

The duration is included only from the registry's measured `durationMs`. The adapter does not add token use, confidence, completion timestamps, or performance estimates.

## Status values

The public synchronous result permits only outcomes the current Agent Core can return:

- `completed` — a valid finish decision was returned.
- `failed` — request/decision/provider/tool execution could not complete.
- `max_iterations_reached` — the configured bounded loop ended at its iteration limit.

Internal transient values `idle` and `running` are not final API response statuses. `reachedIterationLimit` must be true exactly when status is `max_iterations_reached`.

## Tool result representation

A successful result contains `toolId`, `status: "SUCCESS"`, measured `durationMs`, and a JSON-safe `result` payload. Failure results contain the same ID/status/duration fields and a structured `error`, with statuses `UNKNOWN_TOOL`, `INVALID_ARGUMENTS`, `INVALID_OUTPUT`, or `EXECUTION_FAILED`.

Tool output must be finite JSON data: null, booleans, strings, finite numbers, arrays, or plain objects. Cycles, `BigInt`, `undefined`, functions, symbols, non-finite numbers, and non-plain objects are rejected by response validation/serialization. Tool payloads are not given operational meaning by this contract.

## Error representation

An API error contains only:

```json
{
  "code": "MAX_ITERATIONS_REACHED",
  "category": "LIMIT",
  "message": "The agent reached its configured iteration limit."
}
```

Categories are `VALIDATION`, `AGENT`, `TOOL`, and `LIMIT`. Extra fields such as stack traces are rejected. The adapter replaces raw internal error messages with generic public wording; the raw message and internal trace are not returned by this schema. Error details are not currently supported.

## Validation and serialization

The module exports `validateAgentApiRequest`, `validateAgentApiResponse`, `toAgentCoreRequest`, `toAgentApiResponse`, and `serializeAgentApiResponse`.

- Both schemas reject unknown fields.
- Required strings cannot be blank; API version and statuses are enumerated.
- Context and tool-result payloads are checked for serializable finite JSON values.
- Tool results and errors must match their status-specific shapes.
- Response tool counts, IDs, `toolUsed`, iterations, and iteration-limit flag must agree.
- Error presence must match final status: failed results require an error; completed results cannot include one.
- Serialization first validates the shape and returns a `ValidationResult`; it does not throw serialization errors to callers.

No validation dependency was added. These helpers validate the in-process contract only. Any future HTTP handler must call request validation on parsed untrusted JSON and response validation before serialization.

## Implemented versus future

Implemented: `v1` TypeScript interfaces, runtime validators, JSON-safe serialization, adapters to/from the current Agent Core, and focused unit tests.

Not implemented: HTTP routes, authentication, authorization, rate limits, persistence, a public trace store/reference, frontend integration, LLM provider, Firebase access, forecast tools, planner integration, or operational actions. The example is a contract example, not a response from a running API endpoint.
