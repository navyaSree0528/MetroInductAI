# RailSync Final End-to-End Verification

**Verification date:** 2026-12-31  
**Application:** `http://localhost:3000`  
**Result:** **PASS WITH ISSUES** for local demo workflows; Firebase and operational integrations remain unverified.

## Environment and method

- Windows local development environment; application opened in the ChatGPT in-app Chromium browser.
- Browser viewport used for layout checks was approximately 774 × 632 CSS pixels.
- The application was in signed-out local demo mode (`LOCAL DEMO · NOT SIGNED IN`). This verifies the demo UI and local session behavior only.
- Browser checks covered navigation and visible page state, safe synthetic demand CSV uploads, report category selection, CSV/PDF download triggers, and refresh. No real operational information was submitted.
- Downloaded CSV and PDF files were not opened: the browser tool rejected local-file navigation. Their contents are therefore **NOT VERIFIED**.

## Browser result counts

All **8 of 8 primary module page checks passed**. Separately, **6 focused UI interactions passed** (navigation, refresh, layout, both safe CSV cases and report download initiation); **0 browser failures** were reproduced. Print output and downloaded-file contents were not inspected. Firebase/emulator/live-service checks were blocked as detailed below. These are counts of the named cases in this report, not every possible user action.

## Eight-module verification

| Module | Result | Browser evidence and limitations |
| --- | --- | --- |
| Dashboard | PASS | Rendered without a blank page. KPI values and demand chart appeared. Displayed planning snapshot: 12 fleet records, 5 eligible, 5 deployed, 0 standby, 3 in maintenance holding; shortages were shown separately as 9 deployment and 2 standby. Demand was labelled synthetic. |
| Demand Forecast | PASS | Synthetic 24-hour scenario chart rendered. Synthetic XGBoost next-hour experiment remained separate from the synthetic scenario and historical BMRCL station-entry evaluation. No comparable actual-vs-predicted observation series was presented. The page identified station entries as distinct from onboard train occupancy and showed validation limits. |
| Route Analysis | PASS | HMRL GTFS network loaded and showed 3 corridors, 57 parent stations, 117 platform stops, 6 directions, 37 patterns and 112 directed connections. The page identified GTFS as scheduled network data, not passenger-flow observations, and indicated that verified MMTS data was not loaded. |
| Fleet & Allocation | PASS | Fleet register and allocation summary rendered. Eligibility reasons and maintenance/availability distinctions were visible. The active result was simulated, deterministic and not a dispatch. The displayed snapshot agreed with Dashboard and Schedule Planning. |
| Schedule Planning | PASS | Planning view and simulated assignment information rendered. Requested counts, assignments and shortages remained distinguishable; the UI did not describe a simulated plan as dispatch authority. Authenticated persistence was not exercised. |
| Model Evaluation | PASS | Historical BMRCL station-entry evaluation and synthetic offline results appeared as separate evidence. BMRCL evaluation showed 13,667 test rows and excluded 2,586 zero-target rows from MAPE. Synthetic MAPPO was labelled offline and showed lower coverage/reward than its deterministic baseline in the displayed held-out report. CP-SAT results were kept separate. |
| Reports | PASS | Five generated categories were selectable: Fleet, Depot, Demand, Allocation and Schedule. Metadata displayed simulated status, depot and operating period. CSV and simulated-PDF download events fired with meaningful filenames. The CSV/PDF file contents and Print Document behavior were not verified. Route Analysis and Model Evaluation are separate workspaces/links, not generated report categories in the inspected page. |
| Depot Management | PASS | The single demo depot `DEP-C01` rendered with synthetic/configured context. Configured capacity 24 was distinct from unavailable physical occupancy; the UI did not infer physical available capacity. Fleet/planning figures agreed with the shared snapshot. Editing, inspections and work orders are not implemented. |

## Focused browser interactions

| Case | Result | Evidence |
| --- | --- | --- |
| Primary navigation and active state | PASS | All eight module entries were opened; active module state followed the selected page. |
| Refresh | PASS | Reload returned to Dashboard in signed-out demo mode. A temporary in-browser CSV preview did not survive refresh, consistent with its session-only labeling. |
| Layout | PASS | At the checked 774-pixel viewport, document width was 764 pixels; no horizontal overflow was observed. Chart containers measured positive dimensions after rendering. |
| Invalid demand CSV | PASS | A one-row file with an unknown station was rejected: 1 read, 0 accepted, 1 rejected, 1 unknown station; quality INVALID. The page did not start training or create a forecast fallback. |
| Structurally accepted demand CSV | PASS | A one-row synthetic file using station ID `MYP` was accepted for review: 1 read, 1 accepted, 0 rejected, 0 unknown station; quality NEEDS REVIEW. It remained unverified and browser-session-only and did not affect allocation. This does not verify that `MYP` is an MMTS station. |
| Report exports | PASS / NOT VERIFIED | CSV and PDF downloads were initiated and filenames observed. File contents could not be opened through the browser tool, so export payload correctness is NOT VERIFIED. |
| Print Document | NOT VERIFIED | Not exercised. |

## Cross-module consistency and provenance

- The shared synthetic planning snapshot matched across Dashboard, Fleet & Allocation, Schedule Planning, Reports and Depot Management: 12 trains, 5 eligible, 5 assigned/deployed, 0 standby, 3 holding; deployment shortage 9 and standby shortage 2. These are demo planning values, not real MMTS operations.
- Historical BMRCL station-entry data, HMRL GTFS scheduled-network data, synthetic MMTS demand, synthetic fleet, imported session-only rows and offline MAPPO results remained distinguishable in the inspected UI.
- XGBoost station/route-series passenger entries were not represented as train occupancy or connected to the allocator. The planner continued to use its separate synthetic planning scenario.
- The deterministic allocator remained the active planning mechanism. MAPPO remained offline/experimental; its displayed evaluation did not claim superiority. CP-SAT remained a separate optional comparison.
- No current verified MMTS timetable, train-load observations, passenger OD data, source-backed MMTS fleet or physical depot capacity was established by this browser pass.

### Defect corrected

The Demand Forecast page displayed a 7-day synthetic scenario summary (4,368 station-hour rows, seed 101) beside metrics from a separate saved synthetic XGBoost experiment (683,904 rows, seed 20250303) without clearly distinguishing the experiment data scope. The page now labels the training metrics as belonging to a separate saved experiment dataset and gives a safe unavailable-count message when the count is missing or invalid. A focused test covers both cases. The scenario generator, model, saved metrics and forecast calculations were not changed.

## Firebase, backend and external service status

| Check | Result | Details |
| --- | --- | --- |
| Firebase initialization in this browser session | BLOCKED | Browser was signed out and in local demo mode. No live Firebase authentication or authorized account was used. |
| Firestore reads/writes, trusted claims, cross-depot isolation, rule rejection and persistence | BLOCKED | These checks require authorized emulator/test-user provisioning. No production Firebase access or rule changes were attempted. |
| Firebase Emulator | BLOCKED | Emulator-backed browser/rules workflow was not started in this pass. |
| Live Gemini response | BLOCKED | No configured live API-key-backed session was verified. No response was fabricated. |
| Frontend/backend health, timeout and failure behavior | NOT VERIFIED | This browser pass did not establish an authenticated/credentialed live backend connection; local static datasets and demo state are not proof of backend health. |

## Console, errors and edge cases

- No browser console errors were observed in the collected console logs.
- Recharts emitted warnings about a chart initially measuring width/height zero during mount/page transitions. The inspected charts subsequently had positive dimensions and rendered. This remains a low-priority runtime warning, not an observed broken chart.
- Unknown-station CSV rejection and a review-only accepted row were tested. Duplicate rows, invalid dates, missing required fields beyond the unknown-station case, Firebase connection failure, unauthorized writes, failed exports and live API timeout behavior were **NOT VERIFIED** in this browser pass.
- The reports page’s five generated report categories were verified. The separate Route Analysis and Model Evaluation modules remained accessible through navigation; they are not categories in the report selector.

## Automated verification

| Command/check | Result |
| --- | --- |
| Frontend test suite (`npx tsx --test` over discovered `src/**/*.test.ts[x]`) | **473 tests; 451 passed, 0 failed, 22 skipped.** Skips include Firestore-rules cases requiring the emulator and one opt-in performance case. |
| `npm run lint` | **PASS** (`tsc --noEmit`, exit 0) |
| `npm run build` | **PASS** (Vite production build, exit 0) |
| `git diff --check` | **PASS** (exit 0; Git emitted line-ending normalization warnings for existing working-tree files) |
| `python -m pytest ml/tests -q` | **BLOCKED**: the available Python 3.14 interpreter reports `No module named pytest`. No backend test result is claimed. |
| Python compilation | **NOT RUN**: no backend source was changed for this task, and the test environment lacks pytest. |

The production build emitted existing/configuration warnings: Vite’s native config loader warning for `__dirname`, a large minified chunk, and ineffective dynamic imports for Firebase modules. They did not fail the build and were not changed as part of this verification.

## Changes made

- Modified `src/components/SyntheticMmtsDemandOverview.tsx` to disclose that saved training metrics use a separate synthetic experiment dataset rather than the adjacent 7-day scenario summary.
- Added `src/components/SyntheticMmtsDemandOverview.test.ts` with focused scope-message tests.
- Added this report.
- Temporary demand CSV fixtures used for browser checks were removed. No Firebase records, datasets, model artifacts, allocation rules or security rules were changed by this task.

## Remaining limitations and conclusion

The application is suitable for a **local academic demonstration with explicit simulation labels**. This verification does not establish operational readiness or production readiness. Firebase authorization/persistence, emulator behavior, live Gemini, live backend health, downloaded export contents, print output, and several CSV error cases remain blocked or unverified. Depot editing/work orders/inspections remain unimplemented. Historical and synthetic datasets retain their documented provenance and quality limitations.

**Overall end-to-end result: PASS WITH ISSUES.** The eight local UI modules rendered and their reviewed demo/planning information was internally consistent. No browser failure was reproduced. The unavailable authenticated/live-service checks and uninspected export artifacts are explicitly not claimed as passed.
