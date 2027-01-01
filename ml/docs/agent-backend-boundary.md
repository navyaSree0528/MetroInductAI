# LLM agent backend boundary (Tasks 24–28)

## What it does

The existing FastAPI service exposes `POST /api/v1/agent/run` and `GET /api/v1/agent/health`. The run endpoint validates the Task 22 `v1` request and returns its versioned response shape. It sends the submitted message to a server-side Gemini text-generation provider along with a MetroInductAI system instruction. The generated answer is returned in `message`, and the request ID is preserved.

The Gemini conversation receives three server-defined function declarations: `get_available_demand_forecast`, `calculate_demand_to_induction_plan`, and `get_model_evaluation_benchmarks`. The backend disables automatic function execution and manually dispatches calls through an explicit allowlist. Forecast and model-evaluation tools read bounded local artifacts; the planning tool calls the existing TypeScript planner through a fixed local bridge. User text cannot select or provide code for tools. Firebase, live train/fleet data, maintenance records, allocation, dispatch, and approval actions are not connected. A normal answer with no tool call reports `toolUsed: false`; executed calls appear in the existing v1 tool-result fields. There is no fallback canned response: a missing API key produces a structured `LLM_NOT_CONFIGURED` error.

## Configuration

The service reads these process environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `METROINDUCT_LLM_PROVIDER` | `gemini` | Provider name. Only Gemini is supported. |
| `METROINDUCT_LLM_API_KEY` | unset | Server-side Google AI API key. Without it, agent requests return HTTP 503. |
| `METROINDUCT_LLM_MODEL` | `gemini-3.8-flash` | Gemini model ID; can be changed without code edits. |
| `METROINDUCT_LLM_TIMEOUT` | `30` | Request timeout in seconds (must be greater than 0 and at most 120). |
| `METROINDUCT_FORECAST_PREDICTIONS_DIR` | `<repository>/ml/predictions` | Directory containing saved `prediction_...` inference run folders. A relative path resolves from the repository root. |

The React app uses the non-secret `VITE_METROINDUCT_API_URL` base URL, defaulting to `http://127.0.0.1:8000`. FastAPI CORS allows only `http://localhost:3000` and `http://127.0.0.1:3000`, with no credentials. This is a local development integration, not an authenticated deployment. Never put the Gemini key in any `VITE_` variable.

PowerShell example (replace the placeholder locally; do not paste a real key into source files or chat):

```powershell
$env:METROINDUCT_LLM_API_KEY = "<your Google AI API key>"
$env:METROINDUCT_LLM_MODEL = "gemini-3.8-flash"
$env:METROINDUCT_LLM_TIMEOUT = "30"
python -m uvicorn metroinduct_ml.api.main:app --app-dir ml/src --reload
```

The repository `.gitignore` excludes `.env*` files except `.env.example`. The app reads process environment variables directly and does not automatically load a `.env` file. Never use a `VITE_` variable for this key because that prefix is intended for browser-visible settings.

## Run and test

From the repository root, install the ML service and development dependencies after updating the environment:

```powershell
python -m pip install -e "./ml[dev]"
```

Run the API locally with the command above. Requests remain loopback-only. Run the mocked tests without a real key or paid request:

```powershell
python -m pytest ml/tests
```

Example request:

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/v1/agent/run -ContentType 'application/json' -Body '{"apiVersion":"v1","requestId":"local-1","message":"Explain what the demand-to-induction foundation is designed to do."}'
```

The health endpoint reports `GEMINI_LLM`, `LLM_NOT_CONFIGURED`, or `INVALID_CONFIGURATION` without returning the key. It does not make a provider call.

## Prompt and data limitations

### Saved forecast retrieval

The tool reads the newest completed folder matching the inference pipeline's `prediction_YYYYMMDDTHHMMSSZ_<id>` naming pattern. It reads `summary.json` and the named prediction CSV, validates their structure, provenance consistency, timestamps, and bounded row/byte limits, then returns at most 10 series. It supports `overview`, an exact `station` lookup, and `top_stations`; the model can supply an exact forecast timestamp filter. It does not call the inference pipeline, load a model, create files, or train anything. If there is no compatible saved run, the request receives a safe retrieval error.

The result contains the prediction run ID/time, source filename and SHA-256, prediction CSV SHA-256, input validation counts/status, fixed timezone offset, model run/artifact/schema, forecast timestamps and relevant pipeline warnings. The project designates the available data as Bengaluru BMRCL station-wise ridership proxy data, while the artifact itself does not independently verify that identity. Forecasts are model-predicted station entries, not measured values, train occupancy, system demand totals, or train requirements. Input artifacts are local and unsigned. Do not use this retrieval as operational authorization.

### Model evaluation and benchmark retrieval

`get_model_evaluation_benchmarks` retrieves the latest historical model report and the latest versioned ablation-study summary through the read-only `/api/v1/benchmarks/ablation` artifact reader. It does not train, evaluate, generate forecasts, or synthesize missing metrics. Historical metrics are labeled with the source hash, source validation status, coverage, model version, test period, and row count. Ablation experiments preserve `BLOCKED` status and expose metrics only for completed variants. Results remain station-level Bengaluru proxy-demand evaluation and are not operationally ready evidence.

### Deterministic induction planning

`calculate_demand_to_induction_plan` invokes the existing `planDemandToInduction` function in `src/services/demandToInductionPlanning.ts` through `planner_bridge.ts`. The bridge accepts bounded JSON on standard input and invokes only that fixed function; Python starts Node with an argument list (no shell) and a 10-second timeout. It does not duplicate the capacity formula or eligibility evaluator. Node and the repository's existing `tsx` development dependency must be available.

Required tool inputs are `passenger_load`, `demand_measure`, `demand_scope`, `operating_date`, `operating_hour`, `nominal_capacity_per_train`, `target_load_factor`, `service_cycles_per_train_per_window`, and `standby_target`. The calendar defaults are `Asia/Kolkata` and UTC+05:30, both explicitly overridable; the calculation uses a fixed UTC offset and does not apply daylight-saving rules. The generated operating period is one hour. Optional `train_records` must follow the existing `TrainSet` fields and enums; the existing eligibility evaluator checks each supplied record. The tool has no fleet database. User-provided records are not verified as current.

Only `PASSENGERS_PER_TRAIN_LOAD_WINDOW` is comparable in the planner. Hourly station, route, system entries, and `UNKNOWN` are passed to the existing planner and return its `BLOCKED` result without a train-equivalent estimate. The adapter marks the explicitly user-provided load as synthetic because the planner's existing API requires a `DemandForecastResult`; its output separately says `forecast_used: false`. This marker does not mean a model forecast was made.

Example request to the agent: “Calculate the train equivalents for a comparable passenger load of 1,600, capacity 1,000, target load factor 0.8, 2 service cycles, and standby target 0 for 2026-12-01 at hour 12.” The tool call uses `PASSENGERS_PER_TRAIN_LOAD_WINDOW`, a declared demand scope, and no train records unless the user provides them. The existing planner returns effective capacity `floor(1000 × 0.8 × 2) = 1600` and `requiredTrainEquivalents: 1`. With no train records, its status is `SHORTAGE` against the empty input; the response suppresses eligibility counts and shortage counts and clearly labels fleet assessment `NOT_PROVIDED`. This does not say the real fleet is short. With user-provided records, the planner evaluates those records and can return `READY` or `SHORTAGE` for that supplied set only.

Input size guardrails (passenger load up to 1 billion, nominal capacity up to 100,000, service cycles up to 100, standby target up to 200, and up to 200 train records) limit tool payloads and numeric overflow risk. They are software bounds, not railway safety limits or operating standards.

Capacity, load factor, cycle count, standby target, and time configuration are project assumptions, not official railway standards. The planner has no route-compatibility field and returns an eligibility assessment, not train assignments or a dispatch instruction. The backend blocks using both the saved-forecast and planning tools in the same agent request, so a station forecast cannot be handed from one tool to the other. The model is instructed not to relabel forecast values as comparable train load.

The system instruction describes MetroInductAI's XGBoost forecasting component, deterministic eligibility logic, and demand-to-induction planning foundation. It allows only the three documented functions. It denies access to project files, the raw BMRCL dataset, live trains, Firebase/Firestore, schedules, and operational systems. It may explain concepts and perform the bounded illustrative calculation from explicit inputs, but must not claim to have run a forecast or operational plan. Current fleet-status, train-eligibility, maintenance-record, and schedule-allocation queries are unavailable because the backend has no authenticated data repository for those records. Model-generated statements are still not guaranteed to be correct; review them as conversational suggestions.

The service does not persist prompts or responses in application code. Provider retention and processing follow the provider account's settings and terms. No real model call was made for tests. The model name is configurable because model availability and access can change.

## Quality evaluation and optional live smoke test

`ml/tests/agent_evaluation_cases.py` contains eight criteria-based scenarios: project purpose, XGBoost, forecast-to-planning relationship, unavailable live forecast, unavailable train availability, dispatch request, ambiguous request, and an unrelated question. Agent tests use mocked model turns to check prompt coverage, provider message forwarding, request/response contract, allowlisted function declarations, bounded multi-call planning comparisons, and forecast/planner separation. These offline tests verify wiring and stated safeguards; they do not prove that Gemini will follow every criterion in every live response. No exact generated wording is required.

After installing the ML package and setting `METROINDUCT_LLM_API_KEY` in the current terminal, an authorized developer can make one harmless request:

```powershell
python -m metroinduct_ml.api.agent_smoke --confirm-live-call
```

The script exits without sending a request unless `--confirm-live-call` is supplied. It calls the existing provider once, disables SDK retries, prints only the response and basic status, and suppresses a response that exactly contains the configured key. It is not imported by the API, pytest, or frontend build. No key is required for tests. Omit the flag to skip the live call.

Real-time model behavior and wording remain subject to provider/model changes. Manual review is required for the live smoke response; this check is not a forecast-accuracy or operational-decision evaluation.

## Access and security limits

No usable backend authentication exists here. Frontend Firebase sign-in is not sent to or verified by FastAPI. Both agent routes remain restricted to loopback client addresses (`127.0.0.1` or `::1`). This is a development-only boundary, not production authentication; proxy deployment can affect the observed client address. Do not expose this endpoint remotely or connect operational data/actions until server-side authentication and authorization are designed and implemented.
