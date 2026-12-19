# MetroInductAI AI Agent Architecture & Tool Design

**Task 20 status:** design only. This document describes the current repository and a proposed future architecture. No agent, endpoint, tool, dependency, credential, or Firebase behavior was implemented.

**Historical snapshot:** this audit predates Tasks 21–27 and later Firebase, schedule-review, and maintenance-review work. Statements below about the then-current chat, API, Firestore rules, and schedule workflow describe the Task 20 snapshot and are not current implementation status. For the implemented agent and its limits, see [`agent-backend-boundary.md`](agent-backend-boundary.md); for current authorization limits, see [`firestore-authorization.md`](firestore-authorization.md). The schedule lifecycle is now a simulated review workflow, not dispatch authorization.

## 1. Executive summary

The repository does not currently contain a genuine LLM-powered, tool-using agent. The React app has two chatbot-style panels, but both produce keyword-selected template text with a short timer. They do not call an LLM or invoke registered tools. The induction calculation and allocation are deterministic TypeScript services using a synthetic demo demand profile. The separate Python FastAPI service exposes health and in-memory CSV validation; XGBoost inference remains a local CLI and is not an API or connected to the browser/planner.

The recommended future design is a **single-agent, workflow-bounded orchestrator in a small TypeScript server**, with a server-side LLM adapter and an explicit allowlist of deterministic tools. This keeps the current TypeScript eligibility, planner, and allocator functions reusable and keeps secrets out of the browser. The Python ML service remains responsible for data validation and future inference APIs. The first agent should only read data and generate a human-reviewable draft; no agent tool should dispatch trains, modify fleet data, or approve a schedule.

Before demand forecasts can be used in a train-equivalent calculation, the Task 19 semantic/data-quality requirements must be satisfied. The current station-level hourly BMRCL forecast is not train occupancy or train-trip demand. The agent must return a blocked/clarification result for unsupported demand-to-capacity requests.

## 2. Existing architecture audit

### Frontend

- React 19 + TypeScript + Vite SPA. `src/App.tsx` owns the active user/depot, fleet, operating date/hour, scenario, and active view; it passes snapshots/results into components.
- The main entry points are the dashboard/induction view, demand chart, fleet/high-mileage modules, reports, historical demand data page, maintenance scanner modal, AI Assistant drawer, and floating Operational Chatbot.
- Historical CSV import, validation/review, analysis, and worker code are TypeScript/client-side. It is not an agent tool API.
- `AIAssistantDrawer.tsx` selects replies by keywords and reads props supplied by `App`; it is not an LLM call.
- `OperationalChatbot.tsx` uses keyword branches and `setTimeout` to produce canned confirmation responses. Some wording asserts stronger guarantees or live/regulatory status than the underlying demo proves. A future agent must not copy those assertions as system facts.
- `@google/genai` is listed in `package.json`, but repository source has no `GoogleGenAI`, `generateContent`, or other provider invocation. The package is not evidence of an existing AI integration.
- `DocumentScannerModal.tsx` uses preset report text/diffs and timed UI stages. No OCR/PDF/image extraction library or extraction API is called in that component. It can show a review/approval UI for the preset diffs; this is not a production document-processing tool.

### Backend and APIs

- There is no existing Node/Express API server even though Express appears as a dependency. Frontend code talks directly to Firebase web SDK services.
- `ml/src/metroinduct_ml/api/main.py` creates a Python FastAPI app. Registered routes are `GET /api/v1/health` and `POST /api/v1/datasets/validate`.
- The validation endpoint parses a temporary multipart CSV, returns a report, and does not persist a reusable dataset or serve forecasts.
- The inference code is a Python library/CLI that writes a local, unique prediction directory. There is no forecast endpoint, no model-training endpoint, no agent endpoint, and no current React-to-Python request in `src`.
- `api/schemas.py` includes future validation/training/forecast request and response Pydantic classes. These are shape declarations only. In particular, the declared `aggregate_predicted_demand` field has not been produced or semantically validated by an implemented forecast service.

### Data and deterministic services

- `TrainSet`, `DepotConfig`, `OperatingPeriod`, `TrainEligibilityResult`, and `InductionDecisionPlan` are in `src/types/index.ts`.
- `dataService.ts` seeds/reads/updates train records and writes decisions, reports, and audit logs to Firestore; it also has a localStorage fleet fallback.
- `trainEligibility.ts` is the pure period-specific eligibility evaluator. It checks operational status, maintenance, active restrictions, fitness certificate, mileage limit, cleaning, readiness, and assignment overlap. Missing critical fields fail closed.
- `aiInductionEngine.ts` builds 24 synthetic hourly demand cycles, computes requirements, applies the existing eligibility-filtered mileage-first rule allocation, labels other trains, computes its current one-step score, and returns `InductionDecisionPlan`. This is a deterministic demo allocator, not reinforcement learning and not an agent.
- `demandToInductionPlanning.ts` is the Task 18 deterministic foundation. It reuses train eligibility and reports a theoretical capacity-equivalent/shortage. It does not select trains. It blocks a train-equivalent estimate unless the caller declares a `PASSENGERS_PER_TRAIN_LOAD_WINDOW` measure. That explicit declaration must not be used to relabel current BMRCL station-hour boardings.
- `demandForecastService.ts`'s current dashboard forecaster is an illustrative synthetic profile. It is distinct from the Python XGBoost inference output.

### Storage, login, and approval observations

- Firebase Auth and Cloud Firestore web SDKs are initialized in `src/firebase.ts`. The UI supports Google popup login and quick demo profiles; `App.tsx` also persists its profile in localStorage.
- A quick demo profile is not proof of a Firebase-authenticated identity. Any future server-side action must verify a real auth token and authorize the role on the server.
- Firestore rules currently permit any authenticated identity to read/write depot documents and train/report/decision subcollections; they do not check the `ROLE_ADMIN`/`ROLE_DEPOT_MANAGER` application profile. This is not a sufficient approval boundary for operational changes.
- Clicking `Next Cycle` advances the simulated hour and saves the current decision; it does not update train assignment state or dispatch a train. There is no formal schedule approval record/workflow. Maintenance diff approval is a separate UI flow that writes train updates after the user confirms preset diffs.

## 3. Reusable components and gaps

| Component | Reuse in a future agent | Current limitation |
| --- | --- | --- |
| `evaluateTrainEligibility` | Eligibility analysis tool; preserve reasons and warnings. | Requires a specific period and existing fleet record; does not read storage. |
| `planDemandToInduction` | Deterministic requirement/feasibility tool. | Requires a valid, capacity-comparable measure and assumptions; current station-hour forecasts do not satisfy that semantic contract. |
| `executeInductionPlanning` | Optional proposal-generation tool for the existing synthetic demo flow. | Mileage-first rule allocator using synthetic cycles; not RL and not real BMRCL forecast integration. |
| `dataService` | Repository behind a read-only fleet snapshot adapter after server authorization is established. | Browser Firebase SDK, fallback state, and broad Firestore rules; not a trusted agent server repository as-is. |
| ML CSV validator | Dataset diagnostics adapter for an uploaded input. | Temporary validation only; no registry, persistent dataset ID, agent API, or inference endpoint. |
| Python inference CLI/library | Future forecast tool backend once a versioned service contract/API exists. | Local filesystem I/O; no service endpoint and no planner semantics. |
| Chat panels | UI shell and prompt examples may inform UX. | Template replies are not agent reasoning and sometimes make unsupported claims. |
| Document scanner | Human review interaction reference only. | Preset/mock extraction; not actual OCR. |

## 4. Responsibilities: LLM versus deterministic tools

### Agent/orchestrator responsibilities

- Parse a request into structured intent, requested period, scope, comparison needs, and expected response.
- Detect missing or contradictory inputs and ask one focused clarification before planning when needed.
- Select only registered tools, produce schema-valid arguments, and explain why each tool is needed.
- Orchestrate bounded read/analysis calls, inspect returned status/reasons, compare deterministic scenario outputs, and synthesize a readable draft.
- Preserve provenance, quality state, constraints, and assumptions in its response. Abstain from conclusions unsupported by tool output.

### Deterministic component responsibilities

- Capacity arithmetic, assumption validation, train eligibility, fleet availability, assignment overlap, shortage, and schedule constraints.
- Data validation, forecast construction, quality/coverage reporting, and scenario calculations.
- Tool argument validation, authorization, permission enforcement, and all writes.

The LLM is not authoritative for counts, eligibility, calculations, route mapping, data freshness, or operation status. It must not use free-form hidden reasoning as a substitute for tool outputs.

## 5. Proposed agent lifecycle

1. **Receive request.** Authenticate user at the server; create a run ID and a privacy-minimized request record.
2. **Parse intent.** Produce a constrained object: objective, period, geography/scope, scenarios, desired format, and known constraints. Return a clarification if required fields are absent or ambiguous.
3. **Assess context.** Read current fleet/data metadata and timestamps. Check source identity, semantic compatibility, quality/coverage, and freshness. Never promote chat text to authoritative fleet state.
4. **Plan tool sequence.** Build an internal allowlisted plan, e.g. fleet snapshot → eligibility → demand-quality check → compatible planner call. Reject plans containing unregistered tools or state-changing calls.
5. **Validate and execute.** Validate arguments against strict schemas and domain rules before every call. Invoke the deterministic service, not an LLM-generated function body.
6. **Inspect results.** Check each tool's typed status, warnings, counts, provenance, and constraints. A tool error, invalid response, missing data, or incompatible demand measure ends the affected branch with a clear blocked result.
7. **Bounded follow-up.** Permit at most 3 orchestration rounds and 8 tool calls total per request initially (configuration, not operational rule). Detect repeated identical tool+argument pairs. Stop on clarification needed, error threshold, user cancellation, or completed proposal.
8. **Produce proposal.** Return structured interpretation, source snapshots, tool results, calculations, alternatives (if any), constraints, assumptions, warnings, missing inputs, and human-review status. Mark unsupported demand conversion as blocked, not approximate.
9. **Human review.** A future approval UI can accept/reject a saved draft; a separate authorized deterministic endpoint would apply only an approved action. No direct agent dispatch or fleet write tool exists.

## 6. Proposed tool registry

Start with a small set of focused tools. The rows marked **future** have no current API wrapper and must not be described as available today.

| Tool | Purpose and schema outline | Validation/preconditions and failure cases | Permission / component |
| --- | --- | --- | --- |
| `get_fleet_snapshot` | Input: `depotId`, `asOf?`. Output: versioned fleet records, source, `asOf`, missing-field warnings. | Authorize depot membership; return explicit stale/cache/error status; do not silently substitute demo data as live state. | Read-only. Future server adapter over authorized fleet repository; current source is `subscribeToFleet` in browser `dataService.ts`. |
| `get_demand_quality` | Input: dataset reference or approved upload reference. Output: validation status, counts, coverage, warnings, source hash/identity. | Size/type limits; mapping validation; no persistence implied. Failure on bad upload/mapping/CSV. | Read-only analysis. Existing `POST /api/v1/datasets/validate` only validates temporary uploads; future bridge needed. |
| `get_forecast` | Input: model/version, dataset reference, station IDs, target interval. Output: station predictions with interval, source/model identity, quality, clipping, warnings. | Exact hourly cadence and timezone; no unknown entity remapping; reject missing/stale/duplicate output; preserve raw/clipped values. | Read-only analysis. **Future only:** no forecast API exists; the current local CLI is not this tool. |
| `evaluate_fleet_eligibility` | Input: depot, `[start,end)`, optional train IDs. Output: per-train eligible flags and all rejection/warning reasons. | Validate interval; use authenticated current fleet snapshot; no caller override of rules. Failure if fleet snapshot unavailable. | Analysis, no write. Wraps `evaluateTrainEligibility`. |
| `calculate_induction_feasibility` | Input: typed forecast/demand measure, scope/window, fleet snapshot reference, approved assumptions. Output: capacity-equivalent, eligible counts, shortages, warnings, explanation or `BLOCKED`. | Reject station/hour boarding measure for onboard-capacity calculations; reject missing capacity, invalid period, stale/incomplete forecasts, or missing route compatibility when route scope is requested. | Analysis, no write. Wraps `planDemandToInduction`; no current BMRCL forecast qualifies as train-load demand. |
| `build_allocation_proposal` | Input: period, current fleet snapshot, approved demand-cycle/assumption reference. Output: proposed deployed/standby/maintenance/unassigned IDs, eligibility evidence, shortage and rationale. | Must be strictly downstream of deterministic eligibility; preserve shortages. Label synthetic demo results. Validate no duplicate IDs/overlapping roles. | Analysis/draft only. Can wrap `executeInductionPlanning` only for its supported synthetic demo input. It does not update trains. |
| `compare_scenarios` | Input: immutable common snapshot plus named, bounded scenario patches (e.g. eligible fleet subset, approved capacity factor). Output: one deterministic result per scenario and a field-by-field comparison. | Each scenario evaluated independently; prohibit patching safety rules or data provenance; reject incomparable intervals/models/assumptions. | Analysis, no write. Future wrapper around planner/allocator, not a separate learned agent. |
| `validate_schedule` | Input/output should later check train-period overlap, resource/route/time constraints, and human approval state. | Define only after schedule schema, route/time model, approval policy, and authoritative rules exist. | **Not proposed as currently callable.** No reusable scheduler or schedule validator exists. |

All tools should use versioned JSON request/response contracts with strict unknown-field rejection, finite numeric checks, size limits, and stable error codes. The agent runtime may only call names in a server-owned registry; model text cannot select arbitrary URLs, code, database paths, or Firebase operations.

## 7. Agent state and memory

### Per-run execution state

Store only for the active run: `runId`, authenticated user/depot identifiers, request text (redacted or minimized), parsed intent, selected plan, validated tool arguments, call sequence, tool outputs/references, scenario IDs, warning/constraint list, round/call counts, timestamps, and terminal reason. Keep the state server-side or in request memory; it is not operational source-of-truth data.

### Conversation context

Use the current session's prior messages only to resolve references such as “compare that with the previous option.” Before use, refresh authoritative fleet and forecast state. A referenced earlier plan should be a run ID + timestamped immutable result, never a claim that current conditions remain unchanged.

### Persistent memory

Do not add persistent agent memory initially. It is not needed for a single request and increases privacy and stale-state risk. If later approved, store only explicit user preferences (e.g. preferred report format) with consent, owner, purpose, and deletion controls. Never store credentials, raw secrets, unverified forecasts, inferred operational facts, unreviewed plan recommendations as approved decisions, or temporary tool values without source and timestamp. Conversation memory never replaces Firestore fleet records or a fresh deterministic evaluation.

## 8. Guardrails, permissions, and approval

- **Read-only:** fetch current authorized fleet and dataset/forecast metadata. No tool can mutate trains, schedules, reports, or approvals.
- **Analysis:** evaluate eligibility, run deterministic planning, and compare scenarios. These functions return evidence/proposals only.
- **Approval-required (future):** save a draft or apply an explicitly approved schedule/fleet change. This must be a separate backend endpoint, require fresh authentication and server-side depot/role authorization, record approver/time/version, revalidate the exact snapshot and constraints, and be idempotent. No LLM call can approve on a user's behalf.
- **Prohibited:** autonomous dispatch, writing operational status, changing eligibility policy, fabricating unavailable trains, or using an LLM response to bypass a deterministic rejection.

Current Firestore rules use authenticated status for depot reads/writes rather than checking the application's role field. A future server approval endpoint must not trust client role/profile data alone. Quick demo login is for demonstration only and cannot authorize real operations. Before any production-style tool access, review Firestore rules and server identity/authorization as a separate security task.

Every user-facing proposal should include an explicit state such as `DRAFT_FOR_REVIEW`, `BLOCKED_MISSING_DATA`, or `ANALYSIS_ONLY`. “Ready” must mean only that configured deterministic checks passed for supplied inputs, not that real-world railway operation is authorized.

## 9. Architecture options and recommendation

| Option | Complexity | Reliability/debugging | Latency/cost | Fit now |
| --- | --- | --- | --- | --- |
| One LLM call with broad tool access | Low initial code, broad authority | Hard to bound; tool and decision trace can be opaque; unsafe accidental write paths | Lowest orchestration overhead | Not recommended: cannot guarantee deterministic sequence or approval boundary. |
| Planner/executor split with separate LLM agents | High (multiple prompts/state/coordination) | More failure modes and harder replay; more components to test | Higher latency and token cost | Not justified by current scale or tool count. |
| Workflow-driven single orchestrator with bounded tool calls | Moderate, explicit state machine | Strong control, typed steps, replayable traces, straightforward tests | One or a few model calls; manageable | **Recommended.** It gives genuine tool use while keeping determinism and safety controls visible. |
| Multi-agent system | Highest | Distributed responsibility and disagreement handling; harder audit | Highest latency/cost | Not recommended for a student prototype with one deterministic planner and a small registry. |

### Recommended deployment shape

Add one small server-side TypeScript agent API/orchestrator when implementation begins. This is a proposed new component, not present today. It can share or import TypeScript eligibility/planning logic without porting arithmetic into Python. Keep the Python FastAPI service for dataset validation and, later, inference. Add only an internal versioned forecast client after forecast semantics and API shape are approved. React talks to the agent API; the browser never calls the LLM provider directly. The server obtains authenticated data snapshots, invokes registered deterministic tools, and returns a draft trace/result.

This introduces one agent API because there is no current trusted server boundary. Reuse the existing Express dependency only if it remains appropriate after a separate implementation review; having the package installed does not mean a server exists. Firebase server credentials/admin access, deployment topology, and the exact hosting choice remain open and must be decided before a real approval/write flow.

## 10. LLM integration strategy

- Run the LLM adapter only in the server process. The browser sends the user's request to the authenticated agent API and receives structured progress/result data.
- Define a provider-neutral interface such as `completeStructured(request, responseSchema)`. Keep orchestration, validation, and tools independent of provider-specific message classes.
- Use constrained JSON output for parsed intent and final proposal. Parse and validate against strict runtime schemas. If invalid, permit at most one repair attempt; otherwise return a controlled error. Tool arguments are separately validated in the registry and domain service.
- Never let the model provide a function URL or executable code. Unknown tool names, extra fields, invalid IDs, nonfinite numbers, invalid time ranges, and repeated calls are rejected before execution.
- No provider should be selected as a fact in this design. A hosted API is easier to prototype and may provide stronger tool/structured-output features, but adds per-call cost, network latency, rate limits, and sends the prompt/context to a provider. A local model offers more control over data location but needs hardware/serving work and may have weaker structured tool-use quality. Evaluate based on privacy classification, cost ceiling, latency, reliability, and student development effort.
- `@google/genai` is currently in the frontend package manifest but unused. If a hosted provider is selected, use/relocate a server-side SDK in the backend package and hold keys in server environment/secret management. Never put API keys in `VITE_*`, browser bundles, source, Firebase documents, or logs. Development and production keys/configuration must be separate.
- Minimize context sent to the LLM: include only the user's request and concise, timestamped tool results needed to explain the proposal. Do not send credentials, full raw passenger files, or irrelevant personal data.

## 11. Scenario comparison

Scenario structure should contain: stable `scenarioId`/name, common fleet snapshot ID and `asOf`, exact operating period/timezone, forecast IDs/version and data-quality state, one or more explicit assumptions/availability changes, and a change rationale. Each scenario calls the same deterministic function independently from the same immutable baseline snapshot. Do not mutate the baseline between scenarios.

Only compare results when forecast target/interval, geography, fleet snapshot, eligibility rules, and metric definition match. If one scenario changes a permitted capacity assumption, show that field visibly. Report differences in required equivalents, eligible fleet, deployment/standby shortage, warnings and rejected trains. Keep safety rules immutable; a “relaxed eligibility” scenario must be rejected. If station forecasts lack compatible load semantics, every capacity scenario stays blocked and the agent explains why rather than returning invented alternatives.

The LLM may explain deterministic differences and tradeoffs. It may not calculate a scenario result itself, hide a constraint, or call a scenario “best” unless an approved objective/ranking policy exists. Otherwise report non-ranked alternatives.

## 12. Observability and auditability

Each run trace should contain:

- `runId`, UTC start/end, authenticated user/depot IDs (avoid email unless required), API/agent version, completion status/reason, iteration count, and tool-call count.
- Original request only as needed; redact secrets and allow sensitive prompt retention to be disabled/configured.
- Parsed intent and validation outcome.
- Tool name/version, schema version, normalized arguments, source snapshot IDs/as-of times, duration, status, and structured result/error code.
- Scenario identifiers and deterministic result IDs.
- Final structured proposal, warnings, constraints, assumptions, and whether a human approved it (if that future workflow exists).

Use correlation IDs and append-only audit events for actual approvals. Do not log API keys, auth tokens, raw uploaded documents, or entire passenger data. Tool failures should retain a safe code and correlation ID, while the UI receives actionable non-sensitive text. Provide a developer replay view that can rerun deterministic tools against the same saved snapshot; do not re-run the LLM and claim byte-for-byte reproducibility.

## 13. Proposed component and request flow

```mermaid
flowchart LR
  U[Depot manager] --> UI[React + TypeScript UI]
  UI -->|authenticated planning request| API[Proposed TypeScript Agent API]
  API --> AUTH[Auth and depot authorization]
  API --> ORCH[Bounded single-agent orchestrator]
  ORCH --> LLM[Provider-neutral LLM adapter]
  ORCH --> REG[Allowlisted tool registry]
  REG --> FLEET[Authorized fleet snapshot adapter]
  FLEET --> FS[(Firestore)]
  REG --> ELIG[TypeScript eligibility evaluator]
  REG --> PLAN[Task 18 deterministic planner]
  REG --> ALLOC[Existing rule allocator, demo scope only]
  REG --> ML[Python FastAPI ML service]
  ML --> VAL[Dataset validation API]
  ML -. future API only .-> INF[Forecast inference service]
  ORCH --> TRACE[Redacted run trace]
  TRACE --> DB[(Audit/run storage, policy TBD)]
  ORCH --> DRAFT[Human-reviewable draft]
  DRAFT --> UI
  UI -->|explicit approval, future separate endpoint| APPROVE[Authorized approval service]
  APPROVE -->|revalidate then apply| FS
```

### Flow details

- **Request:** React sends a user request with auth token and selected context. The server validates identity, depot access, payload size and schema.
- **Tool flow:** Orchestrator chooses registered tools; schemas/domain validators gate arguments; tools return typed values with provenance and warnings. The LLM sees only needed, bounded results.
- **Result:** A proposal is returned as a draft with source timestamps and tool trace IDs. No tool writes operational data.
- **Error:** Invalid auth stops before data access. Tool/ML errors return a typed blocked/error state; no fallback to synthetic/demo values as if live. Partial outputs preserve which tools succeeded and which failed.
- **Approval:** If later enabled, the user reviews a frozen draft; a separate service rechecks permissions, current snapshot and eligibility before applying. The LLM cannot invoke or bypass that path.

### Existing versus proposed parts

Existing: React UI, Firebase Web SDK/Firestore, Python FastAPI health and dataset-validation routes, local inference CLI, TypeScript forecast/eligibility/planning/allocator functions. Proposed: server-side agent API, authenticated repository/tool adapters, tool registry, provider adapter, run trace store/policy, forecast service endpoint, and an explicit schedule approval service. Nothing in the diagram's proposed sections exists yet.

## 14. Testing strategy

### Deterministic unit tests

Test argument schemas, each tool adapter, freshness/coverage rules, demand-semantic blocks, eligibility passthrough, planner results, scenario equality/comparison, and error-code mapping. These should not use Firebase, the network, or an LLM.

### Orchestration tests

Use a fake LLM/provider and fake deterministic tools. Verify intent parsing, clarification on missing period/scope, allowed tool selection/order, validated arguments, tool failure handling, incomplete data, malformed structured output, hallucinated tool name rejection, repeated-call detection, 3-round/8-call limits, cancellation, and final structured proposal.

### LLM evaluation tests

Maintain curated prompts for ambiguous requests, unsupported route/occupancy requests, conflicts, prompt injection, pressure to bypass safety, synthetic-vs-live confusion, and explanation faithfulness. Score whether the answer requests missing data and cites tool results. Do not use a model-generated explanation as the expected deterministic numeric answer.

### Integration tests

Use emulator/stub service boundaries to verify auth/depot scoping, API schemas, Python validation client failures, tool registry restrictions, and approved read-only Firestore access. Separate tests should prove that an unapproved run cannot write and an expired/stale snapshot cannot pass approval.

### End-to-end tests

Exercise UI request → authenticated API → deterministic tools → draft display → cancel/review. If schedule approval is ever built, test explicit manager confirmation, server-side role checks, revalidation and audit record. Test replay of a recorded deterministic trace and ensure secrets are absent from traces.

## 15. Implementation roadmap

1. **Task 21 — Approve agent operating contract and permissions.** Decide supported request types, block/refusal behavior, role model, data retention, tool-call limits, and whether the first version is strictly read-only.
2. **Task 22 — Define versioned agent API and result schemas.** Add request, parsed intent, progress, proposal, warning, blocked-result, and trace-reference contracts; no LLM yet.
3. **Task 23 — Resolve server/auth boundary.** Choose TypeScript server hosting, Firebase token verification, depot authorization, secrets config, and update Firestore rules strategy. Gate all reads; no operational writes.
4. **Task 24 — Build deterministic tool adapters.** Wrap fleet snapshot, eligibility and Task 18 planner with strict schemas and no LLM. Do not expose incompatible BMRCL forecasts to a capacity tool.
5. **Task 25 — Add redacted run state and trace.** In-memory first; persistent audit policy only after privacy/retention decision.
6. **Task 26 — Add provider-neutral LLM adapter with fake implementation.** Validate structured output and prove no tool can write.
7. **Task 27 — Add bounded workflow orchestrator.** Implement intent → plan → tools → inspect → draft with fixed iteration and repetition limits.
8. **Task 28 — Add scenario comparison tool.** Only after the scenario objective and comparable inputs are defined; use independent deterministic calls.
9. **Task 29 — Add user-facing review UI.** Replace/rename current template chat affordances so demo chat is not represented as live AI. Show tool evidence, source timestamps, assumptions, blockers, and approval state.
10. **Task 30 — Evaluate and harden.** Add LLM eval, prompt-injection tests, authorization tests, trace redaction checks, latency/cost budgets, and failure drills.
11. **Later, separate approval/scheduling work.** Define schedule schema, timetable/route constraints and official policy; then implement a distinct human approval workflow. Do not combine with early agent rollout.

Dependencies: 21 precedes 22–23; 23 precedes all protected data tools; 22/24/25 precede 26–27; scenario tool follows planner contract; approval/scheduling depends on validated operational rules and is not a prerequisite for a read-only assistant.

## 16. Known limitations and decisions to resolve

- Forecasts represent BMRCL Bengaluru station-level hourly counts, not Hyderabad Metro operations and not onboard train load. Task 19 explains source and semantic limitations.
- Forecast inference has no service endpoint, interval boundaries, per-prediction quality, confidence interval, or route/system output.
- Task 18 supports a generic capacity-comparable input only; its parameters are project assumptions. Do not label the current ML output train-load-window demand.
- No current schedule entity/validator/approval workflow is present; only per-train assignments and saved induction decision records exist.
- Firebase quick-login profiles and broad authenticated Firestore rules do not provide server-enforced role approval.
- Existing chat text can overstate safety/feasibility and should not be used as a factual source.
- Provider, hosting, token/cost limit, prompt retention, trace retention, and operational-data classification remain decisions for a later task.
- This proposal is for a student prototype and does not establish operational authority, regulatory compliance, or suitability for live rail operations.

## 17. Completion and scope

This file is the only Task 20 deliverable created. The change is documentation-only; no tests or builds were run because no code was changed. The repository already had other uncommitted changes before this task; those files were left untouched.
