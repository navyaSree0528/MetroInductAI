# RailSync Technical Documentation

**Audit basis:** source tree, Task 17 browser report and module verification reports reviewed on 2026-12-31.  
**System boundary:** local academic decision-support prototype; no operational railway authorization.

## 1. Architecture

### Major components

| Layer | Responsibilities | Representative files |
| --- | --- | --- |
| React/Vite presentation | Sidebar navigation, eight primary module workspaces, charts, forms, status and export UI | `src/App.tsx`, `src/components/*`, `src/index.css` |
| Frontend domain services | Demand generation/validation, fleet eligibility, planning summary, deterministic allocation, schedule validation/lifecycle, MMTS import preview and export formatting | `src/services/demandForecastService.ts`, `trainEligibility.ts`, `aiInductionEngine.ts`, `planningCoordinator.ts`, `planningSummary.ts`, `railwaySchedule.ts`, `mmtsRailwayDataImport.ts`, `reportCsv.ts` |
| Browser API adapters | Typed requests, response validation, timeouts and UI-safe failures | `src/services/demandForecastApi.ts`, `agentApi.ts`, `cpSatOptimizationApi.ts`, `hyderabadForecastApi.ts` |
| Firebase client | Google Auth, auth restoration, custom-claim check, Firestore database and opt-in emulator wiring | `src/firebase.ts`, `src/services/dataService.ts` |
| Firestore authorization | Default-deny baseline and explicit user/depot scoped rule paths | `firestore.rules`, `firebase.json` |
| Python/FastAPI service | Health, dataset validation, saved-model inference, Hyderabad-specific guarded route, CP-SAT, benchmarks and bounded Gemini agent | `ml/src/metroinduct_ml/api/` |
| Offline experiments | XGBoost experiment artifacts, synthetic MMTS experiment, TypeScript simulator bridge, MAPPO training/evaluation | `ml/src/metroinduct_ml/`, `ml/scripts/`, ignored `ml/experiments/` |
| Data artifacts | Historical MMTS references, HMRL GTFS, synthetic datasets and evaluation/status reports | `data/`, `public/datasets/`, `ml/experiments/` |

The UI is assembled from `App.tsx` rather than a separate server-rendered route layer. Shared state is held in React/application state, services and subscriptions; there is no additional global state-management library. The client can run in an explicitly configured local demo path. A demo profile is not Firebase authentication and does not confer trusted claims.

```mermaid
flowchart LR
  U[Depot user / academic demo] --> UI[React + Vite App]
  UI --> S[Typed frontend services]
  S --> E[Eligibility evaluator]
  S --> P[Planning coordinator and deterministic allocator]
  S --> SCH[Schedule validation/lifecycle]
  S --> EXP[CSV/PDF local export]
  UI --> FB[Firebase Auth + Firestore]
  UI --> API[FastAPI /api/v1]
  API --> XGB[Saved XGBoost inference artifacts]
  API --> CP[Optional CP-SAT allocation]
  API --> GEM[Gemini server-side provider]
  API --> DS[Validated local CSV / experiment artifacts]
  UI --> SIM[Local synthetic demand and fleet]
```

This diagram describes code connections, not proof that every external service was reachable during browser verification.

## 2. Module responsibilities

1. **Dashboard** — combines the current planning snapshot, shared summary/maintenance metrics and synthetic 24-hour demand context.
2. **Demand Forecast** — presents a synthetic scenario cycle, historical BMRCL station-entry evaluation, synthetic Dataset 03 training status, CSV validation and available prediction workflows with separate provenance.
3. **Route Analysis** — displays available route/station network data (current local feed is HMRL GTFS) and demand import validation/aggregation; GTFS does not contain passenger flows.
4. **Fleet & Allocation** — displays fleet records, readiness, eligibility, allocation and optional CP-SAT comparison. Demo data is synthetic/unverified.
5. **Schedule Planning** — validates imported/synthetic schedule structures, assignment eligibility/overlap and review lifecycle; any saved schedule is simulated.
6. **Model Evaluation** — separates historical station-entry forecasting metrics, offline deterministic/CP-SAT/MAPPO policy comparisons and synthetic model results.
7. **Reports** — creates client-side simulated previews and CSV/PDF/print actions. Seven selector entries are present; Route Analysis and Model Evaluation entries focus on their respective workspace data/scope.
8. **Depot Management** — read-only overview from locally configured demo depot and fleet data; it is not a verified depot register or physical occupancy system.

OCR ingestion and AI Assistant are additional tools, not replacements for the core module workflows.

## 3. Data flow and boundaries

```mermaid
flowchart TD
  FLEET[Demo fleet snapshot or authenticated Firestore fleet subscription] --> ELIG[trainEligibility evaluator]
  DEM[synthetic 24-hour planning demand cycle] --> REQ[demandRequirementService]
  REQ --> SUM[planningSummary / planning coordinator]
  ELIG --> SUM
  SUM --> ALLOC[aiInductionEngine: deterministic mileage-first selection]
  ALLOC --> DASH[Dashboard]
  ALLOC --> FAP[Fleet & Allocation]
  ALLOC --> SP[Schedule Planning]
  ALLOC --> REP[Reports]
  BMRCL[BMRCL proxy station-entry observations] --> XGBAPI[FastAPI saved-model inference/evaluation]
  HMRL[HMRL GTFS: routes, stops, trips and planned times] --> ROUTE[Route Analysis]
  MMTS[2021 historic MMTS stop sequences and Dataset 03 synthetic data] --> PREVIEW[MMTS import / local validation preview]
  XGBAPI -. incompatible station-entry measure is blocked from allocation .-> ALLOC
```

### Planning snapshot

The active deterministic path selects a compatible demand cycle, obtains eligibility for the selected operating period, derives required train estimates with configured effective capacity, and allocates only eligible candidates. The shared summary keeps eligible count/capacity, actual allocated/deployed count/capacity, standby, maintenance holding and shortages separate. Synthetic planning demand is not actual occupancy. XGBoost station/route series entries are not converted to train load and do not enter allocation.

### Dataset import

MMTS dataset CSV preview validates supplied types and references locally. Existing Firestore `importMetadata` is metadata-only and intentionally records imported/unverified/not-available-for-planning status. It does not store raw files or approve data. There is no Firebase Storage implementation.

### Reports and schedule

Report CSV/PDF generation reads client-provided current page state and scenario snapshots. The local browser can produce downloads; their bytes were not inspected in the Task 17 browser. Existing Firestore helper functions support maintenance reports, decisions and simulated schedules when trusted claims allow, but the Reports page’s local export is not evidence of persistent report archival. Schedule root/version writes use Firestore transactions and immutable version snapshots, but authenticated persistence was not browser-verified.

## 4. Frontend and backend contracts

`package.json` defines Vite on port 3000, `npm run lint` as `tsc --noEmit`, and `npm run build`. It has no `npm test` script; test files use Node’s test runner through `tsx`.

The FastAPI app is `ml/src/metroinduct_ml/api/main.py`; routers share `/api/v1`:

| Route | Contract purpose |
| --- | --- |
| `GET /api/v1/health` | Python service health |
| `POST /api/v1/datasets/validate` | Uploaded CSV validation/quality response |
| `POST /api/v1/forecasts/run` | Existing saved-model forecast path (station/route series next-hour inference) |
| `GET /api/v1/forecasts/hyderabad/status` | Hyderabad station-entry data/model readiness |
| `POST /api/v1/forecasts/hyderabad/run` | Guarded Hyderabad station-entry experiment/inference path |
| `POST /api/v1/optimization/cp-sat/allocate` | Optional CP-SAT allocation comparison |
| `GET /api/v1/benchmarks/ablation` | Evaluation artifact comparison |
| `GET /api/v1/agent/health`, `POST /api/v1/agent/run` | Bounded agent and tool orchestration |

Frontend adapters validate response shapes, map known errors and enforce request timeouts where implemented. Code-level tests verify contracts and mocked failures. The Task 17 browser session did not establish live FastAPI connectivity.

## 5. Firebase, authentication and persistence

### Initialization and access

`src/firebase.ts` reads `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` and `VITE_FIREBASE_DATABASE_ID`; missing values fail fast. Emulator mode is opt-in through Vite emulator mode and `VITE_USE_FIREBASE_EMULATORS=true`, using the isolated demo project and localhost Auth/Firestore. Client guards inspect Firebase token claims; UI-selected profiles are not trusted.

`firestore.rules` denies by default. User-owned profile/review records are UID-scoped. Depot/trains/reports/decisions/schedules/import metadata/audit access is guarded by `SYSTEM_ADMIN` or matching `DEPOT_MANAGER` depot claims where specified. Simulated schedules must carry `simulated: true`, and version documents are immutable. No production test or rule modification was performed in Task 18.

### Data paths and limits

| Data | Existing mechanism | Audit status |
| --- | --- | --- |
| Fleet | `depots/{depotId}/trains/{trainId}`, snapshot subscription, validated records and trusted writes | Code/tested; live browser persistence not verified |
| Depot config | `depots/{depotId}` can be read/written under claims; current UI derives one `DEFAULT_DEPOT` | Rules/code exist; full register management not implemented |
| Decisions/audit | `depots/{depotId}/decisions/{id}`, `/auditLogs/{id}` | Helpers/rules exist; live writes not verified |
| Maintenance report/review | Depot report helper and user-scoped review records | Existing guarded paths; not equivalent to a complete work-order system |
| Schedule | `depots/{depotId}/schedules/{id}/versions/{versionId}` transactional lifecycle | Simulated lifecycle code/tests; no authenticated browser persistence evidence |
| Import metadata | `depots/{depotId}/importMetadata/{id}` | Hash/provenance/count metadata only; immutable and unverified by rules |
| Raw CSV/PDF file | No Firebase Storage upload service/rules found | Not implemented as durable Storage |
| Generated Reports workspace output | Local CSV/PDF/print path | No report archive established by browser evidence |
| Inspection/work order | No complete persistence workflow | Not implemented |

## 6. Demand forecasting workflow

### Historical BMRCL proxy experiment

The current historical evaluation is a BMRCL station-entry proxy, not Hyderabad/MMTS or train occupancy. Its quality remains `NEEDS_REVIEW`; reported coverage is 77.79%. On the documented shared test subset the baseline/XGBoost metrics are MAE 43.84/36.98, RMSE 93.17/74.02, WAPE 12.64%/10.66% and MAPE 18.53%/21.07%. The model improves MAE, RMSE and WAPE but has higher MAPE. Existing saved artifacts and correction metadata preserve provenance.

### Dataset 03 synthetic experiment

`ml/scripts/train_mmts_synthetic_xgboost.py` uses an explicit synthetic-only policy and existing chronological feature/model runner. Target is simulated `total_station_activity` per station-hour; it is not onboard occupancy. Training was executed and a run artifact exists locally (ignored under `ml/experiments/mmts_synthetic/`). The experiment’s 102,596 held-out test rows report baseline/XGBoost MAE 9.578/6.295, RMSE 13.533/8.717, WAPE 13.13%/8.63%, MAPE 22.13%/16.95%; zero-target MAPE exclusions: 114 for each. `prototype_training_eligible=false`. This does not establish real demand accuracy.

### Hyderabad-specific model

The code has a guarded offline experiment/inference wrapper and `/forecasts/hyderabad` status/run endpoints. No verified Hyderabad passenger-entry dataset was available; therefore no Hyderabad-specific trained model or real metric is established. GTFS schedules are not demand data. No station-entry result is consumed by the allocator.

## 7. Train induction and schedule flow

`trainEligibility.ts` evaluates status/readiness/maintenance/certificate/mileage/cleaning/period conflict inputs. `aiInductionEngine.ts` deterministically chooses eligible trainsets, ordered mileage-first with train ID tie-break. `planningCoordinator.ts` wraps typed demand, service, fleet and scheduling proposals while reconciling with the same deterministic scheduler. The planning summary feeds Dashboard, Fleet, Schedule Planning and Reports. Candidate shortage does not rewrite Service requirements. Plans are simulated; an authenticated Firestore schedule workflow, if used, still stores simulated immutable versions and is not a dispatch system.

Imported timetable validation checks explicit station/route sequence, timestamps, operating-period references and train eligibility where supplied. Historical Dataset 05 remains historical and current validity is unverified. No established current MMTS timetable or verified headway/turnaround/route-block infrastructure inputs exist.

## 8. CP-SAT optimization

`ml/src/metroinduct_ml/optimization/cp_sat.py` implements an optional allocation optimization API through `/api/v1/optimization/cp-sat/allocate`; the TypeScript adapter submits planning request/candidate evidence. It can compare allocation for compatible supplied snapshots. It is not the active allocator and is not a timetable/track scheduling optimizer. Documented synthetic paired tests show it matched deterministic aggregate results in the constrained fixture and found a solver optimum, but this is not operational evidence.

## 9. MAPPO workflow

The TypeScript simulator (`src/services/marlSimulationEnvironment.ts`) remains the simulator authority. Python `ml/src/metroinduct_ml/marl/bridge.py` and `marl_training` bridge exchange JSON-line contracts rather than creating a second simulator. Separate Service and Fleet actors use different observation/action roles; Fleet action masks and simulator validation protect hard eligibility. A centralized critic, PPO clipped objective, GAE, versioned checkpoints, reward/credit configurations and experiment reports exist.

Three policy seeds were trained for 12 episodes each (36 total). The held-out deterministic synthetic evaluation documented six paired cases across baseline/surge and three simulator seed labels; simulator seeds are repeatability IDs, not independent stochastic environments. MAPPO mean coverage (43.52%) and shared reward (0.5302) were below the rule allocator/deterministic agents (53.87% and 0.5823). All evaluated methods had zero eligibility violations. MAPPO remains offline, experimental and unintegrated with live planning.

## 10. Testing strategy and final status

- Frontend unit/component/service tests use `tsx --test` over `src/**/*.test.ts[x]`. Current full result: 473 total, 451 passed, 0 failed, 22 skipped.
- `npm run lint` is a TypeScript no-emit check; `npm run build` produces the Vite bundle.
- Firestore rules tests use `npm run test:firestore-rules` with the isolated Auth/Firestore emulator. In this Task 18 run, the test runner reported 21 passed/0 failed/0 skipped, but Firebase CLI exited nonzero with an unexpected error during emulator shutdown/update-config handling. Treat test assertions as passed but the wrapper as **not cleanly verified**.
- Python tests are under `ml/tests`, configured by `ml/pyproject.toml`; `pytest` is a declared dev optional dependency. `python -m pytest ml/tests -q` was blocked because pytest is absent in the current Python 3.14 interpreter. No dependencies were installed during this audit.
- `git diff --check` passed, with existing line-ending notices.

See `RAILSYNC_FINAL_PROJECT_STATUS.md`, `RAILSYNC_PENDING_WORK.md`, `RAILSYNC_FINAL_READINESS_CHECKLIST.md`, and the individual module verification reports for concise status and dependencies.
