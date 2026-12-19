# First XGBoost demand experiment

This is a local offline experiment. Normal runs now require the dataset quality gate to explicitly approve prototype training before feature generation or model fitting. The historical BMRCL run described in this document predates that safeguard and was trained while its dataset was marked `NEEDS_REVIEW`; it is not a gate-approved prototype. The runner reuses the existing CSV loader and validator, feature schema v1, timestamp-grouped chronological splitter, hour-of-week baseline, metrics, and shared-row comparator. It does not expose an API or connect to induction planning.

## Reproducible command

From the repository root, install the optional experiment dependencies into the ML virtual environment:

```powershell
ml/.venv/Scripts/python.exe -m pip install -e "./ml[dev,experiment]"
```

For Date + Hour CSVs:

```powershell
ml/.venv/Scripts/python.exe -m metroinduct_ml.experiments.runner `
  --csv "C:\data\your-ridership.csv" `
  --date-column Date `
  --hour-column Hour `
  --passenger-column Ridership `
  --station-column Station `
  --route-column Route `
  --timezone-offset-minutes 330 `
  --output-dir "ml/experiments"
```

For a single timestamp column, provide `--timestamp-column` instead of the date/hour options. Route is optional. Column names must exactly match the CSV headers after the existing loader trims header whitespace. The default timezone offset is UTC+05:30 and the default output root is `ml/experiments`.

Each invocation creates a unique run directory containing `report.json`, `feature_importance.csv`, and `xgboost_model.json`. The input file is read only; its filename and SHA-256 checksum are recorded. The model and reports are local analysis artifacts, not serving artifacts. `ml/experiments/` and `ml/runs/` are git-ignored.

## Experiment design

- Target: `passenger_count`.
- Scope: a single global XGBoost regressor across station/route series.
- Prediction: rolling one-hour-ahead. At target time `t`, the feature schema's exact prior-time lags can use observations before `t`; actual prior observations from within test may be used for later one-step predictions after they would have become available. This does not evaluate a full 24-hour forecast.
- Split: 70% train, 15% validation, 15% test by unique timestamp groups, using the Task 15 chronological floor-boundary rule.
- Categories: station and route are one-hot identifiers, never continuous numeric values. Vocabularies are fitted only from training rows. An unseen validation/test identifier has an all-zero block for that field and its row is counted.
- Missing features: no feature rows are discarded. Missing lag and rolling values remain `NaN`, which XGBoost handles natively; per-feature and per-row missing counts are reported by split.
- Selection: a conservative fixed configuration uses a validation eval set with early stopping. The selected boosting-round count is then used to fit a new final estimator on train plus validation. The test set is not used for fitting, encoder vocabularies, or early stopping.
- Baseline: the existing station/route-specific local hour-of-week mean is fit on train plus validation and evaluated on the same test target rows.
- Comparison: each predictor's available-row metrics are reported. Shared-subset metrics use only rows with both predictions, so differences use an identical target subset.
- Default seed: 42; one CPU thread is used to improve repeatability.

Initial XGBoost parameters: squared-error regression, RMSE validation metric, 500 maximum boosting rounds, learning rate 0.05, max depth 6, minimum child weight 5, row/column subsampling 0.8, L2 regularization 1.0, histogram tree method, and early stopping after 30 non-improving rounds. The final estimator uses the validation-selected round count and fits train + validation.

## Reports and interpretation

`report.json` includes source filename/checksum, validation status and warnings, rejected/accepted counts, coverage and date range, split boundaries and group counts, missing features, category vocabularies, dependency/model versions, parameters, training time, baseline/model metrics, shared-subset metrics, differences, and limitations. MAE and RMSE use passenger-count units; WAPE and MAPE are percentages. Zero actual demand rows are excluded from MAPE and counted. WAPE is unavailable for a zero-demand denominator. The `model_minus_baseline` field uses each metric's units (percentage points for WAPE/MAPE); positive percentage improvement means the XGBoost error is lower than the baseline error. A zero baseline metric has no percentage improvement.

Feature importance uses XGBoost gain and is ranked in the report and CSV. It is model-specific association, not causal evidence.

Validation rejects are excluded according to the pre-existing validation pipeline and fully counted in the report. Accepted suspicious observations stay in the experiment and are flagged. The report's coverage/readiness metrics describe the input dataset; no threshold is adjusted to improve results.

## Limitations

When the input is the BMRCL Bengaluru passenger series, it is proxy data, not Hyderabad Metro data; this runner does not verify dataset identity. The available period is short and may not represent holidays, special events, service disruptions, or seasonal changes. Coverage gaps can limit model quality. Evaluation is rolling one-step-ahead only. Results are experimental and are not operationally validated. There is no 24-hour or recursive prediction, model-serving API, persistent dataset registry, or connection to the train allocation engine.
