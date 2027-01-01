# RailSync Final Project Status

**Audit date:** 2026-12-31  
**Scope:** Tasks 1–18 evidence review, current source inspection, local browser review, and final available checks.  
**Overall:** **READY WITH LIMITATIONS for a local academic demonstration; NOT READY for railway operations or production.**

## 1. Project overview

RailSync is a React/TypeScript decision-support prototype for passenger-demand exploration, fleet eligibility, deterministic train induction, schedule review, model evaluation, reporting and depot overview. Its synthetic scenarios support demonstration and algorithm development. The repository does not establish that its demo fleet, demand, depot capacity or allocation represents current Hyderabad MMTS operations.

## 2. Architecture and application modules

The frontend is a Vite React application. `src/App.tsx` owns the active module, selected operating period, fleet snapshot and orchestration of planning and review flows. Pure calculations live under `src/services/`; module workspaces and visualizations live under `src/components/`. A separate Python/FastAPI project under `ml/` provides validation, forecasting, benchmark, optimization and agent APIs. Firebase Auth and Firestore are initialized in `src/firebase.ts`; trusted custom claims and depot-scoped rules protect supported reads/writes.

**Technology stack:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Recharts, Firebase Web SDK/Auth/Firestore, Python 3.11+ project metadata with FastAPI/Pydantic/Uvicorn, XGBoost, NumPy, PyTorch for offline MAPPO, and OR-Tools for optional CP-SAT comparison.

| Module | Implementation status | Verification / key limitation |
| --- | --- | --- |
| Dashboard | Implemented | Local browser verified. Uses the synthetic planning snapshot and synthetic demand cycle. |
| Demand Forecast | Implemented with separate sources | Local browser verified. Synthetic cycle, synthetic XGBoost experiment, and historical BMRCL station-entry evaluation are labelled separately. Genuine Hyderabad passenger observations are unavailable. |
| Route Analysis | Implemented network/import analysis | Local browser verified. Loaded network is HMRL GTFS (not MMTS), with no passenger OD/flow observations. |
| Fleet & Allocation | Implemented demo register/readiness and planning | Local browser verified. Synthetic fleet, eligibility and deterministic allocation are not real dispatch records. |
| Schedule Planning | Implemented validation and simulated lifecycle | Local browser verified. Firestore lifecycle code exists, but authenticated persistence was not verified. Historical schedule data is not current timetable authority. |
| Model Evaluation | Implemented offline evaluation views | Local browser verified. Historical BMRCL model evaluation and synthetic MARL evaluation are distinct. MAPPO remains offline and underperforms deterministic methods on the documented paired fixture. |
| Reports | Implemented preview and exports | Seven selector entries were verified: Fleet, Depot, Demand, Route Analysis, Allocation, Schedule and Model Evaluation. Route Analysis and Model Evaluation provide workspace-focused export views. Browser download events occurred; downloaded contents were not inspected in the Task 17 browser. |
| Depot Management | Implemented read-only demo overview | Local browser verified. One locally derived demo depot; edit, inspection and work-order workflows are not implemented. Physical occupancy is unavailable. |

OCR ingestion and AI Assistant are additional tools. OCR produces reviewable proposals; it does not verify railway records. The AI Assistant is bounded to supported tools and requires the local backend/Gemini configuration for live provider behavior.

## 3. Implementation and verification status

Task 17 browser report: `RAILSYNC_FINAL_E2E_VERIFICATION.md`. Related reports: `RAILSYNC_REPORTS_VERIFICATION.md`, `RAILSYNC_DEPOT_VERIFICATION.md`, `RAILSYNC_FLEET_ALLOCATION_VERIFICATION.md`, `RAILSYNC_SCHEDULE_PLANNING_VERIFICATION.md`, `RAILSYNC_MODEL_EVALUATION_VERIFICATION.md`, and `RAILSYNC_BROWSER_VERIFICATION_REPORT.md`.

- Frontend test command executed over discovered `src/**/*.test.ts[x]`: **473 tests, 451 passed, 0 failed, 22 skipped**. Skips include emulator-dependent Firestore rules coverage and an opt-in performance test.
- `npm run lint`: passed (`tsc --noEmit`).
- `npm run build`: passed. Vite emitted config-loader, large-chunk, and ineffective dynamic-import warnings.
- `git diff --check`: passed; Git printed LF-to-CRLF normalization advisories for existing files.
- Python backend test command `python -m pytest ml/tests -q`: **blocked** because the available Python 3.14 environment has no `pytest` module. No Python test pass is claimed.
- Isolated Firestore rules test: child test runner reported **21 passed, 0 failed, 0 skipped**. The `firebase emulators:exec` wrapper exited nonzero (first exit 1; retry exit 2) with `Error: An unexpected error has occurred` during shutdown/update-config handling. Treat assertions as passed but the command as **not cleanly passed**.
- Browser: 8/8 primary module page checks passed in signed-out local demo mode; focused navigation, refresh, layout, safe CSV validation and export-trigger checks were observed. No console errors were observed; Recharts initially logged zero-size warnings during render transitions. PDF/CSV download contents and print preview were not confirmed.
- Firebase live authorization/persistence, emulator rules execution (unless the isolated run below completes), live Gemini and authenticated backend integration were not established by Task 17’s browser session.

Task 17 corrected a source-scope disclosure on the synthetic demand view and added a regression test. It did not change model calculations, data or allocation.

### Documentation reconciliation

The Task 17 report described five generated report categories and treated Route Analysis and Model Evaluation as workspace links. The Reports verification document and live source/browser show **seven selectable entries**. The distinction is that the latter two are workspace-focused category views; they do not represent new operational report datasets. No product navigation defect was found. This status document uses the seven-entry description and retains the historical report as written.

## 4. Backend and Firebase status

| Area | In code | Locally tested | Live authorized service |
| --- | --- | --- | --- |
| Firebase initialization | Yes; Vite environment settings; explicit opt-in local emulator configuration | TypeScript tests/build; signed-out demo rendering | Not verified in Task 17 |
| Authentication | Google Auth provider and auth-state restoration; authorization uses Firebase custom claims | Unit coverage and local signed-out UI | No authorized account/custom-claim session verified |
| Firestore fleet | Depot-scoped `depots/{depotId}/trains` subscription/update paths and runtime validation | Pure/unit integration coverage; rules test exists | Not verified in browser |
| Firestore simulated schedules | Transactional create/version/transition and subscriptions | Service/rules-oriented tests exist | Not verified in browser |
| Firestore reports/decisions/audit | Scoped write functions exist; report workspace mainly generates client exports and audit events | Unit coverage, no live report persistence proof | Not verified |
| Dataset/import persistence | `importMetadata` permits metadata-only provenance record under rules; raw data is not stored there | Pure metadata/rules tests | No live write verified |
| Firebase Storage | No application Storage service/upload flow found | Not applicable | Not implemented |
| Depot/inspection/work-order data | Demo depot derived locally; no complete live depot management/inspection/work-order persistence workflow | UI/service tests for demo/validation | Not verified / not implemented as a workflow |
| FastAPI | Health, datasets, forecast, Hyderabad forecast, optimization, benchmarks and agent routers are registered under `/api/v1` | Frontend API client tests and Python tests exist in source | Browser connection not verified in Task 17; Python suite blocked here |
| Gemini | Server-side key, model and timeout configuration; bounded tool orchestration and safe failures | Mocked/provider-contract tests | Live provider response not verified |

Firestore rules are default-deny except explicit user-owned, depot-claim-scoped and review paths. Writes to depot/train/schedule/report/decision/import-metadata require trusted role claims; UI demo role selection is not authorization. Rules were not weakened in this review. `firebase.json` defines isolated auth/firestore emulator ports. Production data and security rules were not changed.

## 5. Dataset and operational readiness

| Dataset | Evidence and format | Provenance / validation | Genuine current MMTS operations? | Application use |
| --- | --- | --- | --- | --- |
| Dataset 01 station master | `data/processed/station_master/mmts_station_master_final.csv` plus 70 route mappings | 26 station IDs and 70 mapping rows structurally validated. Names/codes are sourced from historical timetable and identity research; coordinates are secondary-source only. HTCY/HCTY variants are documented. | Historical reference only; not a current station/service assertion. | Reference for MMTS import schemas and synthetic data. |
| Dataset 02 route/sections | Route/section CSVs, 2019 source-KM support and validation reports | 4 historical sequences, 70 stop mappings and 66 consecutive pairs; all 66 pairwise distances blank/UNVERIFIED. IDs are project-assigned. | Not a complete current MMTS network. | Historical sequence reference; synthetic generator uses route order, not distance. |
| Dataset 03 passenger demand | Synthetic station, OD and section CSVs; parameters, status and validation reports | `SYNTHETIC`; 683,904 station-hour records in the 2023–2025 training dataset; separate UI summary is a seven-day/4,368-row seed-101 scenario. Training experiment uses seed 20250303. Synthetic quality policy passed; genuine-data gate remains independent. | No; generated assumptions, not observations. | UI scenario, experimental synthetic XGBoost, test fixtures. No production planner integration. |
| Dataset 04 OD | Synthetic OD rows occur within Dataset 03; source audit/schema/availability reports exist | Synthetic route-order pair generation, not observed journeys. | No genuine MMTS OD data located. | Not used as observed OD demand. |
| Dataset 05 timetable | Archived SCR historical 2021 PDF, 56 service columns and 1,014 stop-time rows | Independent PDF-table check recorded zero transcription mismatches; 45 services / 1,003 stop rows verified, 11 HCTY station references unresolved. All current validity remains unverified. | Historical only, dated 2021-10-22. | Not connected as a current operational timetable. Schedule UI can review/import other inputs under validation. |
| Dataset 06 trainsets/rakes | Source audit/schema/availability reports | No source-backed MMTS rake register, formation/capacity or availability records found. | No. | App uses synthetic 12-train demo fleet. |
| Dataset 07 depots | Source audit/schema/availability reports | No source-backed MMTS depot/stabling/physical capacity register found. | No. | One configured synthetic demo depot; physical occupancy unavailable. |
| Dataset 08 maintenance | Source audit/schema/availability reports | No source-backed MMTS inspection, maintenance or work-order history found. | No. | Synthetic maintenance flags and project mileage threshold; not railway standards. |
| Dataset 09 running operations | Source audit/schema/availability reports | No genuine MMTS actual movement, delay/cancellation or train-km records found. | No. | No actual-vs-scheduled running performance. |
| Dataset 10 load/occupancy | Source audit/schema/availability reports | No train/coach/section occupancy observations found; synthetic section loads are not observations. | No. | No verified train-load capacity or passenger occupancy integration. |
| HMRL GTFS | `data/raw/hmrl_gtfs/2026-12-01/` static GTFS files | Network/scheduled connection feed; not ridership or MMTS data. | Genuine HMRL feed scope, not MMTS. | Route Analysis network display only. |
| Historical BMRCL station-entry data | Existing Python dataset/evaluation artifacts | Imported proxy station-entry observations with 77.79% coverage and NEEDS_REVIEW quality; missing intervals and rejected/suspicious observations documented. | No; Bengaluru proxy. | Historical forecast evaluation display, not planner demand. |

No dataset establishes actual Hyderabad MMTS passenger journeys, onboard load, current train service, trainset condition, maintenance, running performance or physical depot capacity.

## 6. ML and optimization status

### XGBoost

- Shared Python feature pipeline includes local calendar hour, weekday/weekend, month, station/route series identity where supported, exact-time `lag_1`, `lag_24`, `lag_168`, and past-only rolling means of 3 and 24 hours. Chronological train/validation/test splitting is used; missing lags remain missing rather than imputed.
- Historical BMRCL station-entry artifact evaluation: MAE baseline/XGBoost 43.84/36.98; RMSE 93.17/74.02; WAPE 12.64%/10.66%; MAPE 18.53%/21.07%. XGBoost improves three metrics and is worse on MAPE. Source coverage is 77.79% and quality remains NEEDS_REVIEW; this is not MMTS or occupancy performance.
- A separate saved Dataset 03 synthetic experiment exists locally under the ignored `ml/experiments/mmts_synthetic/...` run directory. Target: `total_station_activity`, one hour ahead per station series; test 102,596 rows; baseline vs XGBoost MAE 9.578/6.295, RMSE 13.533/8.717, WAPE 13.13%/8.63%, MAPE 22.13%/16.95%; 114 zero-target rows excluded from MAPE. These are synthetic-only results.
- Hyderabad MMTS-specific model training has **not** occurred because verified Hyderabad passenger-entry observations are unavailable. The route blocks incompatible/unverified input and output is not connected to allocation.
- Saved synthetic artifact is locally present but under ignored `ml/experiments/`; it may not be in a repository snapshot or publication. No artifact completeness or cross-machine load verification is claimed here.

### Deterministic allocator

The active application planner uses `src/services/trainEligibility.ts` and `src/services/aiInductionEngine.ts`, orchestrated through shared planning summary/coordinator services. Eligibility fails closed for unavailable, maintenance, cleaning, certificate, mileage, readiness and schedule-conflict conditions. Eligible selection is deterministic, mileage-first with train-ID tie-break. It uses the separate synthetic compatible planning-demand cycle, not XGBoost station-entry predictions. It is a prototype heuristic, not MARL or railway dispatch authorization.

### OR-Tools CP-SAT

Python `ml/src/metroinduct_ml/optimization/cp_sat.py` and `/api/v1/optimization` provide an optional allocation comparison over supplied requirements/candidates. It does not replace the active deterministic planner and does not optimize a verified MMTS timetable, track blocks, headways or real route capacity. Evaluation evidence is synthetic fixture scope.

### MAPPO

Python `ml/src/metroinduct_ml/marl/` implements separate Service/Fleet actors, centralized critic, constrained sequential fleet actions, PPO/GAE training, checkpoints and evaluation via a TypeScript simulator bridge. Three policy seeds were trained for 12 episodes each. The documented held-out high-maintenance synthetic paired cases show MAPPO mean demand coverage 43.52% vs 53.87% for deterministic methods and mean shared reward 0.5302 vs 0.5823; all have zero eligibility violations. MAPPO remains experimental/offline and did not outperform the deterministic approaches. No live integration is present.

## 7. Known defects, skips and outstanding dependencies

- No unresolved reproducible frontend defect was identified in the Task 17 browser pass. Task 17 fixed a synthetic training-data scope disclosure issue.
- The final E2E report calls out a Recharts initial zero-size warning during transitions; charts subsequently rendered with positive dimensions. Vite also reports large-chunk, config-loader and ineffective dynamic-import warnings.
- Twenty-two frontend tests are skipped by test guards/options. Firestore rules tests need emulator invocation; an opt-in performance test is skipped by default.
- Python suite cannot run until the project’s optional `dev` dependencies (including pytest) are installed in an appropriate supported Python environment. No dependency installation was performed in this audit.
- Authenticated Firebase test users with legitimately provisioned trusted custom claims and emulator/authorized project access are needed to verify persistence and rule enforcement end-to-end.
- Current authoritative MMTS timetable/service master, official code crosswalk, passenger OD/load observations, trainset/rake/capacity data, depot/stabling, maintenance, actual operations and re-use rights remain external data dependencies.
- Git tree is not clean: there are pre-existing modified and untracked files. Existing `origin` points to `Praharshitha-01/AI-driven-train-induction-and-scheduling-system`; a separate `metroinductai` remote points at the private RailSync repository. Remote configuration does not prove the current working tree has been published. No files were staged, committed or pushed in this review.
- The isolated emulator test emitted the ignored `firestore-debug.log` runtime log; it remains ignored by the root `.gitignore` and was not staged or included in this documentation set.

## 8. Overall readiness assessment

| Dimension | Classification | Basis |
| --- | --- | --- |
| Software implementation | READY WITH LIMITATIONS | Major demo modules and offline foundations exist; several live persistence/management workflows are incomplete. |
| Local academic demonstration | READY WITH LIMITATIONS | Demo UI and simulated planning can be shown with synthetic/unverified labels and non-operational caveat. |
| Frontend verification | READY WITH LIMITATIONS | 451 pass / 0 fail / 22 skip, lint/build pass, 8 module browser pass; browser artifact/service gaps remain. |
| Backend verification | BLOCKED | Python pytest absent; live API/Gemini/Firebase not verified. |
| Data readiness | PARTIALLY READY | Historical structural references and synthetic test datasets exist; verified current MMTS operating/demand data does not. |
| ML validation | PARTIALLY READY | Historical BMRCL proxy and synthetic experiment are evaluated within scope; no genuine Hyderabad model validation. |
| Railway operational readiness | NOT READY | No verified end-to-end demand-to-train operational data or authorized operational validation. |
| Production readiness | NOT READY | Live backend, account provisioning, observability, security review and operational validation are not established. |
| Academic submission readiness | READY WITH LIMITATIONS | Evidence and caveats are documented; submission package, final institutional requirements and data citations must still be completed/reviewed by the project team. |

**Safe claim:** RailSync is a locally demonstrable academic prototype with deterministic simulated planning and offline research components. It is not an operational railway planning or dispatch system.
