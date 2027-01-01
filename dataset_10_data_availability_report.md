# Dataset 10 — Data Availability Report

**Project:** RailSync — Hyderabad MMTS Train Induction Planning and Scheduling
**Status:** No genuine Dataset 10 load observations are available in the inspected repository.

## Availability summary

| Requested data | Genuine Hyderabad MMTS rows found? | Available material | Readiness |
|---|---|---|---|
| Train-wise onboard passenger counts | No | Generic application model and derived demo telemetry; no source-backed MMTS records | Blocked pending an authoritative MMTS source and service/train identity |
| Coach-wise occupancy | No | No source-backed coach IDs paired with observed counts or capacities | Blocked pending coach/rake identifiers, measured counts, capacity definitions, and effective dates |
| Section-wise passenger loads | No | Dataset 03 `synthetic_section_loads.csv` (1,736,064 synthetic rows) | Synthetic scenario use only; not Dataset 10 observed loads |
| Peak-hour crowding / load survey | No | No MMTS survey or count report identified | Blocked pending survey or operating records with method and interval definitions |
| Train/coach passenger capacity | No verified MMTS specification found | Dataset 03 assumes 900 passengers for simulation; app `DEFAULT_DEPOT` uses a configured nominal 1,000 and comfort factor 0.85 | Neither value is validated as an MMTS capacity; cannot compute factual occupancy |
| Load factor / utilisation report | No | App demo computes percentages from synthetic/configured inputs; no observed report | Not available as genuine evidence |
| Boarding/alighting linked to train/service | No | Synthetic station activity and independent synthetic OD records only | Not available |

## Existing files relevant to Dataset 10

- Dataset 03 artifacts and documentation:
  - `data/processed/passenger_demand/synthetic/synthetic_station_demand.csv`
  - `data/processed/passenger_demand/synthetic/synthetic_od_demand.csv`
  - `data/processed/passenger_demand/synthetic/synthetic_section_loads.csv`
  - `data/processed/passenger_demand/synthetic/simulation_parameters.json`
  - `data/processed/passenger_demand/synthetic/dataset_03_summary.json`
  - `data/processed/passenger_demand/synthetic/dataset_03_documentation.md`
  - `data/processed/passenger_demand/synthetic/dataset_03_validation_report.md`
- Dataset 02 route/section references:
  - `data/processed/route_sections/mmts_routes_final.csv`
  - `data/processed/route_sections/mmts_route_sections_final.csv`
  - `data/processed/route_sections/dataset_02_documentation.md`
- Import templates and definitions:
  - `data/templates/mmts/passenger_observations.csv` (header only)
  - `data/templates/mmts/DATA_DICTIONARY.md`
  - `data/templates/mmts/SOURCE_INVENTORY.md`
- Relevant application code:
  - `src/types/mmtsRailwayData.ts`
  - `src/services/mmtsRailwayDataImport.ts`
  - `src/services/ticketService.ts`
  - `src/types/index.ts`
  - `src/services/demandRequirementService.ts`
  - `src/services/hyderabadDemandPlanningIntegration.ts`

The source inventory documents no verified MMTS passenger observation source in the repository. This is a repository finding, not a claim that SCR or another authorized custodian has no such records.

## What the synthetic section-load file means

The Dataset 03 file contains one generated row per Dataset 02 route-section sequence and hour across its synthetic period: **66 project section IDs × 26,304 hourly timestamps = 1,736,064 rows**. The generator marks rows `SYNTHETIC` and uses an independent hypothetical load method. It implies no train assignment, actual MMTS service, physical engineering-section equivalence, measured crowding, or actual occupancy. Its `assumed_train_capacity_passengers=900` is a simulation parameter. Values and overload flags describe only that configured simulation.

Dataset 03 station activity is also synthetic and separate. Its OD rows are independently generated, not observed journeys and not derived from station entries/exits. Neither dataset may be relabelled `OBSERVED` or used to claim MMTS ridership or onboard loads.

## Application calculation caveat

`src/services/ticketService.ts` calls its output deterministic demo telemetry. It converts supplied synthetic demand and an optional scenario surge into a ticket-like total, imposes a 300 minimum, apportions it across supplied deployed train IDs with a fixed formula, and computes occupancy using per-train or configured nominal capacity. `TicketBookingTelemetry` and `TrainTicketStatus` contain occupancy-related fields, but those fields describe computed demonstration output, not source observations. The implementation uses generic station names and does not perform ticket-system ingestion or match actual MMTS services to actual rakes. Its displayed capacity and occupancy values must not be used as a factual Dataset 10 record.

The app's `DEFAULT_DEPOT` configured nominal capacity (1,000) and comfort factor (0.85) are planning/demo configuration, not verified MMTS vehicle specifications. Dataset 03's 900 assumed capacity is separate. No inference from either value to actual MMTS coach or trainset capacity is justified.

XGBoost forecasts station/route-series passenger entries for a one-hour horizon; the existing integration explicitly prevents these forecasts from entering train allocation as onboard demand. The synthetic 24-hour planning baseline is a separate hypothetical load-window series. Neither is an observed occupancy dataset.

## Exact records and documentation to request from SCR

Request an authorized, dated extract or written source specification covering the applicable historical/current period, including:

1. **Train/service identity:** train number, service/trip ID, route, direction, service date, stop sequence, and an authoritative relationship from service to assigned trainset/rake when recorded.
2. **Train-level load:** count per train and measurement interval, exact point/segment or trip context, whether the value is simultaneous onboard load, count method, time basis, sampling frequency, treatment of transfers, missing values, and revisions.
3. **Coach-level load (if maintained):** rake/trainset and coach identifiers/order, coach counts, measurement times/locations, counting or estimation method, missingness and suppression codes.
4. **Section load (if maintained):** source section identifiers and endpoints, route and direction semantics, count interval, whether the quantity is actual passengers carried, sampled load, boardings, or another measure, and a documented crosswalk to station/section references.
5. **Capacity basis:** official trainset/coach formation and capacity values, unit/meaning (seated, standing, total, or another defined basis), effective-from/to dates, formation changes, and source references. Do not derive capacity by dividing a rake value among coaches unless SCR documents that rule.
6. **Load factor/crowding definitions:** numerator, denominator, threshold meaning, aggregation period, measurement method, and whether source figures are observed, estimated, or modeled.
7. **Quality/provenance:** source owner, document title/number, publication or extract date, revision, data dictionary, timezone, row keys, code/alias mapping, missing-vs-zero semantics, correction history, and permitted project use/redistribution.

Ask SCR to resolve station/train/section identity mappings explicitly, including the repository's HCTY/HTCY historical discrepancy if those identities occur in the requested records. Do not infer the alias from spelling similarity.

## Recommended integration approach

1. Preserve the received source unchanged and record publisher, date, hash, license/authorization, and data dictionary.
2. Import into separate train-, coach-, or section-grain records according to what the source actually measures. Keep source text and raw row identity.
3. Apply the existing MMTS import boundary only as structural validation; add source-aware checks for service/trainset/coach/section references, units, intervals, direction, capacity effective dates, missingness, and duplicates.
4. Keep validation status separate from source verification. Route uncertain codes, unsupported units, ambiguous time boundaries, and inconsistent capacity relationships to manual review.
5. Only after measurement semantics and identity crosswalks are approved should a distinct load forecast or planning contract be considered. Never convert station entries directly into occupancy, and never compare hourly section throughput to one train capacity unless time/service alignment is established.
6. Keep synthetic Dataset 03 scenarios in a separate namespace/filter and preserve their simulation provenance. Do not overwrite them with imported observations or present them as current MMTS operational performance.

## Final assessment

**Genuine MMTS load-data availability:** Not found in the inspected repository.
**Synthetic section scenarios:** Available, 1,736,064 rows, explicitly synthetic.
**Genuine train/coach/section occupancy:** Not available for integration.
**Train capacity basis:** Unverified.
**Operational forecast/planner use:** Blocked until source-backed load semantics, current service/trainset identity, capacity evidence, and validation/provenance approval are available.
