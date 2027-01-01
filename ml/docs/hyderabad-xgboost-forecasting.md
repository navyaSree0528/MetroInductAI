# Hyderabad station-entry XGBoost pipeline

## Scope and readiness

This pipeline is isolated from the BMRCL experiment tree. Its only target is `STATION_ENTRIES`: passenger entries observed for a canonical Hyderabad GTFS station and optional route, per hourly series. It does not model exits, OD journeys, segment flows, onboard occupancy, or train requirements. Inference is one hour ahead per station/route series with no recursive 24-hour forecast. Operational use remains false, and the output is not connected to the train allocator.

At implementation time the repository contains Hyderabad GTFS network/schedule data but no verified Hyderabad passenger observations. GTFS is not ridership data. The status endpoint therefore reports `INSUFFICIENT_DATA` / `NOT_TRAINED`; no Hyderabad model has been trained and no performance metric is claimed.

## Reused ML implementation

The explicit offline `run_hyderabad_station_entry_experiment` wrapper reuses the existing CSV validation and quality gate, chronological split, train-fitted station/route category encoder, baseline, XGBoost runner, evaluation report and inference artifact loader. The existing feature schema supplies local calendar hour, weekday, weekend, month, canonical station/route categories, exact-hour lag 1/24/168, and rolling means over preceding 3/24 hourly slots. Lags use only earlier timestamps; missing slots remain missing features and are not filled. No verified holiday calendar is present, so no holiday flag is used. Corridor or station-role features are not added because the Python feature schema does not currently consume a versioned GTFS feature registry.

The existing project quality gate is unchanged and is checked before the wrapper can call the model-fitting runner. The input is hashed and then the exact validated bytes are passed to the runner. Run IDs use `hyderabad_run_`, output defaults to `ml/experiments/hyderabad`, and predictions default to `ml/predictions/hyderabad`; the BMRCL `run_` search remains separate.

## Data prerequisites

Before offline training, provide a source with a documented definition and reuse terms; independently review provenance; map rows to the matching GTFS snapshot's canonical station IDs (and route IDs where used); identify the target explicitly as station entries; and supply hourly observations or a separately reviewed aggregation upstream. Missing intervals remain unknown, explicit zeros remain observed zeros, duplicates/conflicts and suspicious values remain subject to the existing validator and quality gate. Proxy, synthetic, OD, exit, or segment observations cannot be relabelled as station entries.

The `source_verification_status` and `verification_reference` arguments record a human-reviewed provenance decision; software cannot independently prove a publisher's identity or license from a user-supplied reference. This limitation must be resolved in the dataset review record before a real training run.

## Local API

- `GET /api/v1/forecasts/hyderabad/status` returns honest model/data readiness and never searches the BMRCL artifact directory.
- `POST /api/v1/forecasts/hyderabad/run` accepts a station-entry CSV, an explicit column mapping, and a GTFS snapshot reference. It fails closed if a Hyderabad artifact is absent, provenance is not verified, station/route IDs or snapshot mismatch, or the artifact is incompatible. It uses Asia/Kolkata (UTC+05:30) and the existing one-hour inference implementation.
- Optional local paths: `METROINDUCT_HYDERABAD_MODEL_RUNS_DIR` and `METROINDUCT_HYDERABAD_PREDICTIONS_DIR`.

## Evaluation contract

The Hyderabad-only runner writes `hyderabad_evaluation.json` and `evaluation_rows.csv` inside its versioned `hyderabad_run_...` directory. It does not write into the BMRCL `run_...` experiment namespace. The JSON report records dataset identity/hash and provenance from the experiment report, split boundaries and roles, feature schema, validation checks, configuration, and metric/error summaries. The row artifact contains actual and predicted station-entry values for each split and identifies rows shared by all comparisons.

Three deterministic baselines use only the corresponding exact-hour historical lag: previous hour (`lag_1`), previous day at the same hour (`lag_24`), and previous week at the same hour (`lag_168`). Missing lag values are unavailable; no zero fill or interpolation occurs. For each predictor the report includes available-row metrics and metrics on the identical common subset. Baseline deltas use that common subset. MAE, RMSE, WAPE, and MAPE are calculated through the existing metric implementation; zero-target exclusions and MAPE sample counts are explicit.

Training, validation, and held-out test are reported separately. Training results are labelled in-sample diagnostics, validation predictions come from the early-stopping selection model, and test predictions come from the final model trained on training plus validation data. The runner checks strict chronology, unique source rows, prediction finiteness, feature consistency, provenance/gate state, and GTFS identifier references. The saved model must also reload under the inference artifact contract before the wrapper can mark evaluation `VALIDATED`. A report can retain useful metrics while remaining `NEEDS_REVIEW`; metrics alone do not approve data or a model.

Split reports include station-wise, route-wise (only where route identifiers are present), local-hour, and same-timestamp aggregates. Aggregates are explicitly sums of observed station/route series represented in the comparison rows and are not asserted to be a complete network total. They remain station entries, not onboard passenger loads. The evaluation API exposes the report and at most 100 held-out test prediction samples; the workspace presents split roles, common-row baseline comparisons, and sample actual-versus-predicted entries. It does not display fabricated values when no report exists.

## Current evaluation status

The repository does not contain verified genuine Hyderabad passenger observations. Therefore no actual Hyderabad experiment, baseline comparison, metric, or prediction sample is available. Status remains `INSUFFICIENT_DATA` / `NOT_TRAINED` until a separately reviewed dataset satisfies the existing quality gate and provenance/network checks. Unit tests use clearly labelled synthetic fixtures and mocked fitting only; they validate evaluation mechanics, not model performance. No model training was performed while implementing this evaluation framework.
