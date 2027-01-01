# RailSync Model Evaluation Verification

## Scope and method

Verified the current Model Evaluation implementation, the versioned experiment artifacts exposed by its APIs, the offline planning evaluation source, the CP-SAT request path, focused frontend and Python tests, lint, production build, Python compilation, and the running application at `http://localhost:3000`. No models were retrained and no historical model/evaluation artifacts were overwritten.

## Evaluation architecture

`src/components/ScientificBenchmarks.tsx` renders two distinct evaluation areas: demand forecasting/artifact status and offline planning-policy comparisons. `src/services/ablationBenchmarkApi.ts` retrieves the current backend benchmark response. `src/services/offlinePlanningEvaluation.ts` supplies the checked-in latest planning summary. Backend benchmark/evaluation artifact loading and metric-label correction are exercised by the Python benchmark and artifact tests. The page has a **Refresh artifacts** control, but no user-selectable experiment picker. It renders the latest available forecast report and ablation study, and a separate preserved earlier planning comparison.

The page is a research/evaluation view. Results do not establish operational readiness.

## Forecast experiment inventory and metric provenance

### Historical BMRCL station-entry proxy

The currently displayed saved run is `run_20261128T124857Z_e393a3ec`, created `2026-11-28T12:48:57+00:00`, using `station-hourly.csv` (SHA-256 `d896abde8461752a9f674c045ea3fcbf0ff7c4964e35c7dd3203501c082d584d`). It is a Bengaluru BMRCL station-level ridership proxy, not Hyderabad MMTS and not onboard train load.

- Target: `passenger_count`; rolling one-hour-ahead prediction. It is not a recursive 24-hour forecast.
- Data validation: 92,280 rows read; 87,672 accepted; 4,608 rejected; 79 station series; no route IDs; 77.79% coverage; 25,032 missing intervals; quality `NEEDS_REVIEW`.
- Chronological split: 70/15/15 by unique timestamps. Test: 13,667 rows from `2025-09-23T13:30:00Z` through `2025-09-30T17:30:00Z`. Both models scored on the same test rows.
- MAPE excludes 2,586 zero-target rows for both models, leaving 11,081 rows. Other listed metrics use the 13,667 test rows.

| Metric | Baseline | XGBoost | Interpretation |
| --- | ---: | ---: | --- |
| MAE | 43.84 | 36.98 | XGBoost lower |
| RMSE | 93.17 | 74.02 | XGBoost lower |
| WAPE | 12.64% | 10.66% | XGBoost lower |
| MAPE | 18.53% | 21.07% | XGBoost higher |

The artifact supports the reported metric differences, not a specific explanation for the higher MAPE. The source data is not available in the repository for new row-level error analysis. The UI explicitly shows the test count, MAPE denominator, zero-target exclusions, coverage, quality status, run identity, model version and dataset hash.

A `report_correction.json` is used as a separately recorded, hash-bound correction for the shared-subset metric-label issue. The backend applies it only when the stored report/model hash and row evidence validate; the original report and model remain unchanged. The API and UI show that a correction was applied. Both models had predictions on the same evaluated rows, so the displayed values agree with the available-row/shared-subset evidence. Regression tests cover artifact correction and response presentation.

### Synthetic Hyderabad MMTS station-activity experiment

A separate saved experiment exists at `ml/experiments/mmts_synthetic/mmts_synth_run_20261230T170546Z_9edbf1f1/`. Its artifacts and status JSON label it `SYNTHETIC`, use policy `SYNTHETIC_PIPELINE_DEVELOPMENT`, and set `prototype_training_eligible=false`. Its target is generated `total_station_activity` mapped to `passenger_count`, representing simulated station activity per station-hour, not observed MMTS journeys or train occupancy.

- Dataset: 683,904 simulated station-hour rows over 26 stations, 100% generated temporal coverage, zero rejected rows/duplicates. Source hash `eb649a3d07d019e5ed82f50c641642ae47274aa57088924ad9cadc922da0fbff` (with additional hashes recorded for the synthetic station, OD and section-load inputs).
- Chronological 70/15/15 split; test has 102,596 rows over `2025-07-20T08:30:00Z`–`2025-12-31T17:30:00Z`. Seed 20250303; XGBoost 3.4.1; one-hour-ahead rolling evaluation.
- MAPE excludes 114 zero actual targets.

| Metric | Synthetic baseline | Synthetic XGBoost |
| --- | ---: | ---: |
| MAE | 9.58 | 6.29 |
| RMSE | 13.53 | 8.72 |
| WAPE | 13.13% | 8.63% |
| MAPE | 22.13% | 16.95% |

These are results of a synthetic pipeline experiment only. They are not genuine Hyderabad MMTS forecasting results. The present Model Evaluation page does not surface this synthetic MMTS artifact; its forecast panel currently shows the saved BMRCL historical run plus available ablation status. That is a visibility limitation, not evidence that the synthetic experiment is absent.

### Genuine Hyderabad MMTS demand

No evaluation using genuine Hyderabad MMTS passenger observations was found in the inspected artifacts. The station-level synthetic and BMRCL results cannot establish train-load-window demand or operational forecast accuracy.

## Train-induction evaluation

The latest checked-in planning source was stale: it referred to an earlier single-seed MAPPO report. It now points to `ml/experiments/marl_task17_eval/evaluation_task4b_v2/report.md`, which reports three MAPPO policy seeds (10001, 20001, 30001), paired against deterministic approaches on two synthetic demand scenarios × three simulator seed IDs × 24 periods. The simulator uses no random draws; its simulator seed IDs are repeatability cases, not independent stochastic scenarios. The report keeps policy-seed and paired-case evidence, and the frontend labels the data synthetic and offline.

| Measure | Rule-based | Deterministic agents | Trained MAPPO |
| --- | ---: | ---: | ---: |
| Demand coverage, compatible periods | 79.63% | 79.63% | 52.39% |
| Mean demand shortfall, passengers / compatible train-load window | 2,638.83 | 2,638.83 | 3,722.98 |
| Deployment shortage, train-periods | 78 | 78 | 104.67 |
| Standby shortage, train-periods | 24.5 | 24.5 | 28.33 |
| Deployment utilization, eligible deployment fleet | 67.01% | 67.01% | 44.56% |
| Standby utilization, eligible standby fleet | 16.32% | 16.32% | 13.66% |
| Total selected utilization, eligible fleet union | 83.33% | 83.33% | 58.22% |
| Feasible period rate | 43.75% | 43.75% | 29.17% |
| Eligibility violations | 0 | 0 | 0 |
| Mean shared reward | 0.7685 | 0.7685 | 0.6171 |

The displayed results show MAPPO underperforming the deterministic approaches on the reported aggregate coverage, shortages, utilization, feasibility and reward measures. The report has policy-seed variation; this summary does not imply every individual seed underperformed on every measure. All of these are synthetic simulator results, not railway performance. The current frontend presents aggregate means and the report source; per-seed and paired-case tables remain in the report rather than the UI.

A prior CP-SAT comparison is preserved separately from `ml/experiments/marl_task5_v1/evaluation_v2/report.md`. It uses a different historical case set and is explicitly labeled as an earlier report; its values are not combined with the latest evaluation. CP-SAT's policy reward is `n/a` because it is an optimizer, not a reward-trained policy. CP-SAT is an optional allocation comparison, not a timetable optimizer. The deterministic rule-based allocator remains the live planning method; MAPPO remains offline and experimental.

## CP-SAT live integration investigation and correction

The previously reported generic browser error was reproducible. The browser initially showed `CP-SAT optimization request failed.` After the API adapter was updated to retain structured FastAPI validation details, the exact backend cause was visible: `body.fleet_snapshot_reference: String should have at most 300 characters`.

The coordinator's snapshot reference is a canonical fleet-content token and can exceed 300 characters. The endpoint rejected the valid reference before solver execution. The API schema limit in `ml/src/metroinduct_ml/api/routes/optimization.py` was raised to 100,000 characters; the adapter still submits the same token, with no lossy truncation and no optimization-objective or solver change. A backend API regression test round-trips a 500-character reference, and a frontend adapter test confirms structured validation errors are surfaced.

After the change, browser interaction completed with solver status `OPTIMAL` (reported solve time 0.164 s, rank objective 23, seed 42, one worker). It returned five deployment assignments and zero standby assignments, while reporting deployment shortage 9 and standby shortage 2; demand covered was 4,250 with 7,410 unmet. The deployment train IDs matched the displayed deterministic assignments (T-101, T-103, T-105, T-106, T-107). This was an optional, non-persisted comparison, not an operational dispatch or proof that CP-SAT is superior.

## Browser verification

At `http://localhost:3000`, the Dashboard and Model Evaluation module rendered. The Model Evaluation page visibly showed:

- Saved historical BMRCL run identity, 77.79% coverage, `NEEDS_REVIEW`, metric-correction badge, metric table, comparison summaries, chart legends/axes and the station-entry proxy caveat.
- A provenance disclosure with the run timestamp, XGBoost version 3.4.1, test count/period, data hash and MAPE caveat.
- Blocked ablation rows with no fabricated metrics and a saved historical Full XGBoost row.
- The latest synthetic planning comparison and its seed/scenario methodology note.
- The earlier CP-SAT comparison clearly separated as a different evaluation case set.
- The Refresh artifacts control was activated; no accessibility-tree content changed after refresh.

Browser DOM/accessibility verification confirmed the rendered content. Browser console inspection was not available in this pass, so no claim is made that the console was clear. No screenshot artifact was saved. The module does not provide a user-facing experiment selector, and an unavailable-backend state was covered by adapter tests rather than simulated against the live page.

## Defects and corrections

1. **Confirmed stale planning evaluation source/metrics:** `offlinePlanningEvaluation.ts` pointed to an older report despite the versioned Task 4B v2 report existing. Updated the source and summary values; test assertions now lock the version, three policy seeds, corrected separate utilization measures and zero eligibility violations.
2. **Confirmed CP-SAT request-reference validation limit:** retained the exact long fleet snapshot token by increasing the request field bound, and added a regression test. The frontend now surfaces structured validation details instead of reducing them to a generic failure.
3. No forecasting model, training algorithm, deterministic allocation logic, MAPPO objective, or CP-SAT objective was changed. Historical artifacts were not modified.

## Automated verification

- Frontend focused tests: `npx tsx --test src/services/offlinePlanningEvaluation.test.ts src/services/ablationBenchmarkApi.test.ts src/services/cpSatOptimizationApi.test.ts src/services/planningSummary.test.ts src/services/trainEligibility.test.ts` — **37 passed, 0 failed**.
- Python focused tests from `ml/`: `.venv\Scripts\python.exe -m pytest tests/test_evaluation_artifacts.py tests/test_benchmarks_api.py tests/test_cp_sat_optimization.py tests/test_optimization_api.py tests/test_hyderabad_evaluation.py tests/test_forecast_api.py tests/test_hyderabad_forecasting.py -q` — **44 passed**. One Starlette/httpx TestClient deprecation warning.
- `npm run lint` — passed (`tsc --noEmit`).
- `npm run build` — passed. Existing warnings: Vite `__dirname` compatibility warning, large minified chunk, and ineffective Firebase/firestore dynamic imports.
- `.venv\Scripts\python.exe -m compileall -q src tests` from `ml/` — passed.
- `git diff --check` — passed; Git printed existing LF-to-CRLF advisories only.

## Remaining limitations

- BMRCL proxy dataset has missing intervals and a `NEEDS_REVIEW` quality gate; its metrics are not Hyderabad MMTS results.
- Synthetic MMTS experiment metrics are not genuine passenger evidence and are not currently surfaced on this page.
- No genuine Hyderabad MMTS passenger-demand or onboard-load evaluation exists in the inspected artifacts.
- Higher BMRCL MAPE is confirmed, but its cause is not established by available row-level evidence.
- Frontend does not expose experiment selection or per-seed/per-case planning tables; the report artifacts contain those details.
- Browser console inspection was not available; live verification covers visible page and CP-SAT behavior, while unavailable-service behavior is covered by automated adapter tests.
- All planning and CP-SAT outcomes are simulated/comparison results. They do not authorize railway operation or dispatch.
