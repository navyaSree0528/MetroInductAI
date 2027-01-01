# Dataset 10 — Train Load and Section Occupancy Schema Proposal

## Purpose and evidence rule

This proposal separates three distinct observation grains: train-level onboard load, coach-level occupancy, and section-level passenger load. It is a schema proposal only. No records are created. A row may be labeled observed only when an identified source actually measured or authoritatively reported the stated quantity. Synthetic Dataset 03 values must retain `SYNTHETIC` provenance and must not enter an observed Dataset 10 table.

## Shared fields

All three record types should carry:

| Field | Type | Meaning / validation |
|---|---|---|
| `load_record_id` | string | Stable source record key where supplied; otherwise a deterministic import key that retains original row identity. Never use it to imply the railway assigned an ID. |
| `service_date` | date or null | Local operating date identified by the source. Null if source has no date; do not infer from file retrieval date. |
| `interval_start_local`, `interval_end_local` | local datetime or null | Measurement window, if available. End must be after start. Keep local source value and timezone; do not invent precision. |
| `time_zone` | IANA timezone or null | Preserve source timezone. Only resolve to `Asia/Kolkata` when source context supports it. |
| `measurement_method` | source-defined string | E.g. onboard counting method, survey, manual count, automatic counter, ticketing estimate. Preserve wording; do not map an estimate to direct measurement. |
| `measurement_status` | `OBSERVED` / source-defined status | Distinguish measured, estimated, modeled, and missing according to the source. Unknown source values require review. |
| `passenger_count` | non-negative number or null | Count for the row's explicitly identified grain and interval. Null is missing, never zero. Preserve source precision. |
| `missingness_status` | source-defined string | Required when count can be missing. Keep zero, missing, suppressed, and not collected distinct. |
| `source_reference` | URL/document ID/file name + page/table/row where possible | Exact attributable reference for the value. |
| `source_publisher` | string | Organization that published or supplied the record. |
| `source_snapshot_id` | string | Revision, export, survey, or extraction batch identity where available. |
| `source_document_date` | date or null | Publication/document date, not service date. |
| `source_sha256` | hex string or null | Hash of preserved source bytes where applicable. |
| `data_provenance` | `OBSERVED` / `IMPORTED_UNVERIFIED` / `PROXY` / `SYNTHETIC` | Controlled project classification. `OBSERVED` requires an approved source and measurement definition. |
| `verification_status` | `VERIFIED` / `UNVERIFIED` / `NEEDS_REVIEW` | Project review outcome; importer declarations alone cannot set `VERIFIED`. |
| `validation_status` | `VALID` / `INVALID` / `NEEDS_REVIEW` | Structural/reference validation result; independent of verification. |
| `validation_notes` | string or null | Issues, unresolved mapping, or method caveats without overwriting the source value. |

## A. Train-level onboard load observations

Suggested logical table: `mmts_train_load_observations.csv`.

| Field | Type | Meaning / validation |
|---|---|---|
| `train_number` | string or null | Source-defined train/service number; keep exact source text and preserve leading zeros. |
| `service_id` | string or null | Source service identity if distinct from train number. |
| `trainset_id` | string or null | Source-defined assigned rake/trainset. Required only if source links load to a rake; do not infer from train number. |
| `route_id` | string or null | Source-defined route key, or a separately verified crosswalk. Dataset 02 project IDs are not official source IDs. |
| `direction_id` | string or null | Source-defined direction; do not infer from an undirected pair. |
| `origin_station_id`, `destination_station_id` | string or null | Optional source-linked trip bounds. Preserve source station code/name alongside IDs in raw import/audit. |
| `passenger_count` | number or null | Simultaneous onboard count or source-defined load quantity for this train and interval. Measurement method must make this interpretation explicit. |
| `passenger_capacity` | number or null | Capacity only with `capacity_measure`, source, rake/formation match, and effective date. |
| `capacity_measure` | string or null | Source meaning such as seats, standing+seated capacity, or other published unit; do not assume equivalence. |
| `occupancy_percentage` | number or null | May be calculated only when observed passenger count and compatible verified capacity refer to the same train configuration and interval. Preserve any source-published percentage separately from a derived value. |
| `load_factor` | number or null | Include only if the source defines numerator, denominator, and interpretation. Do not silently treat as occupancy percentage. |

Train-level unique key should include source identity, service date, service/train identifier, direction, and interval (plus source row ID when available). Missing train identity blocks classification as train-level observed data.

## B. Coach-level occupancy observations

Suggested logical table: `mmts_coach_load_observations.csv`.

| Field | Type | Meaning / validation |
|---|---|---|
| `train_number`, `service_id`, `trainset_id` | string/null | Preserve exact source identifiers and their distinct meanings. |
| `coach_id` | string/null | Source-defined coach/vehicle identifier; required for coach-grain observations. Do not generate coach numbers from coach count. |
| `coach_sequence` | integer/null | Source sequence only when supplied and unambiguous. |
| `route_id`, `direction_id` | string/null | Source-defined or reviewed crosswalk values. |
| `passenger_count` | number/null | Coach-level onboard count for the measurement window. |
| `coach_capacity`, `capacity_measure` | number/string null | Source-defined coach-specific capacity and unit; do not divide a train capacity evenly across coaches. |
| `occupancy_percentage` | number/null | Derived only from compatible observed coach count and sourced capacity, with derivation recorded. |
| `measurement_method` | string | Must identify whether count is direct, sampled, estimated, or another source-defined method. |

Coach and train records may coexist for one service but must not be summed together as separate passengers. They are different observation grains and may represent the same riders.

## C. Section-level passenger load observations

Suggested logical table: `mmts_section_load_observations.csv`.

| Field | Type | Meaning / validation |
|---|---|---|
| `section_id` | string/null | Source-defined section key or explicitly reviewed mapping to a Dataset 02 project section. Do not assume timetable-adjacent stops equal an engineering block section. |
| `route_id` | string/null | Source route identity and any project mapping recorded separately. |
| `from_station_id`, `to_station_id` | string/null | Endpoints as defined by source. Preserve original codes/names and unresolved aliases, including HCTY/HTCY, in import evidence. |
| `direction_id` | string/null | Required when the measurement is direction-sensitive; preserve publisher meaning. |
| `train_number`, `service_id`, `trainset_id` | string/null | Optional link to an actual service if source provides it. A route/time aggregate without train linkage remains section-level, not train-level. |
| `passenger_count` | number/null | Source-defined passenger count passing/on the section in the interval. State whether this is a count of people, boardings, sampled load, or another measure. |
| `passenger_capacity` | number/null | Only when applicable and sourced for the relevant operating service; not implied by a generic section observation. |
| `occupancy_percentage`, `load_factor` | number/null | Optional only with source-defined denominator and interval semantics. Do not calculate by comparing an hourly section count with one train's capacity unless matched service and timing are established. |

## Relational and semantic rules

1. Keep train, coach, and section records in separate logical tables or require an explicit `observation_grain` discriminator. Never count the same passenger in multiple grains as additive demand.
2. `passenger_count` has meaning only together with `observation_grain`, measure/method, interval, direction, and relevant identifiers.
3. A source station-entry count is not `TRAIN_ONBOARD_LOAD`. No automatic entries-to-occupancy conversion is permitted.
4. `occupancy_percentage = passenger_count / passenger_capacity × 100` is permissible only if the two quantities have matching entity, configuration, time, and compatible units. Keep source-published and project-derived percentages distinct with `value_origin` and formula version.
5. Preserve raw input values, source row/page identity, original station/route/train labels, and a reviewable crosswalk. Do not normalize ambiguous station aliases silently.
6. Keep historical timetable/route evidence separate from current service and load observations. Dataset 02 project IDs do not become official SCR IDs by reuse.
7. Do not apply Dataset 03's assumed 900 passengers, app's configured 1,000 nominal passengers, comfort factor, or generic trainset assumptions as observed capacity.
8. Genuine observations, imported but unverified sources, proxy sources, and synthetic scenarios must have distinct provenance labels and storage/query filters.

## Compatibility with existing application contracts

`src/types/mmtsRailwayData.ts` already has `MmtsPassengerObservation` measures `SEGMENT_LOAD` and `TRAIN_ONBOARD_LOAD`, and `mmtsRailwayDataImport.ts` requires route/section plus direction for segment load and trainset for onboard load. These are reusable as a common import boundary after extension for measurement method, source identity, and capacity evidence. The current contract does not distinguish coach-grain rows; add a separate type/table rather than overloading `trainsetId`.

The import preview is structural and unverified (`persisted: false`). A later integration should preserve source bytes and row keys, run Dataset 01/02/06/07 cross-reference checks when verified reference snapshots exist, and send unresolved rows to review. It should not make data available to the planner solely because it passed CSV validation.

## Fields requiring new evidence or a source contract

No source-backed rows currently provide these values: actual train/coach passenger counts, service-to-rake assignment, MMTS trainset/coach identity, applicable capacity and its unit, interval and direction semantics, measurement method, current section mapping, load factor denominator, or dates/effective validity. These must be supplied and documented; they must not be backfilled from the synthetic app fleet or timetable alone.
