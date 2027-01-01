# MetroInductAI ML Service

This separate Python service accepts temporary CSV uploads for validation and, when compatible saved model artifacts are present, can run the existing next-hour XGBoost inference pipeline. It also provides Python-only feature-generation and evaluation libraries. It is separate from the React + TypeScript app so the Python ML stack can be developed without becoming frontend dependencies. It does not persist source datasets or connect to Firebase.

## Local setup (Windows PowerShell)

From the repository root:

```powershell
py -3 -m venv ml/.venv
ml/.venv/Scripts/Activate.ps1
python -m pip install --upgrade pip
python -m pip install -e "./ml[dev]"
```

If PowerShell blocks environment activation, invoke `ml/.venv/Scripts/python.exe` directly instead.

## Start and test

Start from the repository root:

```powershell
python -m uvicorn metroinduct_ml.api.main:app --app-dir ml/src --reload
```

The local service listens on `http://127.0.0.1:8000`. Run its tests with:

```powershell
python -m pytest ml/tests
```

## Conversational agent (Gemini)

The ML service's `POST /api/v1/agent/run` endpoint uses Google's server-side `google-genai` Python SDK to generate a conversational response. The API key is read only from the FastAPI process environment; it is never included in responses. Configure it in PowerShell before starting the service:

```powershell
$env:METROINDUCT_LLM_API_KEY = "<your Google AI API key>"
$env:METROINDUCT_LLM_MODEL = "gemini-3.8-flash"
$env:METROINDUCT_LLM_TIMEOUT = "30"
python -m uvicorn metroinduct_ml.api.main:app --app-dir ml/src --reload
```

`METROINDUCT_LLM_PROVIDER` currently accepts `gemini` only. `METROINDUCT_LLM_MODEL` defaults to `gemini-3.8-flash`; `METROINDUCT_LLM_TIMEOUT` defaults to 30 seconds and allows values above zero through 120 seconds. The key is required for successful requests; without it the endpoint returns a safe structured 503 error. The service reads environment variables directly and does not auto-load `.env`. `.env*` files are ignored by Git except `.env.example`; never use a `VITE_` variable for a secret.

For local React integration, `VITE_METROINDUCT_API_URL` is the backend origin and defaults to `http://127.0.0.1:8000`; the tracked `.env.example` contains this non-secret URL. The backend CORS policy permits only `http://localhost:3000` and `http://127.0.0.1:3000`, without credentials. Run FastAPI with the server-side key in one terminal, then run `npm run dev` from the repository root in another and open the app on localhost. The browser calls only this FastAPI endpoint; it never receives the Gemini key. CORS does not authenticate users, and the agent remains loopback-only and development-only.

Automated tests inject fake providers and do not need a real key or make paid API calls. Gemini can request three backend-controlled tools: `get_available_demand_forecast` reads the latest completed local inference artifact; `calculate_demand_to_induction_plan` invokes the existing TypeScript planner for explicit compatible user inputs; and `get_model_evaluation_benchmarks` reads saved historical evaluation and ablation summaries. The planner bridge requires Node.js and the repository's existing `tsx` package. The agent has no access to current trains, Firebase, maintenance records, or saved schedules. It never automatically converts station forecast values into train load, and the backend blocks using forecast retrieval and planning tools in the same request. Planning results are illustrative, not operational. The routes remain loopback-only, which is a development restriction rather than production authentication. See [`docs/agent-backend-boundary.md`](docs/agent-backend-boundary.md) for supported inputs, assumptions, result limits, and examples.

The criteria-based agent evaluation scenarios are in `ml/tests/agent_evaluation_cases.py`. To intentionally send one harmless live request after configuring the key, run `python -m metroinduct_ml.api.agent_smoke --confirm-live-call` from the repository root. Without the explicit flag, it makes no call. This smoke test is manual only and is not a test/build step.

## CSV upload contract

The endpoint accepts a UTF-8 CSV file with a header row and explicit JSON column mapping. Headers can use any names. Required values are passenger count, a timestamp or date-plus-hour mapping, and station ID for station-level datasets. Route ID is optional. Example file:

```csv
Date,Hour,Station,Ridership,Route,Source
01-08-2025,0,Attiguppe,0,Purple,Gate counter
01-08-2025,1,Attiguppe,65,Purple,Gate counter
```

Example `column_mapping` form value:

```json
{"date":"Date","hour":"Hour","passenger_count":"Ridership","station_id":"Station","route_id":"Route","data_source":"Source","station_level":true}
```

Send the multipart request from PowerShell (replace the file path with your CSV path):

```powershell
curl.exe -X POST "http://127.0.0.1:8000/api/v1/datasets/validate" `
  -F "file=@C:\data\ridership.csv;type=text/csv" `
  -F 'column_mapping={"date":"Date","hour":"Hour","passenger_count":"Ridership","station_id":"Station","route_id":"Route","data_source":"Source","station_level":true}' `
  -F "timezone_offset_minutes=330" `
  -F "interval_minutes=60" `
  -F "dataset_name=Bengaluru hourly sample"
```

Alternatively, inspect the schemas and try the endpoint in the interactive API docs at `http://127.0.0.1:8000/docs`.

## Validation behavior

- The default source offset is UTC+05:30 (330 minutes); the request can override it. Timezone-free timestamps and date/hour values are interpreted as local wall-clock time and normalized to UTC once. Timezone-aware timestamps retain their represented instant. The offset is fixed for the request; timezone database/DST rules are not implemented.
- Supported date-only values are ISO `YYYY-MM-DD` and explicit day-first `DD-MM-YYYY`. Timestamp values accept ISO-like date/time strings, optionally with `Z` or a numeric offset. Calendar values and hours are checked strictly.
- Passenger counts must be finite numeric values and nonnegative. Zero is valid. Empty and malformed values are reported separately.
- Station and route identifiers are trimmed for identity checks; the original field values remain in raw row samples. A blank station is rejected when `station_level` is true (the default). No station names are invented or remapped. An optional `data_source` mapping retains per-row provenance labels; `dataset_name` provides a dataset-level label.
- Duplicate identity is normalized timestamp + station ID + route ID. Duplicate rows are classified and counted; distinct stations or routes at the same instant are separate series.
- Sampling interval defaults to 60 minutes and can be configured from 1 to 1440 minutes. Coverage is the sum of distinct observed intervals divided by expected intervals between each accepted series’ first and last observations. Missing internal intervals are counted and up to 20 example timestamps are returned. Missing rows before the first or after the last observed row are outside this observed-span coverage measure.
- Suspicious values use global Tukey IQR fences and a global MAD score above 3.5; sudden changes use a per-series consecutive-interval MAD score above 3.5, matching the current project’s review conventions. These are review flags only: flagged observations remain accepted unless a separate validation rule rejects them.
- Rejected rows violate a row-level validation rule or duplicate a series period. Suspicious accepted rows pass validation and are retained with a warning. Reports contain no more than five accepted and five rejected raw-row samples; the full upload is not returned or stored.
- Uploads are limited by default to 25 MiB and 150,000 nonblank data rows. Configure `METROINDUCT_ML_MAX_UPLOAD_BYTES` and `METROINDUCT_ML_MAX_CSV_ROWS` with positive integers for local service limits. Exceeding either limit returns HTTP 413. Invalid CSV syntax or non-UTF-8 input returns HTTP 400; invalid column mapping returns HTTP 422; parseable datasets with missing mapped columns receive a structured `INVALID` report.

## Current endpoints

- `GET /api/v1/health` — service health and version.
- `POST /api/v1/datasets/validate` — temporary multipart CSV validation report.
- `POST /api/v1/forecasts/run` — local saved-model next-hour inference for a mapped station-level CSV upload.
- `GET /api/v1/agent/health` — loopback-only agent health and provider-configuration mode.
- `POST /api/v1/agent/run` — loopback-only Gemini conversation endpoint, preserving the v1 agent contract.

Validation is in-memory and does not create a reusable dataset ID or store the upload after the request. The generated response ID identifies that report only. The feature-generation library is not exposed through an API endpoint and is not connected to the validation route. Authentication and dataset persistence are not implemented.

Feature schema v1 and the exact TypeScript parity methodology are documented in [`docs/features.md`](docs/features.md).

Chronological splitting, the station/route-specific hour-of-week baseline, metrics, shared-row comparisons, and leakage-safe evaluation workflow are documented in [`docs/evaluation.md`](docs/evaluation.md).

The first local XGBoost experiment and exact run command are documented in [`docs/first-xgboost-experiment.md`](docs/first-xgboost-experiment.md). Install its optional dependencies with `python -m pip install -e "./ml[dev,experiment]"` in the ML virtual environment. Experiment artifacts default to the ignored `ml/experiments/` directory.

The reusable local next-hour inference pipeline, artifact compatibility checks, skip behavior, and prediction CLI are documented in [`docs/inference.md`](docs/inference.md). Prediction outputs default to the ignored `ml/predictions/` directory.

## Frontend forecast run

The Historical Demand Data page can submit the original selected CSV to `POST /api/v1/forecasts/run`. The backend revalidates the upload and runs the existing saved model; browser-side review edits are not applied. The service selects the newest compatible-looking `run_*` directory under `METROINDUCT_ML_MODEL_RUNS_DIR` (default `ml/experiments/`) and returns an actionable error if no run is available or the newest run is invalid. It does not train a model or fall back to synthetic results. Install the existing optional inference dependencies with `python -m pip install -e "./ml[dev,experiment]"`.

The response includes source filename and SHA-256, validation and quality-gate details, model artifact/run metadata, next-hour scope, demand measure, warnings, and up to ten predicted station/route series. Each run writes its prediction artifact under `METROINDUCT_FORECAST_PREDICTIONS_DIR` (default `ml/predictions/`). These Bengaluru BMRCL station/route entry forecasts are proxy data, are not verified by the pipeline, are not train onboard load or a system total, and are never passed to the induction allocator. Successful inference does not imply readiness or forecast accuracy. Configure `METROINDUCT_ML_MODEL_RUNS_DIR` and `METROINDUCT_FORECAST_PREDICTIONS_DIR` only in the backend environment.

The LLM agent endpoint is not connected to the TypeScript Agent Core, Firebase, operational train data, forecast generation/inference, or operational allocation. It can retrieve an already saved local forecast artifact and run the deterministic planner only with explicit user-provided compatible inputs. Its development-only loopback boundary is not production authentication. See [`docs/agent-backend-boundary.md`](docs/agent-backend-boundary.md) for the API contract and limitations.
