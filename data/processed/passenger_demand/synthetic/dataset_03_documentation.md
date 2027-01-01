# Dataset 03 — Synthetic Historical Passenger Demand (Hyderabad MMTS)

## Purpose and provenance

Dataset 03 is a reproducible synthetic scenario dataset for pipeline development, algorithm testing, UI demonstration and controlled simulation. It is **not genuine or verified historical MMTS passenger data**. Every generated table is labelled `SYNTHETIC` and identified as `DATASET_03` / `MMTS_SYNTHETIC_DEMAND_V1`. No passenger counts were sourced from SCR, HMRL, or another railway operator.

Dataset 01 supplies station IDs, names and codes. Dataset 02 supplies project-assigned route IDs and historical 2021 timetable sequence relationships. These inputs establish identifiers and sequence only; they do not establish current service operation, passenger demand, distances, or operational status. Dataset 02 distances are blank/unverified and are not used.

## Coverage and generated outputs

- Local period: `2023-01-01T00:00:00` through `2025-12-31T23:00:00` inclusive, `Asia/Kolkata`, hourly.
- Stations: 26; hourly timestamps per station: 26304.
- Station-hour records: 683904.
- Route-compatible synthetic OD records: 315648.
- Synthetic section-load records: 1736064.
- Configured seed: `20250303`.
- Holiday calendar: no dates configured; no holiday effect applied.

The inclusive 2023–2025 date range includes leap day 2024 and therefore contains 1,096 days / 26,304 hourly timestamps. The request's arithmetic expectation of 26,280 omitted those 24 hours. This implementation retains the full requested date range, records the corrected expected count in the configuration, and generates 683904 station-hour rows rather than dropping a day.

## Table schemas

### `synthetic_station_demand.csv`

One row per station and local hour. `passengers_in` and `passengers_out` are separately simulated non-negative integer counts; `total_station_activity` is their exact sum and is also exported as `passenger_count` for compatibility with the shared station-level XGBoost runner. This target is a simulated station activity measure, **not onboard occupancy, train load, actual ticket sales, or a system-wide observed total**.

### `synthetic_od_demand.csv`

Contains a bounded, configured number of route-order-compatible origin/destination pairs for each route and hour. Counts are generated independently; they are not derived from `passengers_in` or `passengers_out`. Route sequence is historical 2021 evidence, not a current-service claim. Station IDs in `ambiguous_station_ids_excluded_from_od` are excluded from OD pairs; the existing HTCY/HCTY identity/crosswalk question is not resolved by this simulation.

### `synthetic_section_loads.csv`

One row per Dataset 02 section and hour. Loads are independent hypothetical section scenarios; no train assignment or actual service is represented. `assumed_train_capacity_passengers` is a simulation parameter, not an MMTS operating specification. Loads above it are preserved and flagged. No section distance is read or used.

## Simulation method and assumptions

Demand mean varies with configured hour bands (overnight, morning peak, midday, evening peak and late), weekday/weekend factor, annual sinusoidal seasonality and a station profile multiplier. Counts use a seeded truncated normal approximation to a Poisson count with variance equal to the mean. Inbound/outbound split is a configured fluctuating share. These are synthetic design choices, not calibrated passenger behavior.

Profiles are explicitly named `TERMINAL_SEQUENCE_ASSUMPTION`, `MULTI_ROUTE_SEQUENCE_ASSUMPTION` and `INTERMEDIATE_SEQUENCE_ASSUMPTION`. They derive only from endpoints and route membership in historical Dataset 02. They do not assert residential, employment, interchange facility or verified land-use classes. Station-specific base values and all multipliers are in `simulation_parameters.json`.

OD generation selects the configured number of forward pairs from each route's ordered stop list while excluding flagged ambiguous station IDs. Direction means “as listed in the 2021 project sequence”; it is not a current timetable direction. Section loads use Dataset 02 section identifiers and position-based synthetic variation; they do not depend on unverified distances.

## XGBoost pipeline integration

`ml/scripts/train_mmts_synthetic_xgboost.py` is an explicit offline entry point that reuses the existing chronological XGBoost experiment runner, feature generation and metrics. It targets `total_station_activity` per MMTS station-hour, carries dataset version and seed in experiment metadata, and writes to a new run directory. It does not change the existing Hyderabad Metro/HMRL training path, model artifacts, inference endpoint or allocation. No training is run during dataset generation. Synthetic model metrics, if later produced, must be reported as synthetic-only and are not real-world accuracy. Inference/API consumption of these MMTS artifacts is not enabled by this dataset task.

## Validation and reproducibility

See `dataset_03_validation_report.md` and `dataset_03_summary.json` for counts, statistical summaries and SHA-256 values. CSV bytes are deterministic for the same config and seed; `generated_at_utc` in run metadata is intentionally different for each generation. Structural PASS does not establish empirical validity.

## Known limitations

- No verified MMTS hourly passenger observations, OD journeys, onboard loads, capacity specification, holiday calendar, or current route service history were available to calibrate this simulation.
- Dataset 02 is historical and project-assigned, not a verified current MMTS route register. The HTCY/HCTY identity discrepancy remains unresolved and is excluded from generated OD relationships.
- Station-entry/activity targets do not become train-load-window demand by summation. A real planner integration needs verified OD/segment loads, time window and direction semantics, capacity/service data and explicit quality/provenance approval.
- Synthetic demand cannot establish real-world forecast performance or operational readiness.
