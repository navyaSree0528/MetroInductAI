# Dataset 09 — Hyderabad MMTS train operations and running schema proposal

## Status

Schema proposal only. No source-backed actual Hyderabad MMTS operations records were found. Do not populate actual fields from the 2021 timetable or generated schedules.

Separate **service-run records** from **stop-event records** and **disruption events**. Preserve both schedule-source identity and observed-operation source identity so the planned baseline can be compared only when service/date/version keys genuinely match.

## A. Service run register

Proposed file: `mmts_service_runs.csv`.

| Field | Required? | Meaning / validation |
|---|---:|---|
| `source_system` | Yes | Must be explicitly Hyderabad MMTS/SCR. Reject HMRL, generic Indian Railways or synthetic sources for genuine MMTS operations. |
| `source_snapshot_id` | Yes | Immutable source report/export/snapshot revision. |
| `operation_record_id` | Yes | Stable source run/record ID. If a project extraction ID is needed because the source has none, mark it as project-assigned and preserve source row locator; do not imply railway issuance. |
| `train_number` | Conditional | Exact service/train number on source, distinct from physical `trainset_id`. |
| `service_date` | Yes | Operating date with source timezone and service-day convention. Preserve overnight/after-midnight semantics. |
| `service_id` | Conditional | Source timetable/run linkage if supplied. Do not derive from a 2021 schedule unless a valid matching service revision is established. |
| `route_id`, `direction_id` | Conditional | Source-defined values or a reviewed crosswalk to Dataset 02/current route version. Historical project route IDs must not be called official. |
| `origin_station_id`, `destination_station_id` | Conditional | Normalized Dataset 01 references only after exact source station code identity resolves; also preserve source code/name. |
| `scheduled_departure`, `actual_departure` | Optional pair | Separate instants with offset/timezone and provenance. Blank actual is missing, not on-time. |
| `scheduled_arrival`, `actual_arrival` | Optional pair | Separate instants for the same run; no inference from adjacent stop events. |
| `departure_delay_minutes`, `arrival_delay_minutes` | Derived conditional | Compute only when schedule/actual timestamps refer to same service, station, date, timezone and version. Define sign convention and rounding. Preserve source-reported delay separately from computed difference. |
| `service_status_as_source` | Yes | Exact status token and source definition, e.g. completed/cancelled/short-terminated only if source supplies it. Do not force an unsupported enum. |
| `cancellation_reason_as_source` | Conditional | Only for an explicitly cancelled service, preserve source reason and reference. Do not infer reason. |
| `diversion_details_as_source` | Conditional | Source route/section/station sequence and duration/effective information when explicitly reported. Preserve planned vs actual path distinction. |
| `trainset_id`, `rake_number_as_source` | Optional | Include only when the operations source links a run to a physical unit; validate against Dataset 06 snapshot. |
| `scheduled_distance_km`, `distance_operated_km` | Optional | Keep separate and require source-defined distance semantics/unit. Do not compute operated distance from unverified Dataset 02 distances. |
| `source_reference`, `source_document_date`, `source_row_or_page` | Yes | Trace the record to report/export row, page, control record or API response. |
| `data_provenance`, `validation_status`, `content_sha256` | Yes | Identify source class, review outcome and preserved file hash. Imported declarations do not independently verify source truth. |

## B. Station stop-event table

Proposed file: `mmts_actual_stop_events.csv`.

Fields: `operation_record_id`, `train_number`, `service_date`, `stop_sequence`, `station_id` (nullable until resolved), source station code/name, `scheduled_arrival`, `actual_arrival`, `scheduled_departure`, `actual_departure`, pass-through/skip event as source-defined, timezone, source-reported delay fields (if any), observation timestamp, source reference/page/row, provenance, validation status and snapshot ID. Keep scheduled/actual timestamps separate, preserve nulls, and require an explicit source definition for absent events, stops, zero-minute dwell or cancellation.

## C. Disruption/cancellation/diversion table

Proposed file: `mmts_service_disruptions.csv`, with source event ID, affected train/service/date, event type/status as source, start/end/recorded timestamps, affected route/stations/sections, cancellation or diversion details, source-reported cause, operational impact and resolution only when supplied, source reference, provenance and validation. A notice about a planned block is not a record that a specific MMTS train was cancelled unless the source says so.

## Validation and calculation rules

- Preserve local source timestamps and timezone; convert to a canonical instant only after DST/timezone semantics are resolved and stored.
- Join actuals to a schedule by service ID/train number, service date, direction, timetable version/effective date, station identity and sequence. If the join is ambiguous, do not calculate delay.
- Define delay as observed timestamp minus the matching scheduled timestamp, with a documented sign convention. Do not call missing actual timestamps zero delay.
- Retain source-reported and computed delay in separate fields; do not silently overwrite source-reported values.
- Verify station IDs using source codes and an approved alias crosswalk. Keep HCTY/HTCY unresolved unless official evidence supports it.
- Require actual service/run source provenance for actual data. Historical schedule, synthetic schedule and demo assignments cannot populate actual observations.
- Maintain original row/page identity, source retrieval time, publication date, effective dates, correction/revision links and SHA-256.
- Keep train number separate from trainset/rake number. Unknown trainset attribution remains null.
- Derive operated distance only from supported route/section path and source-backed distances or explicit source value. Current Dataset 02 section distances are unverified.

## Compatibility with existing application contracts

`RailwayScheduleStop` already holds nullable planned and actual arrival/departure fields, while `MmtsScheduledStop` is only a planned local-time import shape. These contracts can inform field names but do not supply operations data. `RailwayTimetable` has provenance/version/status fields and can represent a reviewed snapshot, but the current validator always sets `canUseForOperationalPlanning: false` and no current MMTS timetable is established. Dataset 09 should remain a distinct append-only operations dataset rather than converting synthetic or historical timetable rows into actual records.
