# Agent Core & Tool Registry

## Purpose

`src/agent/` contains an isolated, in-memory foundation for testing a future tool-using MetroInductAI agent. It does not connect to React, Firebase/Firestore, Python ML, XGBoost, forecasts, or operational train actions. It does not call an LLM. The only current decision providers are deterministic mocks.

## Responsibilities

- **Agent Core (`agentCore.ts`)** validates a request, asks the injected decision provider for one structured decision per iteration, invokes tools only through the registry, records a trace, and returns a structured response.
- **Tool Registry (`toolRegistry.ts`)** stores explicitly registered tools in a private map, prevents duplicate IDs, exposes metadata, and is the only execution path. It validates each input and output and maps unknown tools, validation failures, malformed validator returns, and tool exceptions to structured results.
- **Mock providers (`mockDecisionProvider.ts`)** include a safe default that finishes without a tool call and a scripted provider for repeatable infrastructure tests. A future provider can implement `AgentDecisionProvider` without changing the core loop.
- **Demo tools (`demoTools.ts`)** expose safe read-only information about the mock agent and describe the Task 18 planning library and its limitations. They do not read fleet or forecast data and do not call the planner.
- **Factory (`index.ts`)** creates the two-tool demonstration allowlist.

## Registering and validating tools

Implement an `AgentTool<I, O>` with a unique `id`, description, `READ_ONLY` or `ANALYSIS` permission, descriptive input schema, `validateInput`, `execute`, and `validateOutput`. Register it explicitly with `AgentToolRegistry.register`. Duplicate names throw during setup. The registry does not discover functions dynamically and `AgentCore` receives no arbitrary function callback.

The TypeScript interfaces provide compile-time contracts, while each tool's validators check runtime values. The registry checks that validator responses themselves have valid shapes. Invalid input never reaches `execute`. A tool result is returned as `SUCCESS`, `UNKNOWN_TOOL`, `INVALID_ARGUMENTS`, `INVALID_OUTPUT`, or `EXECUTION_FAILED` with a duration and structured error where relevant.

The registry is an application-level allowlist, not a sandbox for untrusted tool implementation code. Only trusted project code should be allowed to register tools. A permission label does not itself prevent a badly written registered function from performing side effects; future state-changing tools require a separate design and must not be registered under these read-only/analysis permissions.

## Mock decisions and bounded execution

Each provider returns either `{ kind: 'call_tool', toolName, arguments }` or `{ kind: 'finish', responseText }`. The core checks the decision shape and delegates a call by name to the registry. Unknown names fail safely. The tool result is included in the next decision context so a provider can inspect it.

The default limit is 3 iterations. Configuration may set a positive integer up to the hard cap of 20. Each iteration allows one decision and at most one tool execution. A finish decision completes; a malformed decision, invalid request, provider exception, unknown tool, invalid arguments/output, or tool exception returns `failed`; exhausting the cap returns `max_iterations_reached`. Repeated identical calls are not specially deduplicated, but cannot exceed the cap.

## Trace

Every run returns an in-memory trace containing request ID, original message, start/end timestamps, status, iteration count, each decision, per-step timing, tool result, and errors. Invalid decisions that cannot be represented are recorded with a null decision plus an error on the trace. No trace persistence is implemented. Do not put credentials or tokens in user messages or tool arguments; a future API must apply privacy-conscious redaction and retention controls.

## Current tools and limitations

- `system_information`: identifies MetroInductAI, the mock/no-LLM mode, registered tool names, and broad current core capabilities.
- `planning_foundation_information`: describes the existing Task 18 library and warns that it is not connected to Agent Core, does not read live data, and does not dispatch trains.

There is no intent parser, LLM, API endpoint, authentication/authorization, persistent run store, UI integration, fleet or eligibility query tool, forecast tool, scenario tool, scheduler, or approval workflow. The Agent Core must not be treated as an operational agent. The two informational tools are not evidence of current fleet state or a plan.

## Tests

From the repository root, run the focused suite:

```powershell
.\node_modules\.bin\tsx.cmd --test src\agent\agentCore.test.ts
```

Run TypeScript checking with the existing script:

```powershell
npm run lint
```

The repository currently has no separate ESLint or general test script. To run all TypeScript tests, pass the discovered `*.test.ts` files to `tsx --test` (the exact shell command depends on the shell used).
