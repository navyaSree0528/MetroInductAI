# Historical demand dataset strategy assessment

Assessment date: 2026-12-07. No model was trained and no experiment was run for this assessment.

## Recommendation

Choose **D: keep separate datasets for exploratory research and demonstration, and document the distinction**. Retain the BMRCL XGBoost run and MTA previous-week baseline as historical research artifacts. Do not describe either as an approved prototype forecast source or use either to produce train-load or operational induction decisions.

The MTA archive is the stronger reproducible source for station-complex entry research: it has an official dataset identity, a preserved archive and manifest, a reproducible canonical hash, and a saved chronological diagnostic. It is still `NEEDS_REVIEW`: the 53,586 missing intervals are unresolved, the saved anomaly total is from a legacy global method, and the existing XGBoost feature pipeline uses a fixed UTC offset that is unsuitable for New York daylight-saving transitions without a DST-aware feature path. BMRCL is geographically closer to the project's Indian metro context, but its original CSV is absent and its provenance cannot currently be independently reproduced.

This recommendation allows analysis of station-entry data as station-entry data. Neither dataset measures passengers onboard individual trains. No forecast derived from either dataset is suitable as a direct train-load input.

## Dataset comparison

| Property | BMRCL Bengaluru | MTA New York |
|---|---|---|
| Source identity | The experiment input is named `station-hourly.csv` and labeled as Bengaluru BMRCL proxy data in project records. The saved report contains a SHA-256, but no source URL, acquisition record, or license. | Official MTA / New York State Open Data dataset, ID `wujg-7c2s`. The source describes hourly station-complex ridership. |
| Measurement and scope | Station-level `Ridership`, by date, hour, and station; not onboard train load. No route column in the experiment. | Subway station-complex entries aggregated across fare classes; transfers were excluded as a subset. Not onboard train load. |
| Period and size | 2025-08-01 to 2025-09-30; 92,280 rows read, 87,672 accepted, 4,608 rejected; 79 stations. | 2024-01-01 through 2024-08-31 local time; 2,428,757 aggregated rows, 424 station complexes, 0 duplicate station-hour keys, 0 rejected records in the preserved archive. |
| Time handling | Fixed UTC+05:30; fits the Bengaluru period, with no DST transition. | `America/New_York`; preserved timezone map handles spring DST and distinct UTC instants. No autumn repeated hour falls inside this archive period. |
| Missingness | 25,032 intervals within observed spans; 77.79% coverage. | 53,586 intervals within observed spans; 97.84% coverage. Missingness is concentrated on weekends and overnight hours, so observed-only scores may underrepresent those periods. |
| Anomalies | Saved experiment report flags 16,582 accepted observations as suspicious. The run report does not preserve enough validation detail to independently reproduce the station-aware thresholds and row-level flags. | The baseline report records 637,785 suspicious observations from a legacy global method applied monthly. There is no preserved station-aware MTA anomaly evaluation; 637,785 must not be described as a station-aware finding. |
| Reproducibility | Original CSV is not in the repository. The run records `station-hourly.csv` and SHA-256 `d896abde8461752a9f674c045ea3fcbf0ff7c4964e35c7dd3203501c082d584d`; without a matching file, input, provenance, and validation cannot be independently reproduced. | Archive and manifest are present under `ml/data/mta_jan_aug_2024_reacquired_20261206/`. Canonical hash matches the earlier experiment: `cdb853fcb3f486bd37819a2c98f956a8254b16dab1dc1dfc61554bdc9cc4f7b4`. Reacquired archive/API response hashes differ from the earlier report's container/response hashes, while canonical data matches. |
| Source/reuse conditions | Not recorded in the experiment artifact; must be recovered from the original provider or teammate. | NY Open Data metadata says dataset license unspecified; preserve MTA attribution and follow the current [Open NY Terms of Use](https://data.ny.gov/dataset/OPEN-NY-Terms-Of-Use/77gx-ii52). |

The official [MTA ridership dataset](https://data.ny.gov/Transportation/MTA-Subway-Hourly-Ridership-2020-2024/wujg-7c2s), [2024 schedules](https://data.ny.gov/Transportation/MTA-Subway-Schedules-2024/ebrw-j62c), and [station-complex reference](https://data.ny.gov/Transportation/MTA-Subway-Stations-and-Complexes/5f5g-n3cz) are different sources with different semantics. The station reference is marked current, not a verified 2024 snapshot. The [service-alert dataset](https://data.ny.gov/Transportation/MTA-Service-Alerts-Beginning-April-2020/7kct-peq7) records alert publication time and affected routes; it does not establish an hourly closure for a particular station complex.

## Existing experiments

### BMRCL XGBoost run

The saved model is a single global XGBoost regressor (feature schema v1), evaluated on a timestamp-grouped chronological split. Validation and test each have 173 unique timestamps and 13,667 rows. The reported one-hour-ahead test set spans local 2025-09-23 through 2025-09-30. This is rolling one-step evaluation, not a 24-hour or recursive forecast. The model reached the configured 500-round cap with best iteration 499; early stopping did not trigger, and convergence was not established.

| Test metric | Hour-of-week baseline | XGBoost |
|---|---:|---:|
| MAE | 43.84 | 36.98 |
| RMSE | 93.17 | 74.02 |
| WAPE | 12.64% | 10.66% |
| MAPE | 18.53% | 21.07% |

Both predictors covered all 13,667 test rows. MAPE excluded 2,586 zero-demand targets. XGBoost improves MAE, RMSE, and WAPE in this run but has worse MAPE. These are saved experiment results, not independently reproducible here because the source CSV is absent. They do not establish Hyderabad Metro performance or suitability for train-load prediction.

The saved inference run is one next-hour prediction per series. It retained the `NEEDS_REVIEW` status, skipped one series with no valid history, and clipped 26 negative model outputs to zero while preserving a clipping count. It is not an operationally validated forecast service.

### MTA previous-week baseline

The saved diagnostic predicts from the same complex's observation at the same local weekday/hour seven local calendar days earlier. It has fixed local-date partitions and requires the reference instant to precede the target. Missing targets are not generated; missing references are excluded and counted. The reacquired archive's baseline verification reports the same canonical hash and test results as the saved report.

| Test result, 2024-07-01 through 2024-08-31 | Value |
|---|---:|
| Target observations | 614,122 |
| Scored forecasts | 607,496 (98.92% reference coverage) |
| Excluded forecasts | 6,626 |
| MAE | 42.02 station-entry count units |
| RMSE | 174.83 station-entry count units |
| WAPE | 13.53% |
| MAPE | 40.76% |

These values must **not** be compared numerically with BMRCL's values: geography, station definitions, count scale, source processing, and evaluation method differ. MAPE can also be sensitive to small actual counts. The MTA dataset had no explicit zero-valued aggregated observations in the saved archive report; this does not make absent rows zero.

## Validation, quality gate, and training policy

The current validator preserves rejected rows and flags. Its station-aware method fits station/route and local-hour-of-week Tukey/MAD thresholds, marks insufficient station history instead of pooling with a global threshold, retains missing intervals as `UNKNOWN_UNRESOLVED`, and reports validation scope and threshold identifiers. Those properties apply when this validator is used; the saved MTA baseline audit did not produce station-aware MTA row flags.

The quality gate is a separate classification from parsing validity:

- Exploratory eligibility requires at least one accepted observation.
- Baseline eligibility requires at least 1,000 accepted rows, rejected rate no greater than 5%, expected-period metadata, and coverage meeting the configured threshold (80% by default). It can be true while the overall status is `NEEDS_REVIEW`; it does not require zero missing or suspicious observations.
- Prototype-training eligibility additionally requires at least 90% coverage, at least 56 days, at least 1,344 accepted observations per station, zero within-span missing intervals, no insufficient station history, and no station-aware suspicious flags. The per-station row-count check does not itself prove eight contiguous weeks of coverage.
- Operational use is hard-coded false.

For BMRCL, 77.79% is below the 80% baseline coverage threshold, so baseline eligibility is false. Its 5.00% rejected-row rate is at the configured maximum, but that does not override the coverage failure. Prototype eligibility is also false due to coverage, 25,032 gaps, and flagged observations.

For MTA, the saved custom diagnostic marks prototype and operational use false. Its observed-span coverage exceeds 80% and 90%, but 53,586 unresolved intervals prevent prototype eligibility under the current rules. The generic quality gate has not been run against a MTA `DatasetValidationReport`; a source-aware conversion and station-aware anomaly report would be required before that comparison.

**Training enforcement:** `experiments.runner.run_experiment()` now evaluates the quality gate before feature generation or model fitting. It proceeds only when the gate reports `QUALITY_CHECKS_PASSED`, `prototype_training_eligible` is explicitly `true`, and the reasons list is empty. Missing or malformed eligibility metadata fails closed. The saved BMRCL model predates this safeguard and was trained while its dataset report said `NEEDS_REVIEW`; it is historical research evidence, not a gate-approved prototype. No model was trained as part of this enforcement change.

## Scientific risks and mitigations

1. **Observed-only selection bias:** gaps cluster on weekends and overnight periods in MTA. Training/evaluation on available targets estimates performance conditional on an observed record, not performance over all station-hours. Report coverage by station, local hour, and weekday/weekend alongside scores; do not fill gaps.
2. **No-service versus no-record ambiguity:** neither dataset establishes that every absent row means zero. Keep absence as unknown; use only explicit observed targets.
3. **Anomaly sensitivity:** preserve and report flags. A future sensitivity run may train one version retaining flagged training rows and another excluding flagged training rows, while holding the target test set fixed and reporting flagged/unflagged test strata. This is an explicit sensitivity analysis, not data cleaning. Fit thresholds on the training/reference period only to avoid looking at held-out distributions.
4. **MTA DST features:** the MTA baseline handles local calendar lookup with its timezone map. The general feature schema uses a fixed UTC offset, and `lag_168` is an exact 168-hour UTC lookup. Before MTA model research, implement a separately tested DST-aware calendar and local-week reference/lag policy; do not use a fixed `-05:00` offset for the full period.
5. **Short BMRCL period and unavailable source:** 61 days is inadequate evidence for annual seasonality and cannot support repeated seasonal validation. Recover the exact CSV and authoritative source/license metadata before any new experiment.
6. **Demand semantics:** station entries cannot be converted to onboard occupancy without a validated passenger-flow/route assignment and load profile. No such conversion exists in this repository.

## Required data for an eventual prototype

Acquire a traceable dataset with hourly or finer passenger-demand observations, stable station and timestamp identifiers, explicit missing-versus-zero semantics, documented timezone/DST behavior, reliable coverage across enough contiguous periods for chronological train/validation/test evaluation, documented measurement definition and source/license terms, and preferably geography relevant to the intended metro. If the forecast is intended to size train loads, it additionally needs validated onboard/load or passenger-flow semantics; station entries alone are insufficient.

## Recommended next tasks

1. **Recover BMRCL source provenance.** Obtain the original CSV and provider documentation/license; verify its hash against the saved experiment. If it cannot be recovered, preserve its run/model as historical, non-reproducible evidence.
2. **Prepare an isolated MTA research preflight (not training).** Quantify target availability by station, hour and weekday/weekend; apply and report station-aware anomaly/insufficient-history findings without changing the preserved baseline audit; implement and test DST-aware calendar and local-week features; keep missingness unresolved.
3. **Reassess prototype eligibility against the unchanged gate.** Do not train a prototype until the source, validation, missingness, anomaly sensitivity, split design, and project gate all support it. Never connect station-level forecasts directly to allocation.

## Readiness conclusion

| Use | BMRCL | MTA |
|---|---|---|
| Exploratory description | Historical results exist; source file/provenance needs recovery for reproduction. | Suitable for traceable exploratory station-entry analysis with unresolved gaps disclosed. |
| Baseline diagnostic | Saved baseline metrics exist; not reproducible without the CSV. | Completed and reproducible from the restored archive; still diagnostic and subject to observed-target bias. |
| Prototype model | Not approved by the current gate; prior saved XGBoost run is historical research only. | Not approved by the current gate; gaps, absent station-aware anomaly analysis, and DST feature work remain. |
| Operational demand input | No. | No. |
