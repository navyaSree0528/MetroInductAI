# Dataset 03 validation report

## Structural and temporal checks

| Check | Expected | Actual | Result |
|---|---:|---:|---|
| Unique Dataset 01 stations | 26 | 26 | PASS |
| Hours per station, local Asia/Kolkata labels | 26,304 | 26304 | PASS |
| Station-hour records | 683,904 | 683904 | PASS |
| OD records | 315648 | 315648 | PASS |
| Section-load records | 1736064 | 1736064 | PASS |
| Duplicate station-hour keys | 0 | 0 | PASS |
| Duplicate OD/section keys | 0 | 0 | PASS |
| Unknown station / section refs | 0 | 0 | PASS |
| Ambiguous station included in OD pairs | 0 | 0 | PASS |

## Count and capacity checks

- All station counts are non-negative integers; `passengers_in + passengers_out = total_station_activity`.
- All rows carry `data_provenance=SYNTHETIC`; explicit zero values are retained.
- Section loads exceeding the configured assumed capacity are flagged with `overload_flag=true`; the load is not clipped.
- No Dataset 02 section distance is used.
- Statistical summaries and pattern checks are generated from the exported observations; they describe configured simulation behavior only and do not establish real passenger behavior.
- Determinism: station, OD and section CSV hashes are recorded in `dataset_03_summary.json`; the same config/seed yields the same CSV bytes. `generated_at_utc` metadata is intentionally run-specific.

## Statistical checks from generated station-hour data

| Statistic/check | Actual result |
|---|---:|
| Mean simulated station activity / station-hour | 79.443 |
| Minimum / maximum | 0 / 256 |
| P50 / P95 | 60 / 188 |
| Explicit-zero observations | 0.0930% |
| Global Tukey-IQR diagnostic flags (not treated as data errors) | 0 |
| Weekday mean / weekend mean | 85.274 / 64.854 |
| Morning/evening configured peak mean versus overnight mean | 153.323 / 8.404 |
| All simulation pattern assertions | PASS |
| Section loads above configured assumed capacity; explicitly flagged | 0 |
| Monthly mean by month 1–12 (unobserved months in a shorter test config show em dash) | 79.8, 84.3, 87.4, 89.0, 88.0, 84.0, 79.6, 74.6, 71.2, 70.2, 70.9, 74.6 |

Outlier detection is descriptive only: the report records P50/P95/min/max and a global Tukey-IQR diagnostic. Because hour/time patterns are multimodal, those flags are not data-error findings and are not used to remove rows. All values are controlled by simulation parameters.

Overall status: PASS

## Limitation

PASS means the synthetic files satisfy this generator's structural and configured-pattern checks. It does not mean that they are verified historical passenger observations, operationally valid MMTS demand, or suitable evidence of real-world model accuracy.
