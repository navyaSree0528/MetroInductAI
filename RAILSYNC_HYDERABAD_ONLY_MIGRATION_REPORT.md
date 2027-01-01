# RailSync Hyderabad MMTS Geographic Isolation Report

## Result

RailSync now enforces a Hyderabad MMTS boundary at the MMTS CSV review and dedicated forecast boundaries, separates the HMRL network-reference workflow, and labels synthetic and report outputs. This is a **research-scope isolation**, not proof that genuine MMTS data exists or that the application's operational behavior has been validated. No model was trained and no dataset or historical model artifact was deleted or rewritten.

## Isolation architecture

- Added a shared provenance contract with geography, transport system, origin, verification, use scope, source reference, and optional SHA-256. MMTS research checks require `HYDERABAD` + `HYDERABAD_MMTS`; operational checks additionally require independently verified observed data. Synthetic provenance is limited to demonstration/test use.
- The MMTS CSV preview validates source identity and rejects BMRCL, MTA NYC, HMRL, synthetic, unknown, and mismatched geography declarations. It remains a review-only importer and does not persist data or elevate user-declared verification.
- The separate HMRL-bound demand import records HMRL as its **network registry**, not automatically as the origin of uploaded passenger counts. External proxy and unknown inputs retain `UNKNOWN` source-system identity; synthetic input is marked synthetic. The HMRL registry cannot prepare an MMTS XGBoost input.
- The dedicated MMTS forecast status and report reader require Hyderabad MMTS domain and network-snapshot identity. `HistoricalDemandDataPage` no longer calls the generic forecast endpoint. It displays MMTS XGBoost as unavailable until there is a validated MMTS dataset and an artifact trained from it.
- The dedicated model report reader also requires independently verified source provenance for MMTS research and verifies that the artifact's source hash matches its dataset hash before accepting a model report.
- New generic experiment reports carry a geographic provenance object and source hash. Inputs whose identity was not supplied remain `UNKNOWN`; they are not promoted to MMTS. Dataset 03 experiment reports identify their synthetic origin and demonstration-only scope.
- Narrowed `ml/.gitignore`'s `experiments/` rule to `/experiments/`. The former unanchored rule also hid the Python `src/metroinduct_ml/experiments` source package, including the runner updated here. Run artifacts remain ignored while the source package is visible to Git.
- Report CSV/PDF metadata identifies the report as Hyderabad MMTS scope with synthetic demonstration provenance. Route Analysis and HMRL reference ingestion identify the HMRL network as separate from MMTS.

## Eight application modules

| Module | Current boundary after this change |
| --- | --- |
| Dashboard | Uses the existing synthetic planning snapshot; MMTS passenger observations are explicitly shown as not loaded. |
| Demand Forecast | Keeps its synthetic scenario separate; generic local CSV review is unclassified and not MMTS model input; no BMRCL or synthetic model is used for MMTS inference. |
| Route Analysis | HMRL GTFS and HMRL-indexed local analyses are labelled as a separate Hyderabad Metro Rail network, not MMTS routes or observed passenger flows. |
| Fleet & Allocation | Continues to use the existing illustrative fleet and deterministic allocation; values are not represented as verified MMTS fleet data. |
| Schedule Planning | Continues to show simulated plans, not current MMTS schedules or dispatch-authorized operations. |
| Model Evaluation | Existing BMRCL proxy and synthetic/offline results remain historical or experimental and are visibly distinct from genuine MMTS evidence. |
| Reports | Exports declare synthetic demonstration provenance and retain the not-operational-record warnings. |
| Depot Management | Existing local/demo depot configuration remains illustrative; no genuine MMTS depot source was introduced. |

No planning algorithm, Firebase collection/security rule, live allocation input, or MARL policy was changed. The deterministic allocator remains active; CP-SAT remains a comparison path and MAPPO remains offline/experimental.

## Datasets and artifacts retained / isolated

- Dataset 01 and Dataset 02 MMTS station and historical route/section materials were not modified.
- Dataset 03 synthetic records and synthetic model history remain preserved and labelled synthetic. They are not genuine passenger observations or MMTS operational evidence.
- The HMRL GTFS snapshot remains in its original location and is used only by HMRL-labelled network/reference features. It is not an MMTS route, timetable, or passenger dataset.
- The historical BMRCL-trained experiment under `ml/experiments/run_20261128T124857Z_e393a3ec` and its evaluation history were preserved. It is not selected by the dedicated MMTS model registry and is not used by the Demand Forecast page for MMTS inference.
- Existing MTA/New York baseline research files, where present, were not modified and are excluded by MMTS provenance validation.
- Historical artifacts that predate the new provenance fields were not rewritten. They remain historical/unscoped and must not be treated as verified Hyderabad MMTS artifacts.

Isolation here is enforced through source validation, distinct registry/model paths, explicit unavailable states, and page/report labelling. It does not physically relocate or delete historical files.

## Genuine data and model status

- No verified genuine Hyderabad MMTS passenger-observation dataset is available in the current project. The historical 2021 MMTS timetable is not passenger demand data and is not current operations evidence.
- No genuine Hyderabad MMTS XGBoost model has been trained. Existing BMRCL and synthetic XGBoost artifacts remain separate. The dedicated MMTS endpoint reports no model until a validated source and compatible MMTS registry are provided.
- Existing fleet, depot, demand, allocation, and schedule demonstrations remain synthetic or unverified. No operational MMTS validation is claimed.
- HMRL route/timetable data is a separate transport system. There is no validated HMRL-to-MMTS station crosswalk, so no automatic conversion is performed.
- The generic forecasting API remains a general research endpoint; it is no longer called from the MMTS Demand Forecast page and its outputs are not promoted into MMTS planning.

## Files created or modified for this task

- `src/types/geographicProvenance.ts`
- `src/types/hyderabadDemand.ts`
- `src/services/geographicProvenance.test.ts`
- `src/services/mmtsRailwayDataImport.ts`
- `src/services/mmtsRailwayDataImport.test.ts`
- `src/services/hyderabadDemandIngestion.ts`
- `src/services/hyderabadDemandIngestion.test.ts`
- `src/services/hyderabadForecastApi.ts`
- `src/services/hyderabadForecastApi.test.ts`
- `src/services/hyderabadDemandPlanningIntegration.test.ts`
- `src/services/reportCsv.ts`
- `src/services/reportCsv.test.ts`
- `src/components/HistoricalDemandDataPage.tsx`
- `src/components/HyderabadDemandIngestionWorkspace.tsx`
- `src/components/RouteAnalysisPage.tsx`
- `src/components/ReportsView.tsx`
- `ml/src/metroinduct_ml/provenance.py`
- `ml/src/metroinduct_ml/experiments/runner.py`
- `ml/src/metroinduct_ml/hyderabad/forecasting.py`
- `ml/src/metroinduct_ml/api/routes/hyderabad_forecasts.py`
- `ml/src/metroinduct_ml/mmts_synthetic/forecasting.py`
- `ml/tests/test_provenance.py`
- `ml/tests/test_hyderabad_forecasting.py`
- `ml/tests/test_hyderabad_evaluation.py`
- `ml/tests/test_xgboost_experiment.py`
- `ml/.gitignore`
- `RAILSYNC_HYDERABAD_ONLY_MIGRATION_REPORT.md`

The ignore-rule correction also makes these previously hidden, pre-existing Python source files visible to Git; they were not edited: `ml/src/metroinduct_ml/experiments/__init__.py`, `ablation.py`, `config.py`, and `encoding.py`. The updated `runner.py` was also previously hidden by that rule.

## Verification

- Focused frontend provenance/import/forecast/report tests: **33 passed, 0 failed** (`npx tsx --test` over the six listed focused suites).
- Focused Python provenance, Hyderabad forecast/evaluation, and experiment tests: **36 passed** using `ml/.venv/Scripts/python.exe -m pytest`.
- Python compilation: passed (`python -m compileall -q src tests` in `ml`).
- TypeScript lint: passed (`npm run lint`).
- Production build: passed (`npm run build`). Vite reported existing configuration/chunk-size and ineffective dynamic-import warnings; the build completed.
- `git diff --check`: passed. Git emitted line-ending normalization warnings for other already-modified files; no whitespace errors were reported.
- Browser verification was not performed in this task.

## Remaining dependencies and limitations

1. Obtain licensed, source-backed Hyderabad MMTS passenger observations with measurement definitions, station/service identity, dates, interval semantics, and an approved station crosswalk. Station entries alone must not be treated as onboard load.
2. Obtain current MMTS route/service, fleet, depot, maintenance, and operations records before claiming genuine operating data or activating operational workflows.
3. Build an MMTS network registry from validated MMTS records. HMRL GTFS cannot fill that role.
4. Run and evaluate a genuine MMTS model only after the unchanged genuine-data quality policy, provenance, licensing, and chronological evaluation checks pass.
5. A few legacy historical artifacts do not carry the new provenance contract; they were preserved and are not safe inputs for MMTS claims. New runs record provenance, while old metadata needs separate, evidence-backed archival annotation if desired.

No synthetic or proxy metrics are presented as real MMTS performance, and no geographic isolation result should be interpreted as operational validation.
