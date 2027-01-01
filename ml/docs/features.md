# Historical demand feature schema v1

The Python feature library is in `src/metroinduct_ml/features/`. It accepts `CanonicalDemandRecord` values after dataset validation and returns a deterministic `FeatureGenerationResult`. It does not change the validation endpoint, persist data, train a model, or serve forecasts.

## Output and target

Each output row retains the normalized `timestamp_utc`, `station_id`, `route_id`, `source_row`, and `passenger_count`. The passenger count is the **target**. It is not part of `MODEL_FEATURE_ORDER`.

The stable schema version is `v1`. The ordered model-input fields are:

```text
hour, day_of_week, is_weekend, month,
station_id, route_id,
lag_1, lag_24, lag_168, rolling_mean_3, rolling_mean_24
```

Station and route identifiers are categorical source values; this module does not encode them for a model. `source_row`, timestamp, and the passenger-count target are output metadata/target and are not model inputs. No raw CSV fields, outlier flags, or source metadata are added as model features.

## Calendar behavior

`timestamp_utc` must be a UTC-aware timestamp (the validation module emits this form). Calendar values are derived by adding the configured fixed UTC offset, default `+330` minutes, before extracting fields. The original timestamp text is retained.

- `hour`: local hour, 0–23.
- `day_of_week`: Sunday=0 through Saturday=6, matching JavaScript `Date.getUTCDay()`.
- `is_weekend`: true for Sunday or Saturday.
- `month`: local calendar month, 1–12.

The offset is a fixed offset, not a timezone database. DST behavior is not implemented.

## Series identity and duplicate periods

Lags and rolling windows are isolated by `(station_id, route_id)`. A missing station or route remains `None`; records with the same identity values share one series, matching the TypeScript nullish-to-empty identity convention after validation has trimmed IDs.

The dataset validation step rejects repeated `(station, route, normalized timestamp)` periods. Feature generation therefore requires unique periods within each series and raises an error if that validated-input contract is violated. Different stations or routes may have records at the same timestamp and remain separate series.

## Lag and rolling behavior

Lags are exact-time lookups at `t - 1 hour`, `t - 24 hours`, and `t - 168 hours` within the same series. They are not “previous row” offsets. If that exact period is absent, the lag is `None`. Zero is a valid value and remains a valid lag.

`rolling_mean_3` and `rolling_mean_24` inspect the exact preceding 3 or 24 hourly timestamps and exclude the current target timestamp. The mean is calculated over the observations that exist in that preceding window. Missing hours do not contribute zeros; the window can be partial. If no observations exist in the window, the feature is `None`. For example, if the prior slots contain 0, 11, and one missing hour, the rolling mean is `(0 + 11) / 2 = 5.5`.

The history lookup contains the dataset, but features only query timestamps strictly earlier than the row’s timestamp. No current target or future target can enter its own lag or rolling feature. No missing target is imputed.

## Missing-feature summary

`FeatureSummary` reports the schema version, number of enriched rows, number of station/route series, and a missing-value count for each lag and rolling feature. Missing history is expected in incomplete series and is not a validation error.

## TypeScript parity and known differences

The parity test uses the repository’s real `prepareDemandFeatures` implementation, invoked with Node.js and the existing `tsx` development dependency. Both implementations receive the same fixed synthetic records. The test compares every overlapping output value keyed by source row. The fixture includes a zero count, an internal missing hour, 169-hour history, multiple stations and routes at shared timestamps, and local midnight, weekday, weekend, and month transitions. If Node/`tsx` is unavailable, this parity test is skipped explicitly; Python unit tests still run.

For overlapping features, Python matches TypeScript’s fixed-offset calendar extraction, exact prior timestamp lookup, per-station/route isolation, null handling, zero handling, and available-observation rolling mean. The Python pipeline has additional input checks and rejects same-series duplicate periods because its contract is validated canonical data. The TypeScript `prepareDemandFeatures` helper itself does not reject duplicate rows; its internal lookup uses the last record after timestamp/record-ID sorting. The normal TypeScript importer filters those duplicate periods before feature preparation, so accepted data has no such tie. Python does not carry the TypeScript `recordId` field, and duplicate precedence is therefore intentionally not implemented.

For tied timestamps from different series, Python’s deterministic output ordering uses `source_row`; TypeScript sorts by `recordId`. Row order can therefore differ when IDs do not sort in source-row order. This has no effect on feature values, and the parity test compares records by source row.

The TypeScript display/training feature record also contains `dayOfMonth`, `isPeakPeriod`, `isHoliday`, and `specialEvent`. Schema v1 omits these because this task’s approved initial model feature set specifies only hour, weekday, weekend, month, station/route identity, lags, and rolling means. They are not mismatches in the shared v1 fields; adding them to the model schema requires a separate feature-schema decision.
