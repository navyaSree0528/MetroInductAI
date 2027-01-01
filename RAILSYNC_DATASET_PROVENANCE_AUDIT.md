# RailSync Dataset Origin, Geographic Scope and Usage Audit

**Audit scope:** repository-resident data, metadata, generators, model/evaluation artifacts, and source references used by the application and offline experiments. This is a provenance audit, not a claim that the inspected repository contains every dataset that may exist outside it.

## 1. Executive summary

**Direct answer: RailSync combines Hyderabad, Bengaluru, New York and synthetic material, but in separate components.** The project is framed around Hyderabad MMTS. It contains historical MMTS station/route/timetable references and synthetic MMTS demonstration data. A separate HMRL GTFS feed describes Hyderabad Metro Rail, not MMTS. The earlier saved general XGBoost model was actually fitted on a historical station-hourly dataset identified in project records as Bengaluru BMRCL proxy data. A later, separate XGBoost experiment was trained on synthetic Dataset 03 MMTS station activity. The project also contains a New York MTA ridership dataset used for an offline baseline/missing-interval diagnostic, not for XGBoost training or live application planning.

There is **no genuine Hyderabad MMTS passenger-demand dataset or model trained on genuine Hyderabad MMTS passenger observations in the inspected repository**. The XGBoost outputs are station/route-series station-entry/activity values, not passenger load per train, onboard occupancy, or direct train requirements. The active application planner uses a deterministic rule-based allocator with synthetic demonstration demand/fleet state; XGBoost station entries are kept out of that allocation path.

The word “dataset” can count either source releases, derived data packages, or files. To avoid a misleading single number, counts below are explicitly defined:

| Requested count | Audit result under a stated counting rule |
|---|---|
| Genuine Hyderabad MMTS datasets | **0 genuine passenger-demand/OD/train-load datasets.** There are **2 historical MMTS source-document families** represented (2019 timetable/KM source and 2021 timetable) and **3 derived historical reference packages** (Datasets 01, 02 and 05). They establish historical identifiers/sequences/timetable transcription, not current operations or passenger observations. |
| Hyderabad Metro datasets | **1 HMRL GTFS feed snapshot**, in `data/raw/hmrl_gtfs/2026-12-01/`. |
| Bengaluru datasets | **1 historical BMRCL-proxy experiment input identity** recorded in model metadata; its source CSV is not present, so there are **0 retained original BMRCL source CSV files** in the inspected repository. |
| Other real-world datasets | **1 New York MTA hourly station-complex ridership archive/diagnostic family** under `ml/data/`. |
| Synthetic datasets | **1 formal Dataset 03 family** with three generated tables (station activity, OD pairs, and section loads), plus separate synthetic app fleet/depot/planning and MAPPO fixtures. Those application/agent fixtures are not a single canonical CSV dataset and are counted separately from Dataset 03. |

## 2. Scope and method

Repository discovery included a recursive file listing (`rg --files -uu`) and targeted searches across `data/`, `public/`, `src/`, `ml/`, and project-root documentation for CSV/JSON/GTFS/timetable/model source references. The audit inspected dataset validation reports and metadata, relevant generator/training/inference code, module imports, and usage references. Raw credentials/configuration values were not inspected or reproduced. No source, dataset, model, or application file was changed; this report is the only intended addition.

`dist/` entries and Vite-emitted GTFS assets are build copies of the checked-in feed, not independent sources. Test fixtures and examples are identified as tests/examples rather than operational datasets. A source file being present does not by itself mean it was used for training.

## 3. Provenance matrix

| Dataset / repository location | Geographic origin | Organization | Data type | Genuine / synthetic | Actual usage | Model training usage | Verification status |
|---|---|---|---|---|---|---|---|
| Dataset 01: `data/processed/station_master/mmts_station_master_final.csv`, `mmts_station_route_mapping_final.csv` | Hyderabad MMTS historical reference | SCR 2021 timetable for historical names/sequences; Indian Railways station directory for standardized identities; coordinates are secondary-source only | 26 station identities and 70 route-stop mappings | Source-derived historical reference, not passenger observations | Identifier and historical sequence reference; supports Dataset 02 and synthetic Dataset 03 generation. Not evidence of current service | None | `final_station_master_validation_report.md`: 26 unique stations, 70 mappings; no official coordinate verification; HTCY standard with HCTY source variation documented |
| Dataset 02: `data/processed/route_sections/mmts_routes_final.csv`, `mmts_route_sections_final.csv`, `mmts_2019_source_km_values.csv` | Hyderabad MMTS historical reference | SCR timetable source material dated 2019/2021 | Four project-assigned route sequences, 66 consecutive section pairs, source KM transcription | Historical source-derived; section distances are not verified | Network/reference and synthetic scenario identifiers; not current route-operation proof | None | `final_dataset_02_validation_report.md`: 70 mappings preserved, 66 sections, all 66 distances blank and `UNVERIFIED`; 2019 KMs not converted to pair distances |
| Dataset 03 generated station demand: `data/processed/passenger_demand/synthetic/synthetic_station_demand.csv` | Synthetic Hyderabad-MMTS-shaped scenario | Project generator; not SCR/HMRL passenger records | Hourly inbound/outbound and total station activity | Synthetic | Offline pipeline testing, demonstration/summary, and dedicated synthetic XGBoost experiment | **Yes**, separate synthetic-only experiment | Synthetic policy passed for pipeline development; it does not confer real-data or operational eligibility |
| Dataset 03 synthetic OD and section loads: `synthetic_od_demand.csv`, `synthetic_section_loads.csv` in the same directory | Synthetic MMTS-shaped scenario | Project generator | Route-order-compatible OD pairs and hypothetical section loads | Synthetic | Simulation and analysis fixtures; not observed journeys or train loads | Not the target source for the saved station-activity XGBoost run | `dataset_03_documentation.md` says OD counts are generated independently and section loads are independent scenarios, not actual service or train assignments |
| Dataset 03 configuration/status: `ml/config/mmts_synthetic_demand_v1.json`, `data/processed/passenger_demand/synthetic/dataset_03_xgboost_integration_status.json`, `public/datasets/mmts_dataset_03_xgboost_status.json` | Synthetic MMTS-shaped scenario | Project | Generation provenance and synthetic XGBoost experiment record | Synthetic | Forecast status display and audit | Metadata for synthetic experiment | Records target, hashes, split, metrics, run ID and `prototype_training_eligible=false` |
| Public synthetic scenario summary: `public/datasets/mmts_dataset_03_summary.json` | Synthetic MMTS-shaped scenario | Project | Seven-day summary | Synthetic | `SyntheticMmtsDemandOverview.tsx` display | No additional training implied | Separate seven-day/4,368-row summary (seed 101); not the full three-year Dataset 03 training table |
| Dataset 04: `dataset_04_source_audit.md`, `dataset_04_schema_proposal.md`, `dataset_04_data_availability_report.md` | Hyderabad MMTS scope | Project audit | OD source inventory/schema | No genuine records found; Dataset 03 synthetic OD is separate | Documentation only | None | No genuine MMTS OD journeys located; no timetable is treated as passenger journeys |
| Dataset 05 historical timetable: `data/raw/timetable/mmts_timetable_2021.pdf`, `data/processed/timetable/mmts_2021_train_services.csv`, `mmts_2021_stop_times.csv` | Hyderabad MMTS | South Central Railway historical timetable | Train/service and stop-time timetable transcription | Genuine historical document; transcription carries review status | Historical reference and validation only; not actual running data and not current planner input | None | Source dated 2021-10-22; 56 service columns/1,014 stop rows, 45 services/1,003 rows verified, 11 HCTY references unresolved; current validity unverified |
| Datasets 06–10 audit/schema/availability documents (`dataset_06_*` … `dataset_10_*`) | Hyderabad MMTS scope | Project source audits | Fleet/rake, depot, maintenance, operations, and train-load source inventories | Audits, not datasets | Record that source-backed records were not located in this repository | None | No genuine source-backed MMTS trainset, depot, maintenance, actual operations, or occupancy records were found in inspected repository materials |
| HMRL GTFS: `data/raw/hmrl_gtfs/2026-12-01/` | Hyderabad Metro Rail | Agency `HMRL`; feed metadata identifies Open Data Telangana | Routes, stops, trips, stop times, calendars, shapes, fares and feed metadata | Published network feed; not passenger observations | `src/services/hyderabadMetroGtfsSource.ts` loads it; `hyderabadMetroGtfs.ts` validates it; `RouteAnalysisPage.tsx` uses the HMRL network view | No passenger-demand model training | Feed snapshot reference is 2026-12-01; metadata has feed start 2026-11-03 and end 2030-01-01. It must remain distinct from MMTS. |
| BMRCL proxy input, recorded in `ml/experiments/run_20261128T124857Z_e393a3ec/report.json` | Bengaluru, per project records | BMRCL proxy label in project metadata; exact original provider/release not preserved in report | Historical station-hourly `Ridership` by date/hour/station; 79 stations, no route field | Real-world proxy input identity, but original source file is absent | Earlier XGBoost experiment and saved historical research artifact | **Yes**, trained the older general XGBoost model | Report has basename `station-hourly.csv` and source SHA-256 `d896abde8461752a9f674c045ea3fcbf0ff7c4964e35c7dd3203501c082d584d`; no source URL/acquisition/license and no original CSV to independently reproduce. Project docs label it Bengaluru BMRCL proxy. |
| BMRCL saved experiment artifacts: `ml/experiments/run_20261128T124857Z_e393a3ec/{report.json,report_correction.json,xgboost_model.json,feature_importance.csv}` | Inherits BMRCL proxy experiment scope | Project experiment runner | One global XGBoost model, feature importance, evaluation | Artifact is real model output; training data provenance depends on adjacent report metadata | Historical evaluation/inference artifact in the general forecast path | **Yes** | Correction file changes metric labeling only, not original report/model. Experiment status is `NEEDS_REVIEW`; not approved for operational or MMTS planning |
| MTA archive: `ml/data/mta_jan_aug_2024_reacquired_20261206/` and earlier `ml/data/mta_jan_aug_2024/` | New York City, USA | Metropolitan Transportation Authority / NY Open Data, dataset ID `wujg-7c2s` | Hourly subway station-complex entries, Jan–Aug 2024 | Genuine non-RailSync railway/metro dataset | Offline previous-week baseline and missing-interval diagnostics; no live app module consumes it | **No XGBoost fit identified**; used for baseline diagnostic | Preserved archive/manifest, 2,428,757 aggregated rows, 424 complexes, `America/New_York`; coverage is 97.84% and missing intervals remain. Not MMTS or BMRCL data. |
| App fleet, depot, and planning demand: `src/services/aiInductionEngine.ts` (`INITIAL_DEMO_FLEET`, `DEFAULT_DEPOT`, `generate24HourCycles`) | Synthetic RailSync demo scenario; Hyderabad MMTS-themed, not sourced from MMTS operations | Project | Train readiness, depot settings, synthetic 24-hour demand/planning inputs | Synthetic | Dashboard, Fleet & Allocation, Schedule Planning, Reports and app demonstrations use shared application state/planning services | None | `getFleetDataStatus`/tests label initial fleet `DEMO`; values are not verified MMTS trainsets, physical depot capacity, or passenger observations |
| Local import/session material and app tests: `src/services/hyderabadDemandSession.ts`, ingestion/preview components, `src/**/*.test.*`, `ml/tests/**` | Varies or unknown until a user supplies a file; tests use fixtures | User-supplied/project | Preview/import data and test cases | Imported/unverified or synthetic fixture, depending on case | Validation/preview or automated tests; not a retained canonical dataset by default | No training unless separately passed to an experiment runner and recorded | Import preview does not certify source authenticity. Test fixtures are not application operational data. |
| Templates: `data/templates/mmts/{stations.csv,routes_sections.csv,depots.csv,trainsets.csv,services_timetable.csv,maintenance_events.csv,passenger_observations.csv}` | Intended MMTS schema, not filled MMTS data | Project | Header-only data contracts | Empty templates | Import shape and field documentation only | None | `data/templates/mmts/DATA_DICTIONARY.md` and `SOURCE_INVENTORY.md` explicitly say templates contain no operational records |
| MAPPO/CP-SAT experiment fixtures and artifacts: `ml/docs/marl-task5-training-evaluation.md`, `ml/experiments/marl_task5_v1/` (local/ignored experiment output), `src/services/marlSimulationEnvironment.ts`, optimization services | Synthetic simulator scenarios | Project | Simulated fleet/demand action environment; optional allocation comparison | Synthetic | Offline MARL training/evaluation and optional CP-SAT comparison; neither is the active production/demo allocator | MAPPO trained on synthetic fixtures only | Deterministic TypeScript environment remains simulator; MAPPO experimental/offline and evaluation reports it did not outperform rule planning. Simulator seed IDs are repeatability labels, not independent stochastic scenarios. |

## 4. Hyderabad MMTS findings

### Historical network and timetable references

- Dataset 01 contains 26 station identities and 70 route-stop mappings. The final report records secondary-only coordinates and retains the HCTY/HTCY historical spelling/code discrepancy in provenance.
- Dataset 02 derives four project-assigned historical route sequences and 66 ordered consecutive station pairs. No pairwise section distance is verified. These routes are not represented as an official complete/current MMTS route register.
- Dataset 05 transcribes a 22 October 2021 SCR timetable. The original PDF is retained at `data/raw/timetable/mmts_timetable_2021.pdf`; CSVs preserve source provenance and current validity as unverified. It is a scheduled timetable, not actual-running observations.
- The Dataset 02 documentation separately records 2024 Ghatkesar–Lingampalli route-level evidence; it is not silently merged into the 2021 stop sequences.

### Passenger, fleet and operations evidence

No genuine Hyderabad MMTS passenger-entry, exit, OD, onboard train-load, occupancy, actual train-running, trainset/rake, depot, or maintenance dataset was located in the repository. The source audits for Datasets 04 and 06–10 state these gaps. This means “not found in this repository,” not proof that the operator has no such records.

Dataset 03 is explicitly generated. `dataset.py` uses configured temporal/hour bands, weekday factors, seasonality and station profile parameters with a fixed seed; those are simulation assumptions, not observations or calibrated MMTS demand. Dataset 03’s OD pairs are generated independently of entry/exit totals and its section loads are hypothetical; neither can be described as observed OD or train occupancy.

The app’s base fleet/depot and scenario demand are also synthetic. For example, `src/App.tsx` initializes from `INITIAL_DEMO_FLEET`, while `src/services/aiInductionEngine.ts` defines the demo fleet, depot configuration and synthetic 24-hour cycles. Those records are not an evidence-backed MMTS roster or depot capacity.

## 5. Hyderabad Metro Rail GTFS findings

The only GTFS snapshot found is `data/raw/hmrl_gtfs/2026-12-01/`. Its `agency.txt` identifies HMRL (Hyderabad Metro Rail); `routes.txt`, `stops.txt`, `trips.txt`, `stop_times.txt`, and `calendar.txt` describe the feed’s metro network/scheduled service structure. Feed metadata identifies a 2026-11-03 to 2030-01-01 feed period. This is **HMRL Metro, not Hyderabad MMTS**.

`src/services/hyderabadMetroGtfsSource.ts` imports the static files, and `src/services/hyderabadMetroGtfs.ts` parses and validates them. The consumer is the Route Analysis/HMRL network experience. The GTFS contains no passenger count or OD observation evidence. It is not used as MMTS route data, MMTS timetable proof, or passenger-demand training input. No BMRCL GTFS or MMTS GTFS dataset was identified in the repository.

## 6. Bengaluru BMRCL XGBoost audit

### Did Bengaluru data train an actual XGBoost model?

**Yes.** `ml/experiments/run_20261128T124857Z_e393a3ec/report.json` is a saved XGBoost experiment report whose source file is named `station-hourly.csv`; the project’s historical-demand strategy and model documentation identify this as Bengaluru/BMRCL proxy station-hourly data. The run saved `xgboost_model.json`, and `report_correction.json` references that model hash. The original input CSV itself was not found, so its exact original path, upstream URL, license, and row-level source identity cannot now be independently checked. The report’s recorded source SHA is available for a future match if the original is recovered.

Recorded source summary: 92,280 rows read, 87,672 accepted, 4,608 rejected, 79 stations and no route field. Observed hourly coverage is 77.79%; report flags 16,582 accepted rows as suspicious. The train/validation/test split is chronological and timestamp-grouped. The saved test shared subset contains 13,667 rows; both predictors produced all rows. Corrected metric assignment is:

| Test metric | Baseline | XGBoost |
|---|---:|---:|
| MAE | 43.84 | 36.98 |
| RMSE | 93.17 | 74.02 |
| WAPE | 12.64% | 10.66% |
| MAPE | 18.53% | 21.07% |

MAPE excludes the same 2,586 zero-target rows for both methods. XGBoost improves MAE, RMSE and WAPE but has higher MAPE. The evaluation is a rolling one-hour-ahead station-series experiment. The saved run remains historical research evidence with `NEEDS_REVIEW`; it does not establish Hyderabad performance, MMTS passenger load, or operational approval.

### Training/inference separation and model reuse

`ml/src/metroinduct_ml/experiments/runner.py` implements the generic CSV experiment path and writes versioned run reports/model artifacts. `ml/src/metroinduct_ml/inference/` loads saved artifacts under the feature-schema contract. Generic forecast endpoints in `ml/src/metroinduct_ml/api/routes/forecasts.py` report the saved model/source metadata; the XGBoost features are calendar/time fields, station/route category encodings, lags 1/24/168 and preceding rolling means. They predict one hour ahead per station/route series, not a recursive 24-hour train-load forecast.

The Hyderabad-specific API is isolated in `ml/src/metroinduct_ml/api/routes/hyderabad_forecasts.py`. It searches only the configured `ml/experiments/hyderabad` namespace for `hyderabad_run_*` reports and explicitly returns unavailable when no Hyderabad-specific model is trained; it does not fall back to the general/BMRCL artifact directory. `ml/docs/hyderabad-xgboost-forecasting.md` documents that boundary. In the repository state inspected, no genuine-data Hyderabad run artifact was found. HMRL GTFS is used as a network-reference/checking input, not as a passenger-count training dataset.

The separate Dataset 03 synthetic experiment is recorded in `public/datasets/mmts_dataset_03_xgboost_status.json` and the processed status JSON. It targets `total_station_activity`, with unit “simulated station passenger activity per station-hour,” one hour ahead per station series. It is labelled synthetic, with `prototype_training_eligible=false`; synthetic pipeline eligibility is not genuine-data eligibility. The report records 683,904 station-hour rows and a chronological 70/15/15 split. Its held-out test has 102,596 rows; baseline/XGBoost MAE 9.578/6.295, RMSE 13.533/8.717, WAPE 13.13/8.63%, and MAPE 22.13/16.95% (114 zero targets excluded from MAPE). These are synthetic-only metrics. Artifact/run directories under ignored `ml/experiments/mmts_synthetic/` may be local and should not be assumed present in every checkout; the status metadata records the expected run ID/path.

**Latest saved XGBoost experiment by recorded run timestamp in this checkout:** the 2026-12-30 Dataset 03 synthetic run. It is separate from the earlier general BMRCL-proxy run dated 2026-11-28. The synthetic model is not a genuine Hyderabad model and the guarded Hyderabad API does not select it as a fallback. “Latest” here refers to the experiment report/artifact timestamp, not live production deployment.

### Training path limitation

The BMRCL report retains only the input **basename** (`station-hourly.csv`) and hash, not a full source path. `ml/docs/ablation-studies.md` includes an example command using `C:\data\station-hourly.csv`; that is an example path and is not evidence of the original training file location. The exact original source path is therefore **not available**. The training runner accepts a caller-supplied CSV path; the exact path passed for this historic run is not preserved in the available report. This must be stated in the paper rather than guessed.

## 7. Other real-world source: New York MTA

The MTA archive is from NY Open Data dataset `wujg-7c2s`, representing New York City subway hourly station-complex ridership, January–August 2024, `America/New_York`. The preserved reacquired archive and manifest are under `ml/data/mta_jan_aug_2024_reacquired_20261206/`; historical artifacts are under `ml/experiments/mta_baseline_2024_jan_aug/` and `ml/experiments/mta_missing_interval_investigation_2024/`. The baseline implementation is `ml/src/metroinduct_ml/evaluation/mta_baseline.py`.

It is a real dataset in a different country and system. The repository shows a previous-week baseline diagnostic and missing-interval investigation, not XGBoost training. Its rows are station-complex entries, not onboard passenger loads. These results cannot be compared directly with BMRCL’s metrics because geography, station definitions, scale, preprocessing and evaluation differ.

## 8. Synthetic data and model scope

Formal Dataset 03’s three tables cover 2023-01-01 through 2025-12-31 hourly in Asia/Kolkata: 683,904 station-hour records, 315,648 synthetic OD rows and 1,736,064 hypothetical section-load rows, generated with seed 20250303. The separate public seven-day summary should not be mistaken for the full training file.

Other generated/demo information includes the app’s initial train fleet, depot configuration, synthetic 24-hour planning demand, scenario transformations for fleet what-if tools, test fixtures and MARL simulator states. MAPPO Task 5 documentation states training used synthetic fixture transformations and demand scenarios only; its evaluation is offline, and it did not outperform the deterministic allocator on the reported held-out synthetic cases. CP-SAT is an optional comparison over the simulator’s synthetic planning inputs. Neither result represents real MMTS railway operations.

## 9. Dataset-to-module usage map

| Application module | Data actually used / displayed | Data not established as an input |
|---|---|---|
| Dashboard | Shared deterministic planning summary over demo fleet/depot and generated 24-hour scenario demand; synthetic status/warnings | No genuine MMTS demand, and no BMRCL/MTA forecast connected to allocation |
| Demand Forecast | Synthetic 24-hour planning scenario; historical BMRCL station-entry model/evaluation information where the legacy XGBoost workflow is shown; separate Dataset 03 synthetic XGBoost status/results; user CSV preview can be imported for validation | No verified MMTS passenger forecast or train-load forecast. Station entries do not become train occupancy. |
| Route Analysis | HMRL GTFS network/routes/stops/timetable structure; user/import/session demand preview and aggregation where available | No observed MMTS OD or passenger-flow data; HMRL GTFS is not MMTS or passenger counts |
| Fleet & Allocation | Synthetic/demo fleet and depot; shared eligibility, deterministic allocation, optional CP-SAT comparison; synthetic what-if profiles | No genuine MMTS roster, rake formation, capacity, availability, depot or maintenance register |
| Schedule Planning | Current app planning snapshot and simulated scheduling; imported records can be previewed/validated; historical Dataset 05 is a reference, not current service data | No verified current MMTS operating timetable, actual operations or dispatch authorization |
| Model Evaluation | Saved BMRCL station-entry XGBoost experiment; separate synthetic Dataset 03 XGBoost experiment; offline MAPPO and CP-SAT comparison artifacts | No genuine Hyderabad MMTS model evaluation or real operational validation |
| Reports | Exports of current application planning/fleet/demand state and available evaluation/report metadata; demo values are synthetic/simulated | No source-backed actual MMTS operating records just because a report contains a value |
| Depot Management | Configured local demo depot and synthetic fleet; workflow state is app/demo data, subject to Firebase authorization for persistence | No source-backed MMTS depot identity, physical stabling capacity, facility capability or actual occupancy |

Backend modules are supporting interfaces rather than additional independent data sources: FastAPI forecast/agent routes expose saved artifacts or call configured services; Firebase can persist authorized app records but does not make seed/demo rows genuine railway records. No production Firebase record was audited as part of this repository dataset inventory.

OCR ingestion and the AI Assistant are cross-cutting workflows rather than additional canonical datasets. OCR accepts user-supplied documents for extraction/review; those files remain imported and unverified unless their provenance is established. The AI Assistant uses bounded application tools/context and does not itself create a new passenger or railway dataset.

## 10. Answers for the research paper

1. **Can the project be described as Hyderabad MMTS-specific?** Yes, as the **intended application/prototype scope**, and for its historical reference and synthetic scenario structures. Do not describe all data or all models as MMTS-derived.
2. **Was XGBoost trained on genuine Hyderabad MMTS passenger data?** No. No genuine MMTS passenger dataset is present and no such training artifact was established.
3. **Was Bengaluru BMRCL data used in training experiments?** Yes. The saved earlier general XGBoost run used an input identified by project metadata as Bengaluru BMRCL proxy data. Original CSV is missing and reproducibility/source rights are unresolved.
4. **Is Hyderabad Metro GTFS being confused with Hyderabad MMTS?** The audited GTFS code path identifies it as HMRL and uses it in the separate Route Analysis metro-network view. It must not be described as MMTS. Its presence in a Hyderabad project does not establish MMTS use.
5. **Are synthetic datasets used in the demonstration?** Yes: Dataset 03, demo fleet/depot/planning scenarios, and offline MAPPO/CP-SAT fixtures.
6. **Can the research claim real Hyderabad railway operational validation?** No. No genuine MMTS passenger, load, fleet, maintenance or actual running records were available to validate against. Historical timetable transcription is not operating evidence.
7. **What must be disclosed?** The BMRCL input is proxy/non-Hyderabad and its original CSV/source path/URL/license are absent; its data quality is `NEEDS_REVIEW`. The HMRL GTFS is a separate metro network feed. Dataset 03 is synthetic and uncalibrated. MMTS route/timetable evidence is historical and partly unresolved; no verified section distances, current timetable, fleet, depot, maintenance, actual operations, OD, or train occupancy data were located. Station entries are not train loads. MAPPO is offline experimental and underperformed the deterministic baseline in the cited evaluation.

### Suggested accurate implementation description

> RailSync is a Hyderabad-MMTS-scoped academic decision-support prototype. Its network and historical timetable references are derived from historical MMTS documents, while its demonstration fleet and planning demand are synthetic. It includes a separate HMRL GTFS network view and historical station-entry XGBoost experiments: one older run uses a Bengaluru BMRCL proxy dataset whose original CSV is unavailable, and a separate experiment uses synthetic MMTS-shaped Dataset 03. No XGBoost model has been trained or operationally validated on genuine Hyderabad MMTS passenger data, and station-entry forecasts are not used as train occupancy or direct train-allocation demand. The live demonstration planner remains deterministic and rule-based; MAPPO is an offline experiment.

## 11. Unverified sources and missing evidence

- Original BMRCL `station-hourly.csv`, full acquisition path, source URL, license/terms and independently reproducible validation inputs.
- Source-backed current Hyderabad MMTS passenger entries/exits, OD journeys, train-load windows, onboard occupancy, ridership coverage and official train-capacity semantics.
- Current official MMTS timetable/service master and approved HCTY/HTCY alias crosswalk.
- Verified MMTS rake/trainset inventory, formations/capacities, depot/stabling records, maintenance/inspection records and actual operations.
- Official pairwise MMTS section distances.
- Proof that historical and synthetic demonstration values correspond to current MMTS services.
- Row-level provenance for any future user-imported file until independently reviewed.

## 12. Files inspected

Representative source/evidence paths used for this audit:

- `data/processed/station_master/final_station_master_validation_report.md`, `mmts_station_master_final.csv`, `mmts_station_route_mapping_final.csv`.
- `data/processed/route_sections/final_dataset_02_validation_report.md`, `dataset_02_documentation.md`, `mmts_routes_final.csv`, `mmts_route_sections_final.csv`, `mmts_2019_source_km_values.csv`.
- `data/raw/timetable/mmts_timetable_2021.pdf`; `data/processed/timetable/mmts_2021_train_services.csv`, `mmts_2021_stop_times.csv`, `dataset_05_validation_report.md`, `dataset_05_independent_verification_report.md`, `dataset_05_manual_review_manifest.csv`.
- `data/processed/passenger_demand/synthetic/dataset_03_documentation.md`, `dataset_03_summary.json`, `dataset_03_validation_report.md`, `simulation_parameters.json`, `synthetic_station_demand.csv`, `synthetic_od_demand.csv`, `synthetic_section_loads.csv`, `dataset_03_xgboost_integration_status.json`.
- `data/raw/hmrl_gtfs/2026-12-01/{agency.txt,feed_info.txt,routes.txt,stops.txt,trips.txt,stop_times.txt,calendar.txt,shapes.txt,fare_rules.txt,fare_attributes.txt}`.
- `data/templates/mmts/{SOURCE_INVENTORY.md,DATA_DICTIONARY.md,stations.csv,routes_sections.csv,depots.csv,trainsets.csv,services_timetable.csv,maintenance_events.csv,passenger_observations.csv}`.
- `dataset_04_*`, `dataset_05_*`, and `dataset_06_*` through `dataset_10_*` source/schema/availability reports.
- `ml/docs/historical-demand-dataset-strategy.md`, `ml/docs/hyderabad-xgboost-forecasting.md`, `ml/docs/marl-task5-training-evaluation.md`, `ml/docs/ablation-studies.md`.
- `ml/experiments/run_20261128T124857Z_e393a3ec/{report.json,report_correction.json,xgboost_model.json,feature_importance.csv}`.
- `public/datasets/mmts_dataset_03_summary.json`, `public/datasets/mmts_dataset_03_xgboost_status.json`.
- `ml/data/mta_jan_aug_2024/`, `ml/data/mta_jan_aug_2024_reacquired_20261206/`, `ml/experiments/mta_baseline_2024_jan_aug/`, `ml/experiments/mta_missing_interval_investigation_2024/`.
- `src/App.tsx`, `src/services/aiInductionEngine.ts`, `src/services/dataService.ts`, `src/services/hyderabadMetroGtfsSource.ts`, `src/services/hyderabadMetroGtfs.ts`, `src/components/RouteAnalysisPage.tsx`, `src/components/HistoricalDemandDataPage.tsx`, `src/components/SyntheticMmtsDemandOverview.tsx`.
- `ml/src/metroinduct_ml/experiments/runner.py`, `ml/src/metroinduct_ml/inference/`, `ml/src/metroinduct_ml/api/routes/forecasts.py`, `ml/src/metroinduct_ml/api/routes/hyderabad_forecasts.py`, `ml/src/metroinduct_ml/evaluation/mta_baseline.py`, `ml/scripts/train_mmts_synthetic_xgboost.py`, `ml/src/metroinduct_ml/mmts_synthetic/dataset.py`.

Repository-wide file discovery also found tests and generated build copies; they were classified as fixtures or copies rather than new operational source datasets. The working tree contained pre-existing modified/untracked application and project files at audit start. They were not altered by this audit.

## 13. Final conclusion

RailSync is **Hyderabad-MMTS-scoped, not exclusively trained on Hyderabad data**. Its MMTS reference data are historical, while its app fleet and planning demand are synthetic. Its older saved general XGBoost model was trained using a Bengaluru BMRCL proxy dataset; a separate XGBoost experiment was trained on synthetic MMTS-shaped Dataset 03. HMRL GTFS supplies a distinct Hyderabad Metro network view. MTA data support a separate offline New York baseline diagnostic. No genuine Hyderabad MMTS passenger-demand model, actual operational validation, or direct station-entry-to-train-load integration is established.

**Working tree:** no application code, data, or model artifact was modified. This audit document is the only file created for the task.
