# Local next-hour inference

This is a reusable Python inference library and CLI for one next-hour prediction per station/route series. It is not a FastAPI endpoint and does not make recursive or 24-hour forecasts.

## Artifact bundle and compatibility

The Task 16 run saved `xgboost_model.json` and `report.json`; it did not save a separate encoder object. The training report contains the feature schema version, numeric feature order, category vocabularies, timezone offset, interval, artifact filename, and run ID. Inference reconstructs the existing one-hot encoder from that report and checks its exact feature names and count against the saved XGBoost model. A missing or incompatible report/model pair fails with an explicit error instead of guessing. The separate Task 16.1 `report_correction.json` is an audit sidecar and is not used as model metadata.

The original run does not cryptographically bind its category vocabulary to the model file. Generic category feature names (for example, `station_id__category_0`) let inference verify feature order and count, but a manually reordered vocabulary of the same length in `report.json` cannot be detected from the model alone. Keep the model and report from the same unchanged run together.

Inference requires schema v1 and 60-minute observations. Its timezone defaults to the training report's fixed offset and any explicit override must match. The input uses the shared CSV parser and row validator. Rejected rows are never converted to demand values.

## Feature construction

For each station/route series, inference finds the latest accepted observation and targets exactly one hour later. It calls the shared feature pipeline's next-hour builder, which produces a feature vector without a passenger target. Lags and rolling means use only accepted observations strictly before the target; no placeholder passenger count is created. The configured local offset is applied to calendar fields, while output timestamps remain normalized UTC timestamps.

Missing historical lag and rolling values remain `NaN`, matching the training pipeline and XGBoost's learned missing-value handling. These missing fields and affected series are counted. A series with no accepted history is skipped. If a later timestamp for a series is present in rejected rows (for example, a missing passenger count), that series is skipped rather than predicting through the unusable latest observation. Rejected timestamps that cannot be resolved conservatively skip the associated series.

Station and route categories use the exact training-only vocabularies. A category not seen during training produces an all-zero one-hot block for that field; it is not mapped to a different station or route. Unknown identities are reported in `summary.json`.

Negative model outputs are clipped to zero in `predicted_passenger_demand`; the original raw model output and a clipping flag are also written. This post-processing does not modify the saved model.

## Run the CLI

Install the optional dependencies if not already installed:

```powershell
ml/.venv/Scripts/python.exe -m pip install -e "./ml[dev,experiment]"
```

From the repository root, a Date + Hour source can be run as:

```powershell
ml/.venv/Scripts/python.exe -m metroinduct_ml.inference `
  --csv "C:\data\recent-ridership.csv" `
  --model-run-dir "ml/experiments/run_YYYYMMDDTHHMMSSZ_id" `
  --date-column Date `
  --hour-column Hour `
  --passenger-column Ridership `
  --station-column Station `
  --output-dir "ml/predictions"
```

For an input with a single timestamp column, use `--timestamp-column Timestamp` instead of `--date-column` and `--hour-column`. Add `--route-column Route` only when the CSV has a route column. The offset defaults to model metadata; if provided, it must match the training offset. The default output root `ml/predictions/` is git-ignored.

Every invocation creates a unique prediction directory containing:

- `predictions.csv`: station/route IDs, latest observed timestamp, predicted timestamp, clipped and raw demand, clipping flag, and model identifiers.
- `summary.json`: validation counts and warnings, series discovered/predicted/skipped, skip reasons, unknown categories, missing feature counts, timezone/mapping, and model artifact metadata.

No prior prediction output is overwritten. Input CSVs and the model run directory are read-only to this pipeline.

## Limitations

The prediction horizon is one hour per available series. The system does not recursively forecast, aggregate station predictions into a system-level forecast, serve a model through FastAPI, or integrate predictions with train allocation. Unknown categories receive all-zero category blocks and may have weaker accuracy. A fixed offset is used; daylight-saving transition rules are not modeled. The report/model pair is not cryptographically signed. Results remain experimental and are not operationally validated.
