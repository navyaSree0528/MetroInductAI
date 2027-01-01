# RailSync System Documentation

## 1. Project overview, problem statement and research objectives

RailSync is a local railway planning and decision-support prototype. It brings together depot and fleet records, demand-data workflows, route/network analysis, timetable and schedule review, simulated allocation, forecasting experiments, reports, and an AI assistant interface.

The project addresses the software problem of organizing heterogeneous demand, fleet-readiness, route, timetable and schedule information so a depot user can inspect a proposed induction plan and its constraints. Its research objectives include building a data-quality-aware passenger-demand pipeline, comparing rule-based and constraint-programming allocation, and studying cooperative Service/Fleet policies in an offline simulator. These objectives do not establish that the platform has verified MMTS operational inputs or can authorize real train movements.

The current implementation is a prototype and research workspace. Its screens and outputs must not be treated as an official railway record, a dispatch instruction, or evidence of operational suitability. Fleet demo records are synthetic or unverified. Passenger-entry observations and predictions are not onboard train occupancy. The active planner is deterministic and rule-based; CP-SAT is an optional comparison, and MAPPO remains offline and experimental.

This document describes the implementation inspected in the repository and the checks run during the final integration review. It distinguishes implemented paths from experimental or unavailable ones.

## 2. System architecture

```text
React + TypeScript application
  ├─ shared application state and planning snapshot (src/App.tsx)
  ├─ Dashboard / Demand Forecast / Route Analysis
  ├─ Fleet & Allocation / Schedule Planning / Model Evaluation / Reports
  ├─ client-side validation, aggregation, eligibility and deterministic planning services
  ├─ Firebase Auth and Firestore services (when configured)
  └─ HTTP clients for the local FastAPI forecasting, benchmark, agent and CP-SAT APIs

FastAPI + Python ML service (ml/src/metroinduct_ml)
  ├─ health and dataset validation
  ├─ saved-model forecast inference
  ├─ Hyderabad station-series forecast and evaluation support
  ├─ benchmark and Gemini agent endpoints
  └─ optional CP-SAT allocation comparison

Offline/research assets
  ├─ versioned synthetic MMTS Dataset 03 and its separately labelled XGBoost run
  ├─ offline MAPPO training/evaluation artifacts
  └─ historical MMTS station/route source files and documentation
```

The browser application and Python service are separate processes. A successful frontend build does not prove that the Python service, Firebase, or Gemini is available. The TypeScript coordinator is the live application planning path; Python forecasting and optional optimization endpoints do not silently replace it.

### Main technology

| Area | Implementation |
|---|---|
| Frontend | React 19, TypeScript, Vite, Recharts, Lucide icons |
| Client backend | FastAPI, Pydantic, Python package under `ml/src/metroinduct_ml` |
| Forecasting | XGBoost saved-model inference and offline training/evaluation runners |
| Optional optimization | OR-Tools CP-SAT endpoint, comparison-only |
| Authentication/persistence | Firebase Auth and Firestore, subject to configured client environment, trusted claims and rules |
| Offline MARL research | PyTorch MAPPO implementation connected to the TypeScript simulation bridge; not live application planning |

## 3. Application modules and data flow

The primary navigation includes Dashboard, Demand Forecast, Route Analysis, Fleet & Allocation, Schedule Planning, Model Evaluation, Reports, and Depot Management.

| Module | Inputs | Outputs | Dependencies | Implementation status |
|---|---|---|---|---|
| Dashboard | Shared fleet state, selected period, shared planning result, synthetic planning demand | Fleet/allocation summary, warnings and demand chart | `App.tsx`, `planningCoordinator.ts`, shared maintenance/summary services | Implemented; synthetic inputs and unverified fleet limit operational meaning |
| Demand Forecast | Historical CSV/session data, synthetic profile, forecast API/status artifacts | Dataset review/validation, synthetic cycle forecast, next-hour station/route inference when available | Browser ingestion services, FastAPI forecast routes, saved artifacts | Implemented with separate synthetic and station-entry paths; station entries are excluded from allocation |
| Route Analysis | Hyderabad Metro GTFS/network information and user-imported Hyderabad demand | Network/station/route and OD/segment analysis where evidence exists | GTFS loader/network model and session import/aggregation services | Implemented for available network and imported data; passenger observations are not inherent in GTFS |
| Fleet & Allocation | Fleet snapshot, shared eligibility and planning result; optional CP-SAT request | Fleet/readiness view, deterministic assignments/shortages, comparison proposal | Firebase/data service, eligibility, coordinator, TypeScript allocator, FastAPI CP-SAT | Deterministic planner active; CP-SAT comparison-only |
| Schedule Planning | Planning result, timetable inputs, fleet eligibility and review state | Simulated schedule proposal, validation and review/persistence flow | Shared planning state, schedule services, Firebase when authorized | Implemented as simulated/human-review workflow; not dispatch authorization |
| Model Evaluation | Saved model reports and offline experiment artifacts | Forecast metrics and research comparisons | Python evaluation artifacts and frontend readers | Implemented for available artifacts; results retain provenance and do not imply operational accuracy |
| Reports | Shared planning/fleet/demand state and generated report data | Client-side preview, CSV/PDF and print output | Reports view and export helpers | Implemented; reports may be simulated or incomplete when source records are unavailable |
| Depot Management | Authenticated identity and depot-scoped Firebase records when configured | Depot/train/schedule workflows and review state | Firebase Auth, Firestore data service and security rules | Implemented subject to valid environment, trusted claims and rules; no production verification |

`src/App.tsx` constructs the application planning snapshot and calls `runPlanningCoordinator` in `src/services/planningCoordinator.ts`. Shared eligibility is evaluated by `src/services/trainEligibility.ts`; the deterministic allocator is implemented in `src/services/aiInductionEngine.ts`. Derived maintenance and planning metrics are exposed by shared services, including `fleetMaintenanceMetrics.ts` and `planningSummary.ts`. Pages should be understood as views of that state where they consume the shared result; page-specific analysis and import previews may remain local/session-scoped.

## 4. Data sources, provenance and separation

### 4.1 Fleet and maintenance

The application has synthetic/demo fleet fixtures and Firebase-backed depot train records. The app validates records at the read boundary and uses authentication, depot scope, and trusted custom claims for protected reads/writes. Demo fixture values are not verified operational facts. Legacy `currentStatus`, operational availability, readiness, maintenance/cleaning condition, eligibility, and a planning allocation are separate concepts and should not be collapsed into one status label.

Maintenance CSV/PDF review produces proposed changes. Uploading or parsing alone is not authority to change fleet records. Persisted writes depend on an authenticated user with trusted depot-write claims and Firestore rules. A human review record is distinct from fleet state; no finding should be presented as authority-verified maintenance unless an external verified source establishes that status.

### 4.2 Hyderabad MMTS station and route foundation

Dataset 01 station master and route mapping are based on a historical 22 October 2021 timetable plus identity/coordinate research. The retained 2019 timetable KMs values are source values, not established consecutive section distances. Dataset 02 uses historical station sequences; its 66 consecutive section distances are unverified. These files do not prove current MMTS services or a complete current network.

Dataset 03 is generated synthetic demand. It is not observed MMTS demand. Its generated station activity/OD/section tables and downstream metrics are explicitly synthetic. Do not infer real passenger flows, occupancy, or operating performance from them.

The Route Analysis network source uses Hyderabad Metro GTFS (HMRL metro context). HMRL stations, routes and schedules must remain distinct from MMTS railway station data. GTFS establishes scheduled network/service data; it does not provide passenger counts or OD flows.

### 4.3 Other historical passenger data

The existing BMRCL/MTA historical station or route entries are external-geography station-entry datasets and are not Hyderabad MMTS observations. The saved regular XGBoost path can return a next-hour station/route-series passenger-entry prediction. That target is not train occupancy, a train-load-window passenger count, a system-wide total, or a train requirement. MTA and BMRCL artifacts remain separate from MMTS assets.

### 4.4 Demand compatibility boundary

The deterministic planner requires a compatible passenger count for a defined train-load window. No verified conversion from station entries (or station OD marginals alone) to passenger load per train-load window is established. The Hyderabad XGBoost station-entry output is therefore not a valid direct input to service requirement or allocation. The active demonstration planner continues to use its separately labelled synthetic train-load-window scenario.

Future genuine integration requires defensible passenger OD flows or another validated load measurement, time-window semantics, route and direction mapping, service frequency/headway and passenger distribution evidence, quality/provenance, and a documented aggregation/conversion method. No conversion should be inferred from GTFS or station entries alone.

## 5. Forecasting

### Existing saved-model inference

The Python service exposes saved-model forecast routes from `ml/src/metroinduct_ml/api/routes/forecasts.py`; Hyderabad-specific forecast routes are in `routes/hyderabad_forecasts.py`. Inference is a one-hour-ahead prediction for each supported station/route series when a compatible saved artifact and input are available. It is not a recursive 24-hour XGBoost output. Forecast and dataset validation statuses are separate from model execution status and from prototype-training approval.

The pre-existing genuine-data pipeline has quality limitations and does not establish genuine Hyderabad MMTS forecasting readiness. Its station/route passenger-entry measure is incompatible with the planner's train-load-window contract absent a supported conversion.

### Dataset 03 synthetic XGBoost experiment

The separate run is labelled `SYNTHETIC_PIPELINE_DEVELOPMENT`, and all its results describe generated station activity only:

- Run: `mmts_synth_run_20261230T170546Z_9edbf1f1`.
- Dataset: 683,904 synthetic station-hour rows, 26 stations, with a chronological 70/15/15 train/validation/test split; the saved report records 478,712 train rows and 102,596 rows each for validation and test.
- Target: `total_station_activity`, described as simulated station passenger activity per station-hour, not onboard occupancy.
- Forecast horizon: one hour ahead per station series; no recursive 24-hour forecast.
- Seed: 20250303.
- Dataset table hashes and report path are preserved in `data/processed/passenger_demand/synthetic/dataset_03_xgboost_integration_status.json` and the corresponding `public/datasets/mmts_dataset_03_xgboost_status.json`.
- The synthetic pipeline checks passed; 10,062 station-aware flags were retained for review. Genuine-data quality remains `NEEDS_REVIEW` and `prototype_training_eligible` remains false.

On the saved synthetic test set (102,596 rows), baseline MAE/RMSE/WAPE/MAPE are 9.57797 / 13.53292 / 13.13203% / 22.13328%; XGBoost values are 6.29454 / 8.71707 / 8.63023% / 16.95424%. MAPE excludes 114 zero-target rows for both models, leaving 102,482 rows. These are generated-data results only, not real MMTS forecast accuracy or proof of operational performance.

The synthetic XGBoost artifact is separate from genuine-data and prior Hyderabad model artifacts. It does not make genuine prototype training eligible and is not connected to active induction planning.

## 6. Planning and allocation

### Deterministic active planner

The active planner evaluates hard eligibility first and then uses deterministic rule-based allocation. Existing selection behavior prioritizes lower mileage with train ID as a stable tie-break. Eligibility restrictions are not overridden by demand or a learned policy. Service requirements use the established demand/capacity service; configured nominal capacity and comfort factor yield effective capacity, and deployment demand is rounded according to the existing service. Standby requirements remain distinct. An insufficient eligible fleet is reported as a shortage rather than by falsifying eligibility or silently changing the request.

The shared planning coordinator passes a common period/fleet snapshot through demand/service/fleet/scheduling proposal steps and reconciles final scheduler assignments. The content snapshot reference supports consistency checks but does not prove that the backend has authoritative, transactionally fresh fleet data throughout planning.

### Optional CP-SAT comparison

`POST /api/v1/optimization/cp-sat/allocate` exposes an independent simulated comparison. It uses role-specific eligibility booleans supplied by the TypeScript service and does not reconstruct or weaken eligibility. It enforces at most one role per train and reports deployment and standby shortfalls separately. Its staged objective minimizes passenger shortfall, deployment shortage, standby shortage, and then mileage rank. It does not save or approve the result and is not the active planner.

The endpoint does not establish route compatibility, headways, crew, platform/track, turnback, or other unavailable operational constraints. A comparison on a shared snapshot is not evidence of broad superiority. The detailed contract and limits are in `ml/docs/cp-sat-optimization.md`.

### Schedule and reports

Schedules are simulated proposals and may be persisted in scoped Firestore records where authorization and rules allow. Review state is separate from dispatch authorization. Reports are generated from available client/application state and may be incomplete where a schedule or source dataset is absent. CSV/PDF/print outputs must preserve simulated, synthetic, and unverified qualifiers.

## 7. MAPPO research status

The MAPPO code and experiment pipeline are offline research only. The TypeScript simulation remains the authoritative simulator through a JSON-lines bridge. Service and Fleet actors are separate; the Fleet actor uses action masks and the simulator enforces legal assignments. A centralized critic and PPO/GAE training are implemented. Checkpoints are not loaded into live application planning, and deterministic policies remain available as baselines.

The reported Task 17 comparison did not show MAPPO outperforming the deterministic baseline. In the cited synthetic simulation evaluation, mean demand coverage was 43.52% for MAPPO versus 53.87% for the deterministic baseline, and shared reward was 0.5302 versus 0.5823. These are synthetic environment metrics and not railway operational validation. Policy seeds are not independent stochastic real-world scenarios. Details, configurations, and limitations are in `ml/docs/marl-task5-training-evaluation.md` and `ml/docs/marl-training-foundation.md`.

Do not describe the present live planner as MARL. No learned MAPPO policy is connected to live planning or Firestore.

## 8. Firebase, security and persistence

The frontend Firebase configuration is supplied through Vite environment variables; local environment values must not be committed. Emulator behavior is opt-in and uses the configured demo emulator project/ports. Auth state is observed in the application, and identity changes clear prior-user scoped state. Firestore rules and trusted custom claims scope depot reads/writes; a client-side role label is not authorization.

The inspected data service uses depot-scoped Firestore records for depots/trains, schedules and versions, reports/decisions, audit logs and import metadata. Maintenance review records are user-scoped under `users/{uid}/maintenanceReviews`. Rules tests cover owner, depot and trusted-role boundaries. The precise deployed production state is not verified in this audit.

No Firebase Storage SDK/workflow was found for uploaded document archival. A UI or product description that mentions Cloud Storage Sync must not imply it is implemented. This audit used only the isolated emulator tests and did not access production Firebase or provision real trusted claims.

## 9. FastAPI services and local startup

Routers are registered in `ml/src/metroinduct_ml/api/main.py` under `/api/v1`, including health, datasets, forecasts, Hyderabad forecasts, optimization, benchmarks and agent routes. Concrete contracts are defined by the route modules and Pydantic schemas. The service loads configuration from environment; no provider key is embedded in frontend code. Gemini is server-side and requires a valid backend configuration. Live Gemini behavior was not tested because no usable key was available; the application must report unavailable/configuration/provider errors honestly.

| Endpoint | Purpose | Integration boundary |
|---|---|---|
| `GET /api/v1/health` | Backend health/version | Does not prove Firebase, model artifact, or Gemini readiness |
| `POST /api/v1/datasets/validate` | Validate an uploaded dataset | Validation/readiness is separate from successful upload parsing |
| `POST /api/v1/forecasts/run` | Run supported saved-model forecast from uploaded input | Next-hour station/route series; not train occupancy |
| `GET /api/v1/forecasts/hyderabad/status`, `POST /api/v1/forecasts/hyderabad/run` | Hyderabad model status and inference | Station-entry measure retains its own compatibility and data-quality limits |
| `POST /api/v1/optimization/cp-sat/allocate` | Optional CP-SAT allocation proposal | Comparison only; no persistence or active-planner replacement |
| `GET /api/v1/benchmarks/ablation` | Retrieve saved benchmark artifact | Returns available saved experiment records; does not create evidence of operational performance |
| `GET /api/v1/agent/health`, `POST /api/v1/agent/run` | Agent configuration and conversation/tool workflow | Gemini requires server configuration; live provider was not verified |

The frontend communicates through typed service clients, but the local API was not reachable in the browser/test host during this verification attempt. Therefore route contracts were inspected and covered by Python/client tests, while live frontend-to-backend HTTP behavior remains unverified here.

Typical local commands, from the repository root (PowerShell):

```powershell
npm install
npm run dev
```

The Vite script is configured for port 3000. The backend documented command is:

```powershell
ml/.venv/Scripts/python.exe -m uvicorn metroinduct_ml.api.main:app --app-dir ml/src --reload
```

It defaults to port 8000. Python dependencies must first be installed in `ml/.venv` according to `ml/pyproject.toml`/the project setup. API keys and local Firebase values belong in local environment configuration and should never be copied into this document or source control.

To run the frontend with the isolated emulator mode, configure the documented local emulator environment and start the Firestore/Auth emulators separately before using `npm run dev:emulator` (port 3011). Emulator startup does not validate production Firebase authorization.

## 10. Test and verification results

Checks run for this integration review:

| Check | Result | Notes |
|---|---|---|
| Frontend TypeScript test files via `npx tsx --test` in batches with process-only local Firebase placeholders | 448 passed, 0 failed, 22 skipped, 470 total | Skips are emulator-dependent tests. The first run without the required test environment failed during Firebase initialization; the configured rerun passed. |
| Python suite: `PYTHONPATH=ml/src;ml` and `ml/.venv/Scripts/python.exe -m pytest ml/tests -q` | 319 passed | One Starlette deprecation warning. Initial narrower `PYTHONPATH=ml/src` collection failed because a test imports `scripts.*`; corrected path enabled collection. |
| `npm run test:maintenance-persistence` | 17 passed | No failures. |
| Firebase rules/persistence emulator suite | 21 passed | Assertions completed successfully in isolated demo project. Firebase CLI then exited with a post-test update-check/config-store error (exit code 1); it was not a test assertion failure. A retry again showed 21/21 passing before the same CLI teardown/update-check error. |
| `npm run lint` | Passed | TypeScript check. |
| `npm run build` | Passed with warnings | Vite reports `__dirname` use in `vite.config.ts`, chunks above 500 kB (main bundle ~2.5 MB and PDF worker ~1.3 MB), and ineffective dynamic imports for modules also statically imported. |
| Python compileall | Passed | `ml/src`, scripts and synthetic training entry point compiled. |
| `git diff --check` | Passed | Existing line-ending conversion warnings were noted; no whitespace errors. |

The repository does not define a single `npm test` script. The discovered TypeScript tests were executed in batches. Emulator-only skipped frontend tests were separately exercised through the emulator wrapper; assertions passed even though the Firebase CLI wrapper ended unsuccessfully during its update-check/config-store step.

No Playwright, Cypress, or other browser end-to-end runner is configured in `package.json`. The existing frontend tests are TypeScript unit/integration tests. Focused planning coordinator, demand compatibility, fleet readiness, schedule lifecycle, CP-SAT client, reports, Hyderabad data, and emulator rules/persistence tests cover important module contracts; they do not substitute for a successful browser-driven end-to-end run.

### Browser and live integrations

Browser verification is **not verified**. A fresh `npm run dev` attempt logged that port 3000 was already in use, then Vite reported ready on port 3001. The in-app browser request to `http://127.0.0.1:3001/` returned `net::ERR_CONNECTION_TIMED_OUT`; a PowerShell HTTP probe also timed out. A probe of `http://127.0.0.1:8000/api/v1/health` timed out as well. Earlier, Vite had reported ready on `http://127.0.0.1:3011/`, but browser and host requests also failed. The Vite process started for this retry was stopped afterward. These observations point to local process/network isolation or port ownership, but do not prove which; no unrelated process was terminated. No frontend render or end-to-end browser workflow is claimed.

Production Firebase, browser account switching, authenticated writes with legitimately provisioned trusted claims, and live Gemini were not verified. These require an authorized local setup and/or browser network access. No production credentials were used.

## 11. Known limitations and risks

### Critical for operational use

- No verified real MMTS time-dependent OD or train-load-window demand source is established; the current active demand scenario is synthetic.
- Synthetic/demo fleet data and unverified fields cannot support operational readiness claims.
- No production Firebase authorization deployment or operational write workflow was verified.
- No real-world train dispatch authorization or live railway operating-system integration exists in the audited path.

### High priority before stronger claims

- Dataset 01/02 evidence is historical; all Dataset 02 section distances remain unverified and historical route sequences do not prove current service.
- HMRL GTFS network data cannot be represented as MMTS railway data and contains no ridership/OD counts.
- Station-entry XGBoost predictions cannot supply train-load demand without a validated conversion contract.
- CP-SAT has limited planning constraints and is comparison-only.
- MAPPO did not beat the deterministic baseline in the cited synthetic evaluation and remains offline/experimental.
- Browser-based end-to-end interaction was blocked in the audit environment.

### Medium priority

- Frontend bundle size and Vite configuration warnings should be reviewed in a separate performance/build task.
- The Firebase emulator test wrapper's post-run update-check/config-store error should be fixed in the development environment; its actual 21 rules/persistence assertions passed.
- A content hash identifies a captured snapshot but does not establish transactional freshness against concurrent remote Firestore changes.
- No Firebase Storage document archive was identified.

## 12. Recommended next actions

1. Complete a browser run in a local environment where Vite, the API, and the browser share reachable loopback networking; record real screenshots/console observations and exercise the seven modules.
2. Validate emulator sign-in/restoration/account switching and authenticated schedule/maintenance lifecycle using only legitimately provisioned emulator claims.
3. Resolve the Firebase CLI update-check environment error separately from the passing emulator test assertions.
4. Obtain authorized, provenance-rich MMTS passenger OD/entry/exit or train-load observations and verified service/route mappings before making genuine demand-to-induction claims.
5. Obtain official engineering evidence for pairwise route-section distances and current service coverage; preserve historical source values and do not infer missing distances.
6. Keep the deterministic planner active until any alternative is evaluated against comparable, validated scenarios and hard constraints.
7. Keep MAPPO and synthetic XGBoost artifacts explicitly research-labelled; do not connect them to live planning on the basis of synthetic metrics.

## 13. Final readiness assessment

These percentages are qualitative engineering assessments, not computed test coverage or certification scores.

| Dimension | Assessment | Basis |
|---|---:|---|
| Software implementation completeness | 82% | Major modules and boundaries are present; browser verification and several real integration capabilities remain incomplete/unverified. |
| Automated test readiness | 92% | 448 frontend tests and 319 Python tests passed; 22 frontend tests skipped in the generic run; emulator assertions passed but CLI wrapper teardown exits 1. |
| Local academic demonstration readiness | 75% | Suitable for demonstrating simulated workflows, historical data handling and explicit research boundaries after local browser connectivity is confirmed. Do not present as operational validation. |
| Real data/model readiness for MMTS planning | 25% | Station/route and synthetic foundations exist, but genuine compatible demand and verified section distances/current service evidence are missing. |
| Production/operational readiness | 10% | No production authorization, verified operational data, live dispatch integration, or operational validation is established. |

**Verdict: READY WITH LIMITATIONS for a local academic demonstration, once the local browser/server connectivity issue is resolved. NOT READY for production or operational train planning.** Demonstrate deterministic simulated planning, data provenance boundaries, optional CP-SAT comparison, and offline MAPPO research honestly. Do not present synthetic demand or fleet records, saved station-entry forecasts, or MAPPO results as verified railway performance.
