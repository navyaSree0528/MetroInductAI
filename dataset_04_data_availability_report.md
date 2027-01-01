# Dataset 04 — Data Availability and Readiness Report

## Executive finding

**Dataset 04 genuine Hyderabad MMTS OD passenger records are unavailable in the inspected repository.** The repository contains Dataset 03 synthetic OD scenarios and an empty passenger-observation template, but no identified and verified MMTS journey, UTS/PRS, passenger-survey, boarding/alighting or station-pair count file. No real passenger rows were imported or created during this audit.

## Availability by category

| Category | Repository evidence | Availability finding |
|---|---|---|
| Genuine MMTS OD journeys / station-pair counts | No row-level MMTS passenger file in `data/`; `data/templates/mmts/passenger_observations.csv` has only a header. `data/templates/mmts/SOURCE_INVENTORY.md` records no verified MMTS passenger source. | **Not available locally; unresolved externally.** No publisher, period, measurement definition, permissions or source snapshot established. |
| UTS / PRS records | No MMTS UTS/PRS export, documented API or source snapshot found. | **Not found.** Do not assume all ticket records contain validated origin/destination or distinguish journey count from ticket count. |
| Passenger survey | No MMTS survey instrument, response file, sample design, collection period or consent/reuse terms found. | **Not found.** A survey would be a survey/proxy source until its design and representativeness were assessed, not automatically a census. |
| Boarding/alighting records | No observed MMTS station entry/exit or boarding/alighting rows found. | **Not found.** Such marginals alone would still not identify complete OD pairs. |
| Timetable/route references | Dataset 01/02 and the 2021 SCR timetable supply historical station sequences; the 2019/2021 records are historical schedule evidence. | **Available as historical structure only; no passenger count.** Cannot be used to synthesize or assert a journey matrix. |
| HMRL GTFS | `data/raw/hmrl_gtfs/2026-12-01` has scheduled metro network/service files. | **Separate metro network, not MMTS OD or passenger observations.** GTFS does not contain passenger counts in this snapshot. |
| Dataset 03 OD | `synthetic_od_demand.csv`, documented and tagged `SYNTHETIC`. | **Available only for synthetic development.** Not Dataset 04 and not genuine journey evidence. |
| External MTA data | MTA January–August 2024 station-hourly data and acquisition artifacts under `ml/data`. | **Separate geography and station-level ridership measure, not OD.** Not MMTS demand. |

## Synthetic OD inventory (Dataset 03, not Dataset 04)

- Path: `data/processed/passenger_demand/synthetic/synthetic_od_demand.csv`.
- Rows: **315,648**; **26,304** local hourly timestamps; four project-assigned historical route IDs.
- Pair definitions: **12**, three fixed route-order-compatible pairs per route; each pair is emitted at each timestamp.
- Columns: `timestamp_local`, `timezone`, `route_id`, `direction`, `origin_station_id`, `destination_station_id`, `passenger_journeys_simulated`, `measurement_type`, `data_provenance`, `dataset_id`, `simulation_version`, `random_seed`, `relationship_status`.
- Every row is `SYNTHETIC`, Dataset 03, measure `OD_JOURNEYS_SIMULATED`, with relationship status `HISTORICAL_ROUTE_SEQUENCE_COMPATIBLE; NOT_CURRENT_SERVICE_EVIDENCE`.
- SHA-256: `e68b9b6218664d0e760a832ee81cbc2a7f16b4216217f32c36e87679e8919f26`.
- Counts range from 0 to 203; 2,789 rows are simulated zeros. They are not source-reported no-journey observations.
- The generator selects forward station pairs using Dataset 02's historical station sequence. Pair counts are generated independently of station entries/exits. This does not model measured travel behavior.

### Internal reference validation

Read-only row checks found all synthetic origin/destination IDs in Dataset 01, all route IDs and route `direction` values in Dataset 02, all pairs in forward order in the corresponding historical route sequence, and no same-station pairs, invalid counts or unknown references. `MMTS-ST-019` (standardized `HTCY`, with historical `HCTY` variant) is explicitly excluded from Dataset 03 OD generation. The synthetic OD file has no station-code fields and no distance fields. These are structural consistency results only.

## HCTY / HTCY data handling

Dataset 01 records HITECH CITY / `HTCY` as the standardized identity and preserves `HCTY` as a code variation printed once in the historical 2021 timetable. That does not establish that an arbitrary source's `HCTY` token is a safe alias. Dataset 03 excluded station ID `MMTS-ST-019` from synthetic OD pair construction. For a future Dataset 04 source, keep raw code and canonical station ID separate, record the applied crosswalk/version and evidence, and hold ambiguous mappings for review.

## Source and evidence limitations

- A timetable establishes an advertised schedule/sequence at its dated snapshot, not executed journeys or passenger volumes.
- Dataset 02's four routes are historical and project-assigned; they do not establish complete current MMTS route coverage.
- The 2019 timetable `KMs` values have unresolved station-row semantics and remain unconverted; no pairwise distances are available for Dataset 04 route allocation.
- HMRL network paths cannot substitute for MMTS paths.
- OD endpoint pairs may be compatible with more than one physical route/path. Dataset 04 needs source-reported route assignment or a validated, versioned mapping; candidate paths should not duplicate counts.
- The current Route Analysis OD workflow accepts imported OD journey rows in browser-session state and builds sparse observed matrices. No absence-to-zero fill is used. It does not make Dataset 03 genuine or provide a persistent Dataset 04.
- Source reuse/licensing, personal-data protection, aggregation thresholds and permission for ticket/survey-derived records remain unresolved and must be addressed before acquisition or publication.

## Dependencies to establish Dataset 04

1. Obtain an authorized source from the relevant railway/operator or a documented research survey; record data owner, system, exact reporting scope and legal/reuse basis.
2. Verify whether each source row means an OD journey, a ticket, a passenger, a boarding, or an aggregate count; document transfer and repeat-trip treatment.
3. Establish time coverage, local timezone, bucket boundaries, missing/suppressed versus explicit-zero semantics and duplicate policy.
4. Obtain a station code/name crosswalk for the source snapshot, resolve or preserve aliases including HCTY/HTCY, and link only to a versioned Dataset 01 station master after review.
5. Obtain current verified route/corridor/direction reference evidence if route assignment is needed. Keep it separate from the historical Dataset 02 sequences and leave pairwise distances blank/unverified until official evidence exists.
6. Review privacy, access control, publication and reuse terms. Avoid storing passenger-identifying ticket or journey data if only aggregate OD counts are required.
7. Preflight the candidate file against the proposed Dataset 04 schema and existing ingestion validator, with immutable source hash, rejected-row report and provenance manifest. Keep data isolated from train allocation until compatibility and data quality are approved.

## Recommended next task

**Task 4B — Identify and qualify an authorized MMTS OD source and write a source-specific data dictionary/crosswalk plan.** This should be an acquisition feasibility and schema-mapping task, not synthetic generation. If no authorized source is accessible, document the blocker and keep Dataset 04 explicitly unavailable. Only after a source is provided should a later task implement read-only ingestion/preflight; it must not call Dataset 03 records genuine.

## Final readiness

| Item | Status |
|---|---|
| Dataset 03 synthetic OD structure | Available and structurally compatible with its historical route references |
| Dataset 04 genuine MMTS OD records | **Unavailable / not established** |
| Current route/direction assignment for observed journeys | **Unavailable** |
| HCTY/HTCY source-token crosswalk for future records | **Requires source-specific review** |
| Safe direct use of synthetic OD as genuine demand | **Prohibited** |
| Safe integration into operational forecast/planner | **Blocked pending genuine provenance, measurement semantics, validation and compatible route/load evidence** |
