# Demand Forecasting Audit and Forecast-to-Planner Contract

**Status:** audit and integration contract. The XGBoost serving route exists; its station-series output is not connected to the allocator.

## 1. Findings at a glance

- The XGBoost target is `passenger_count`, a non-negative numeric count attached to one `(station_id, route_id, timestamp)` series. The model is a single global regressor trained across station series, not a system-total model.
- The project copy of the BMRCL source has `Date, Hour, Station, Ridership` and no route, origin/destination, train, occupancy, or entry/exit type column. The exact matching public data dictionary describes the station-hourly ridership value as **passengers boarded at the station during the hour**. That definition is from a third-party curator's documentation of data received through RTI, not a data dictionary embedded in the project or the official RTI response itself. Treat it as documented provenance, not independently verified BMRCL metadata.
- The inference pipeline predicts one next-hour value for each usable station/route series. It retains a raw value and a flag when negative outputs are clipped to zero. It does not produce a confidence interval, coverage status per prediction, a route aggregate, or an onboard load.
- The saved prediction run had 79 station series predicted, one skipped, 26 negative raw predictions clipped, and source validation status `NEEDS_REVIEW` with 77.79% time-slot coverage. Its 79 CSV prediction rows share target timestamp `2025-09-30T18:30:00Z` (2025-10-01 00:00 at UTC+05:30). The output is still a station-level hourly target. The timestamp is a time point; the code does not provide explicit interval start/end fields or establish whether the source labels hours by their start or end.
- The current application forecast types and dashboard also include a synthetic system-hourly profile. This synthetic value is not the BMRCL/XGBoost output. Neither forecast source is connected to the Task 18 planner.
- There is no current evidence supporting direct conversion from station boardings per hour to train count. Task 18's calculation is only dimensionally meaningful when demand and capacity describe the same defined load window and the configured service cycles are justified.

## 2. Evidence and scope

### Project files inspected

- `ml/docs/features.md`: schema v1 target and feature meaning.
- `ml/docs/first-xgboost-experiment.md`: experiment scope, target, one-step evaluation, limitations.
- `ml/docs/inference.md`: CLI output and known limitations.
- `ml/src/metroinduct_ml/features/pipeline.py`: next-hour target timestamp construction.
- `ml/src/metroinduct_ml/inference/pipeline.py`: per-series prediction, clipping, output fields, and summary metadata.
- `ml/src/metroinduct_ml/data/contracts.py` and `ml/src/metroinduct_ml/data/validation.py`: canonical record and input-validation contracts.
- `ml/src/metroinduct_ml/api/routes/forecasts.py`: upload-based `/api/v1/forecasts/run` endpoint, backed by the existing local inference pipeline.
- `ml/src/metroinduct_ml/api/schemas.py`: response contracts used by the dataset and forecast routes.
- `ml/experiments/run_20261128T124857Z_e393a3ec/report.json`: saved model/evaluation artifact. `ml/predictions/prediction_20261219T162452Z_9b758189/summary.json`: a later inference run using that model.
- `src/services/demandToInductionPlanning.ts`: Task 18 boundary and its explicit demand measure guard.
- `src/services/aiInductionEngine.ts` and `src/services/demandForecastService.ts`: current synthetic dashboard forecast and existing rule allocator.

### Source documentation located

The public [BMRCL Station-wise Ridership Data listing on OpenCity](https://data.opencity.in/dataset/bmrcl-station-wise-ridership-data) identifies BMRCL as the source, says the August 2025 station-wise ridership was received through RTI, and lists separate station-hourly and hourly entry/exit resources. The page could not be opened directly during this audit (HTTP 403), so only its indexed resource description was available.

The dataset curator's [DATA.md data dictionary](https://github.com/Vonter/bmrcl-ridership-hourly/blob/main/DATA.md) says the data came from an RTI and defines station-hourly `Ridership` as passengers boarded at the station during the hour. It separately defines an exits table as passengers deboarded, and a station-pair table as passengers boarded at an origin and alighted at a destination during the hour. It also describes station-pair data for August 1–18, 2025 and station-hourly data for August 1–18 and September 1–30. This documentation appears to match the local file's 48 represented dates, but the local prediction report records only the filename and SHA-256, not the original download URL or official response workbook ID. The underlying BMRCL RTI response was not independently inspected.

Accordingly, the best available semantic evidence is **station boardings/hour**, with a provenance caveat. If the team cannot verify that its local file is the same station-hourly resource described by this dictionary, its strict data-only semantic status remains **unknown** until the original workbook or RTI response is checked.

## 3. Forecast semantics and actual output

### Current serving path

The frontend `runDemandForecast` service posts a CSV and column mapping to `/api/v1/forecasts/run`. FastAPI selects the newest saved model-run directory, loads that artifact through the compatibility checks, validates the uploaded dataset, and calls the existing inference pipeline. Missing or incompatible artifacts return an error; the route does not train a replacement model or fabricate a fallback. The response preserves the source hash, validation and quality-gate status, model run/artifact/schema, run timestamp, forecast measure and scope, series counts, warnings, and up to ten forecast rows. The complete result is written to a local prediction artifact. A successful model execution is separate from data readiness: the saved BMRCL run remains `NEEDS_REVIEW` and ineligible for prototype training and operational use.

The endpoint returns one non-recursive next-hour prediction per usable station/route series. It does not produce a 24-hour XGBoost curve or a validated system aggregate. The frontend's 24-hour scenario curve is generated independently by `generate24HourCycles` and is explicitly synthetic. The planning summary and rule allocator consume that synthetic, compatible scenario; they do not consume station-series XGBoost predictions.

### Saved held-out test metrics

The saved report contains 13,667 test rows for each predictor, with identical coverage and 2,586 zero-actual rows excluded only from MAPE:

| Metric | Hour-of-week baseline | XGBoost |
| --- | ---: | ---: |
| MAE | 43.84 | 36.98 |
| RMSE | 93.17 | 74.02 |
| WAPE | 12.64% | 10.66% |
| MAPE | 18.53% | 21.07% |

XGBoost improves MAE, RMSE, and WAPE on this saved test set, but MAPE is higher by 2.53 percentage points. WAPE divides total absolute error by total actual demand; MAPE averages per-row percentage error for nonzero actuals, giving small-count rows equal weight to large-count rows. The combination is consistent with relatively larger percentage errors on lower-count observations, but the saved artifact does not retain row-level test prediction pairs or grouped metrics needed to identify which stations/hours account for the difference. No causal explanation or new metric is claimed.

The saved report's `evaluation.shared_subset.baseline_metrics` and `xgboost_metrics` labels are reversed relative to the corresponding `baseline_available_rows` and `xgboost_available_rows` blocks; its `difference_xgboost_minus_baseline` agrees with the latter blocks. The current runner code assigns shared metrics in baseline/XGBoost order, and the forecast API reads the available-row blocks after confirming full, identical test coverage. The historical report was left unchanged; consumers should not use its mislabeled shared-subset metric fields.

| Property | What the code/data establish | What they do not establish |
| --- | --- | --- |
| Target | `passenger_count`, a finite non-negative numeric target after validation. Zero is valid. | It is not train occupancy, load factor, a train assignment, or persons currently onboard. |
| Target unit | The project stores passenger counts. The matching external data dictionary calls the station-hourly count passengers boarded during the hour. | The project inference schema itself does not encode a semantic unit beyond the generic name `predicted_passenger_demand`. |
| Entity | `station_id` is required for the station-level experiment; `route_id` is optional and absent in this BMRCL run. | No route, corridor, train, direction, or shared-segment identity is inferred from station names. |
| Time | Source Date + Hour is normalized to UTC with a fixed source offset; this model uses UTC+05:30. Features use local calendar hour. Each station series is forecast one hour after its own latest valid observation. | No IANA timezone identifier is stored in each output row. No explicit `[interval_start, interval_end)` is emitted. The source documentation does not establish whether `Hour=8` means 08:00–08:59 or another boundary convention. |
| Forecast scope | One global XGBoost regressor generates one next-hour target per station/route series. It does not recursively predict a longer horizon. | The model does not produce an aggregate system, route, corridor, trip, or onboard-load prediction. |
| Uncertainty | None. | No prediction interval, standard error, quantile, calibrated confidence, or confidence score is produced. |
| Clipping | Output has `raw_predicted_passenger_demand` and `prediction_was_clipped`; negative raw regression values are clipped to zero for the nonnegative output. | A clipped zero is not a measured zero or a guarantee of zero boardings. |
| Quality | Run summary contains overall validation status, counts, warnings, coverage, unknown categories, and skipped series. | Quality/coverage is not attached per prediction row or per station. |

The saved model report (run `run_20261128T124857Z_e393a3ec`) records 92,280 rows read, 87,672 accepted, 4,608 rejected for missing passenger counts, 79 station series, 77.79% observed-span coverage, 16,582 accepted records flagged by the then-current global validator, and `NEEDS_REVIEW`. That historical report predates the current station-aware inference validation and contains no `quality_gate` field; it must not be presented as approval under the current prototype-training gate. A later inference artifact (run `prediction_20261219T162452Z_9b758189`, same source SHA-256) discovered 80 series, predicted 79, skipped one, and clipped 26 negative outputs. Its current station-aware review flagged 884 observations; the legacy 16,582 count remains visible for comparison. These are artifacts of particular runs, not guarantees for future input.

The CSV contains `predicted_timestamp`, but the pipeline sets it to `latest accepted timestamp + 1 hour`. This is a one-hour target point from the feature builder. A planning adapter must not describe it as a fully specified service interval until interval-boundary semantics are approved.

## 4. Aggregation options

| Candidate quantity | Input required | Current dataset support | Current model support | Defensible train-capacity requirement now? |
| --- | --- | --- | --- | --- |
| Station-level hourly boardings | Station identity, aligned hourly count, verified count definition | Yes, subject to source provenance. | Yes: station-level next-hour value. | **No.** Boardings at one station/hour are flow through a gate/station, not the number simultaneously aboard or the load carried by one train. |
| Route-level hourly boardings | Verified route for each station or station-to-line mapping; aligned station forecasts; agreed treatment of transfers/interchanges | No route field or mapping in the imported CSV; `route_id` is null. | No route aggregate. | **No** for train capacity. Even a valid route boarding sum is throughput, not peak segment load. |
| System-level hourly boardings | Complete, non-overlapping coverage of every station for the same exact interval; consistent definition; identity mapping; explicit aggregation | Counts can be summed as boarding events only if every contributing station/hour is present and the source series are disjoint. Current data have gaps and one skipped inference series. | Individual station forecasts only. A sum could be calculated externally, but the model does not supply or validate it. | **No** for train capacity. It could estimate system boarding-event volume for that hour after completeness/alignment checks, but not onboard or train-specific load. Do not sum incomplete rows and call the result total demand. |
| Corridor/shared-segment flow | Ordered network topology, station-to-line mapping, direction, origin-destination or entry/exit flows, transfer rules, time alignment, and segment assignment | Not in station-hourly input. Separate station-pair data exists in the source collection for some dates, but is not imported here and does not by itself assign people to a train or exact segment occupancy. | No OD or corridor output. | **Not yet.** It may support a model after topology and time/transfer assumptions are defined and validated. |
| Train-trip demand | Timetable/trip identifiers, train schedules, passenger-to-trip assignment, boarding/alighting timing | Not present. | Not produced. | **No.** |
| Passenger onboard load | Actual train/segment occupancy or a validated flow reconstruction from OD, route, headway, running time, direction, transfer and train assignment data | Not present. | Not produced. | **No.** This is the quantity closest to comparing demand with train carrying capacity. |

Summing station boarding counts does not automatically mean unique passengers: a person may generate more than one boarding event in a broader time window, including transfers or separate journeys. More importantly, a boarding count measures events at a location and time, while train capacity is a concurrent load on a train or segment. Those units are not interchangeable.

## 5. Planning-window options

| Window | Compatibility | Missing inputs / implications |
| --- | --- | --- |
| 15 minutes | Not supported by the present 60-minute observations or model target. | Requires 15-minute source records and a model trained/evaluated at that resolution. Dividing hourly totals by four would invent intra-hour distribution. |
| 30 minutes | Not supported by the present 60-minute observations or model target. | Same issue; requires true 30-minute labels or an explicitly validated temporal disaggregation model. |
| 60 minutes | The only window compatible with the source cadence and the one-step inference horizon. | Source hour boundary convention still needs confirmation. It remains a station boarding-flow count, not load. Dataset gaps mean aggregate coverage must be computed for the exact target timestamp. |
| Peak period | Not directly supported as a single forecast. | Requires an approved peak-period definition (start/end and weekday/holiday policy) and forecasts covering all subperiods. Summing station-hour values describes boardings over the peak window, not peak simultaneous occupancy. |
| Train service cycle / route trip | Not supported. | Requires route, trip schedule, headway, run/turnaround time, direction, dwell, and passenger-to-trip/segment assignment. |

**Conclusion:** use 60 minutes as the forecast interval in a future adapter because it matches the available data cadence, but do not treat that as approval for train-capacity conversion. First confirm exact interval labeling from the original BMRCL workbook and choose a compatible passenger-load measure.

## 6. Review of the Task 18 formula

The current prototype calculation is:

```text
effective capacity = floor(nominal passenger capacity × target load factor × service cycles per train per window)
theoretical train equivalents = ceil(comparable passenger load ÷ effective capacity)
```

### When it is mathematically coherent

- The numerator is a **load/throughput quantity that one train can serve during the same defined window**.
- The denominator is capacity in the same passenger and time units.
- `service cycles per train per window` is known, attainable, and counts capacity-bearing trips relevant to the same route/direction/segment and demand window.
- Nominal capacity and target load factor apply to the train configuration being planned.

Under those conditions, `ceil` avoids rounding down a fractional capacity-equivalent. The `floor` on effective capacity is conservative for fractional passenger capacity, though it can push a result up by one train near a boundary. A positive demand with effective capacity rounded to zero must be blocked. Zero demand yields zero deployment equivalents, while standby remains a separately configured policy target.

### Current incompatibilities and limits

- BMRCL target is station boardings per hour according to the best available source dictionary; the denominator is capacity over train service cycles. The numerator is not currently comparable to the denominator.
- `serviceCyclesPerTrainPerWindow` is a configurable input, not an observed or timetable-backed value. It can change the calculated requirement materially.
- The current planner's nominal capacity is a depot/configuration value, while each `TrainSet` also has `passengerCapacity`. The prototype demo fleet uses 1,000 for each train, but these are synthetic values, not verified vehicle capacity. A future heterogeneous fleet calculation must use traceable per-train capacity or explicitly state a homogeneous-fleet assumption.
- A train's repeated trips affect passenger throughput, not instantaneous simultaneous fleet occupancy in a simple one-to-one way. A train-equivalent count is not necessarily the physical number of trainsets needed without cycle time, turnaround, headway, direction and service schedule constraints.
- A capacity quotient omits route compatibility, segment bottlenecks, headway/minimum service, terminal capacity, operating restrictions, uncertainty margin and service disruption scenarios.

Therefore the result should be presented as a **theoretical capacity-equivalent under named assumptions**, not an actual fleet induction or dispatch decision. The Task 18 service appropriately blocks hourly station/route/system entries unless the caller labels the input `PASSENGERS_PER_TRAIN_LOAD_WINDOW`; the current ML output does not qualify for that label.

## 7. Proposed forecast-to-planner interface

This is a proposal, not an existing API. It makes unsupported and absent metadata explicit instead of filling it in. Transport could be JSON from the Python service to a TypeScript adapter later; no such endpoint currently exists.

### Proposed TypeScript contract

```ts
type ForecastQuality = 'VALID' | 'NEEDS_REVIEW' | 'INVALID' | 'UNKNOWN';
type DemandMeasure =
  | 'STATION_BOARDINGS_PER_INTERVAL'
  | 'STATION_ALIGHTINGS_PER_INTERVAL'
  | 'ROUTE_BOARDINGS_PER_INTERVAL'
  | 'SYSTEM_BOARDINGS_PER_INTERVAL'
  | 'PASSENGERS_PER_TRAIN_LOAD_WINDOW'
  | 'UNKNOWN';

interface ForecastInterval {
  startUtc: string;          // ISO 8601 instant; required for planner use
  endUtc: string;            // exclusive; start < end
  localTimeZone: string;     // IANA name, e.g. Asia/Kolkata
  utcOffsetMinutes: number;  // retained for reproducibility
}

interface ForecastObservation {
  forecastRunId: string;
  modelId: string;
  modelVersion: string;
  featureSchemaVersion: string;
  sourceDataset: {
    datasetId: string;
    name: string;
    sha256: string;
    sourceOrganization?: string;
    sourceUri?: string;
    geography: string;
  };
  entity: {
    type: 'STATION' | 'ROUTE' | 'SYSTEM' | 'CORRIDOR' | 'TRAIN_TRIP';
    id: string;
    stationId?: string;
    routeId?: string;
  };
  forecastTimestampUtc: string;
  interval: ForecastInterval;
  predictedValue: number;
  demandMeasure: DemandMeasure;
  unit: 'PASSENGER_BOARDING_EVENTS' | 'PASSENGERS' | 'UNKNOWN';
  quality: ForecastQuality;
  coveragePercent?: number;
  uncertainty?: {
    lower?: number;
    upper?: number;
    level?: number;
    method?: string;
  };
  predictionPostprocessing: {
    rawValue?: number;
    wasClippedToZero: boolean;
  };
  warnings: string[];
}
```

**Required to identify a forecast:** run/model/schema identity, dataset identity/checksum, geography, entity type/ID, timestamp, interval, timezone/offset, value, measure/unit, quality, clipping status, and warnings. `sourceUri` and source organization are optional only where unavailable; the source should then be marked unknown rather than guessed. Forecast uncertainty and coverage are optional in the contract because the current model does not emit uncertainty and its quality coverage is global, not per prediction.

**Required to calculate a train-equivalent:** all forecast identity fields plus a measure explicitly compatible with the planning window. For the current planner, that means a validated `PASSENGERS_PER_TRAIN_LOAD_WINDOW` demand value. A `STATION_BOARDINGS_PER_INTERVAL` value cannot be silently cast to this type. Planner assumptions (per-train capacity, load factor, cycle count if justified, standby target) and the operating period/fleet are a separate explicit request.

### Mapping from the current inference outputs

| Proposed field | Current source | Status |
| --- | --- | --- |
| `forecastRunId` | `summary.json.prediction_run_id` | Present in run summary, not in prediction CSV rows. |
| `modelId` / `modelVersion` | Model run ID, artifact filename, and schema version in run summary | Partially available. There is no stable registered model ID/version; use run ID plus artifact/checksum when the artifact hash is added. |
| `featureSchemaVersion` | `summary.json.model.feature_schema_version` | Present in summary (`v1`). |
| Dataset ID / source | `summary.json.input.source_filename`, SHA-256 and mapping | Filename/checksum present; durable dataset ID, source URI and verified provider provenance absent. |
| Entity | Prediction row station ID; route ID is blank/null for this dataset | Station present; route unavailable. Do not derive route from station name. |
| Forecast timestamp | `predicted_timestamp` | Present as normalized UTC point. |
| Interval start/end | Not emitted | Missing. Sampling interval is 60 minutes in summary, but explicit boundaries and label convention are absent. |
| Local timezone | `timezone_offset_minutes: 330` | Fixed offset present in summary; IANA timezone name is not stored in each prediction. |
| Predicted value | `predicted_passenger_demand` and raw value | Present as passenger-count regression output. Data dictionary supports interpreting it as station boardings/hour only when source identity is verified. |
| Measure/unit | No machine-readable field in prediction row or summary | Missing; generic `passenger_demand` wording is insufficient for a safe adapter. |
| Quality/coverage | Validation status/warnings/coverage in summary | Present at dataset/run level, not per station prediction. |
| Uncertainty | None | Missing; must remain absent, not fabricated. |
| Clipping | Raw value and `prediction_was_clipped` in each CSV row; clip count in summary | Present. Preserve both fields and warning. |
| Station completeness | Series predicted/skipped and skip reasons in summary | Aggregate run counts present; exact per-series failures can be mapped from skipped rows. |

The older `ForecastResponse` schema in `ml/src/metroinduct_ml/api/schemas.py` declares `station_forecasts` and `aggregate_predicted_demand`, but the current `/api/v1/forecasts/run` endpoint returns `ForecastRunResponse`. It does not return a validated aggregate; `aggregate_predicted_demand` must not be treated as implemented or semantically validated.

## 8. Data-quality and planning guardrails

Use explicit record outcomes and retain their reason codes. These are proposed policy guardrails; thresholds such as allowed staleness or minimum coverage need project approval.

| Condition | Forecast record handling | Capacity-planning handling |
| --- | --- | --- |
| Valid finite nonnegative value, known entity, aligned interval, known measure, acceptable quality | Accept. | Accept only if measure is capacity-compatible and assumptions are complete. |
| Missing forecast / skipped series | Reject that forecast record with skip reason. | Exclude it. An aggregate is incomplete unless an approved coverage policy proves otherwise. |
| NaN, infinity, malformed timestamp, end ≤ start, or invalid timezone | Reject with field-specific reason. | Exclude. Never coerce invalid values into zero. |
| Negative raw prediction, clipped value zero | Accept the preserved prediction for model diagnostics with `CLIPPED_NEGATIVE_TO_ZERO` warning. | Exclude from capacity calculation by default or require an explicit approved policy; clipped zero is not an observed zero. |
| Dataset quality `NEEDS_REVIEW`, low coverage, or suspicious accepted records | Accept with warning for analysis; keep source validation status and counts. | Exclude from aggregate planning until a project-approved quality threshold and completeness policy are met. The current run is 77.79% coverage and `NEEDS_REVIEW`. |
| Missing/unknown station identity | Reject station-level forecast. | Exclude; do not map or guess identity. |
| Missing/uncertain route identity | Accept as station-only if station identity is valid, with `ROUTE_UNKNOWN`. | Exclude from route/corridor planning. Do not infer route from station names. |
| Unknown/ambiguous demand measure | Accept for display with warning if value and timestamp are valid. | Reject/exclude from train-capacity calculations. |
| Stale forecast | Preserve for audit, mark `STALE` using a configured age rule relative to planning time. | Exclude until refreshed; age threshold requires approval. |
| Duplicate model/entity/interval forecast | Retain records for audit with duplicate reason. | Reject ambiguous duplicate input; do not sum duplicate predictions. Select one only under an explicit version/run policy. |
| Missing nominal/per-train capacity, load-factor or required service assumptions | Forecast itself can remain accepted. | Block calculation; return `MISSING_CAPACITY_ASSUMPTION` and no train-equivalent value. |
| Different station forecast timestamps or partial station coverage | Keep individual records and report alignment/coverage. | Do not label an unaligned/partial sum as a same-window system total. |

At minimum, planner output should preserve source forecast IDs, model and dataset identity, interval, quality, all warning/rejection codes, and the exact configurable assumptions used in the calculation.

## 9. Future AI-agent boundary

A future agent may request the deterministic planner to evaluate a well-typed scenario, explain a computed shortage, compare alternative **approved** assumptions, identify missing metadata, or prepare a human-reviewable proposal. It can summarize the uncertainty and data-quality warnings.

It must not convert station boarding forecasts into onboard load, sum missing/misaligned stations and claim a system total, invent station-to-route mapping, derive fleet availability from prose, select trains outside the eligibility evaluator, alter planner assumptions without authority, override eligibility, or dispatch/induct trains. The agent should call the planner as a tool and explain the returned values, not implement its own capacity quotient.

The deterministic planner remains the source of arithmetic and eligibility evidence. A human depot manager remains responsible for reviewing any prototype proposal. Nothing in this design establishes safety or operational fitness for live railway use.

## 10. Recommended next step and unresolved decisions

1. Verify the local CSV against the original RTI workbook/resource and retain the source URL/document identifier. Confirm that its `Ridership` column is the entry/boarding dataset and confirm whether `Hour` labels the start or end of the hour. The public curator dictionary is useful evidence but not the original RTI response.
2. Keep the current forecasting contract at station-hour boarding-event level. Do not pass these forecasts to Task 18 as `PASSENGERS_PER_TRAIN_LOAD_WINDOW`.
3. Decide whether this project will acquire route, OD, train schedule/headway, and onboard load/occupancy data needed to estimate train/segment demand. If not, the planner can remain a generic foundation and report `BLOCKED` for BMRCL station-flow forecasts.
4. Approve the fleet-capacity source (per-train verified capacity vs homogeneous nominal assumption), target load factor, precise service window, and the meaning/source of service cycles before interpreting a quota as physical fleet size.
5. Only after those definitions are approved, add a typed forecast export/adapter that includes interval boundaries, quality, clipping, provenance, completeness and semantic unit. Then add integration tests that prove invalid or incomplete station forecasts cannot reach the train-equivalent calculation.

### No implementation changes

This report is documentation-only. No ML inference, schema, Task 18 planner, train eligibility, Firebase, dataset, or model artifact was modified. No model was trained and no forecasts were integrated.
