# Dataset 03 XGBoost Quality-Gate Root Cause

## Scope and evidence

This audit re-ran the existing CSV validator against `synthetic_station_demand.csv` using `timestamp_local`, `total_station_activity`, `station_id`, `data_provenance`, UTC+05:30 and a one-hour interval. It did not alter Dataset 01/02, source rows, the genuine-data quality gate, or any existing model artifact.

The run accepted 683,904 of 683,904 station-hour rows. Validation status was `VALID`; rejected rows, duplicate keys and missing intervals were all zero; observed-span coverage was 100.00%; station count was 26; insufficient station-history count was zero. The quality gate reports `NEEDS_REVIEW` only because its `suspicious_count` input is the station-aware anomaly union.

## Exact rules and counts

| Flag category | Validation rule | Count | Input field |
|---|---|---:|---|
| Station/hour-of-week Tukey outlier | `STATION_HOUR_OF_WEEK_VALUE_OUTLIER`: value is below Q1 − 1.5×IQR or above Q3 + 1.5×IQR for the matching station, route and local hour-of-week bucket | 3,732 | `passenger_count`, mapped from `total_station_activity` |
| Station/hour-of-week MAD deviation | `STATION_HOUR_OF_WEEK_MAD_DEVIATION`: absolute deviation from bucket median divided by MAD is greater than 3.5; when MAD is zero, any non-median value flags | 9,503 | `passenger_count`, mapped from `total_station_activity` |
| Both rules on the same observation | Overlap of the two rules above | 3,173 | Same field |
| **Station-aware union used by the gate** | Tukey OR MAD; observations are retained, not deleted | **10,062** | Same field |
| Insufficient station/hour-of-week evidence | `INSUFFICIENT_STATION_HISTORY` or `INSUFFICIENT_HOUR_OF_WEEK_HISTORY` | 0 | Evidence sufficiency, not a passenger field |

For comparison, the validator also retained **135,205 legacy global/per-series flags** (240 statistical and 135,118 adjacent-change; categories overlap). Those legacy counters are informational only: the gate's `suspicious_count` is populated from the station-aware union, so they are not the source of the 10,062 gate blocker.

The union is `3,732 + 9,503 − 3,173 = 10,062`. The gate does not add the two category counts as if they were disjoint.

All 26 stations have at least one flag. Counts by station are:

| Station ID | Union | Tukey | MAD | Overlap |
|---|---:|---:|---:|---:|
| MMTS-ST-001 | 497 | 157 | 461 | 121 |
| MMTS-ST-002 | 353 | 142 | 328 | 117 |
| MMTS-ST-003 | 409 | 152 | 394 | 137 |
| MMTS-ST-004 | 366 | 152 | 337 | 123 |
| MMTS-ST-005 | 355 | 143 | 331 | 119 |
| MMTS-ST-006 | 383 | 125 | 360 | 102 |
| MMTS-ST-007 | 367 | 133 | 351 | 117 |
| MMTS-ST-008 | 383 | 165 | 338 | 120 |
| MMTS-ST-009 | 464 | 168 | 440 | 144 |
| MMTS-ST-010 | 311 | 92 | 307 | 88 |
| MMTS-ST-011 | 430 | 157 | 420 | 147 |
| MMTS-ST-012 | 353 | 130 | 338 | 115 |
| MMTS-ST-013 | 337 | 151 | 313 | 127 |
| MMTS-ST-014 | 382 | 146 | 367 | 131 |
| MMTS-ST-015 | 406 | 148 | 380 | 122 |
| MMTS-ST-016 | 326 | 112 | 312 | 98 |
| MMTS-ST-017 | 334 | 113 | 323 | 102 |
| MMTS-ST-018 | 376 | 125 | 370 | 119 |
| MMTS-ST-019 | 376 | 151 | 365 | 140 |
| MMTS-ST-020 | 353 | 130 | 336 | 113 |
| MMTS-ST-021 | 444 | 154 | 423 | 133 |
| MMTS-ST-022 | 482 | 178 | 431 | 127 |
| MMTS-ST-023 | 324 | 118 | 317 | 111 |
| MMTS-ST-024 | 385 | 140 | 369 | 124 |
| MMTS-ST-025 | 344 | 147 | 319 | 122 |
| MMTS-ST-026 | 522 | 203 | 473 | 154 |

## Root cause assessment

These flags are **statistical review signals**, not missing values, invalid references, invalid passenger counts, failed station metadata, or evidence that any particular synthetic record is erroneous. The generated station target is explicitly synthetic and integer-valued. Its hourly means are shaped by configured peaks, weekday/weekend effects and a seasonal multiplier, then fluctuate using a seeded truncated normal approximation to a Poisson count. Natural simulated tails can cross Tukey/MAD fences even when every row is structurally valid.

The station-aware thresholds compare the same station/route/local-hour-of-week observations and do not pool stations. They have adequate evidence here (all stations exceed 336 rows and buckets exceed eight samples), so the finding is not an “insufficient history” fallback. However, the bucket key has weekly hour-of-week, not annual season. The configured annual multiplier can therefore contribute to differences within a bucket across years. The validator does not attribute individual flags to annual variation versus count noise; that finer attribution is not established by the current output.

The quality gate is behaving as coded: `evaluate_dataset_quality_gate` appends a blocking reason whenever `report.suspicious_count` is non-zero, and `prototype_training_eligible` explicitly requires `station_aware_suspicious_count == 0`. The generic gate is designed for evidence-backed demand datasets. It is not a synthetic-data integrity policy. No genuine-data requirement should be relaxed because this synthetic sample has expected stochastic tails.

## Separate synthetic policy and implications

An explicit `SYNTHETIC_PIPELINE_DEVELOPMENT` policy is justified for this dataset only. It checks the generated manifest and SHA-256, exact station registry and row count, all-synthetic provenance, non-negative integer target values, `VALID` CSV validation, zero rejected/duplicate/missing rows, 100% coverage and matching local date bounds. It retains the station-aware flags as diagnostics. It does **not** modify the existing quality gate, and it always records `prototype_training_eligible=false` and operational eligibility as false.

Passing this separate policy permits only an offline synthetic pipeline experiment. Its metrics, if generated, describe the synthetic simulation and shared chronological train/validation/test runner; they are not evidence of actual MMTS accuracy. Future service or operational forecasts still require genuine, provenance-qualified data and the existing genuine-data quality policy.

## Final state

- Genuine-data/prototype gate: `NEEDS_REVIEW`; prototype training remains not eligible.
- Synthetic pipeline integrity policy: `SYNTHETIC_PIPELINE_CHECKS_PASSED` on the full Dataset 03 input; the manifest/hash, registry, row count, provenance, count, coverage, missingness and date-bound checks passed. All 10,062 station-aware flags remain recorded in the validation report.
- Model training was not run after preflight; `model_trained=false`. No synthetic evaluation metrics exist.
- No threshold was lowered, no row was removed, and no Dataset 01/02 file or genuine model artifact was changed.
- No evaluation metric is asserted by this report.
