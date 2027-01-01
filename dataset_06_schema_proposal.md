# Dataset 06 — Hyderabad MMTS trainset/rake schema proposal

## Status and design rule

This is a proposed schema only. No genuine MMTS fleet rows were available in the repository. Keep the dataset empty until a source-authorized, dated MMTS fleet source is obtained. Never seed it from the RailSync demonstration fleet, HMRL, or generic rolling-stock references.

Use separate linked tables so relatively stable vehicle identity/formation is not conflated with changing depot assignment, availability or maintenance events. Preserve source values and units; do not normalize unknown status values into application enums without a documented crosswalk.

## A. Trainset/rake identity register

Proposed file: `mmts_trainsets.csv`

| Field | Required? | Meaning and validation |
|---|---:|---|
| `source_system` | Yes | Must identify Hyderabad MMTS/SCR exactly as the source defines it. HMRL and generic railway records are rejected from this dataset. |
| `source_snapshot_id` | Yes | Stable identifier for the document/export/revision snapshot. |
| `trainset_id` | Yes | Stable source-defined asset identity, if SCR supplies one. Do not create a rake number or use a train service number as a trainset ID. |
| `rake_number` | Conditional | Exact source-defined rake/rake-set identifier. Preserve printed formatting and aliases; no inference from train numbers. |
| `coach_count` | Optional | Positive integer only when explicitly recorded by source. Unknown is null, not zero. |
| `coach_composition` | Optional | Source wording or structured coach sequence. Retain order, vehicle types and source notation; do not assume all formations are identical. |
| `formation_valid_from`, `formation_valid_to` | Optional | Effective period of the cited formation. Validate date ordering; do not treat an undated formation as current. |
| `passenger_capacity` | Conditional | Numeric only with the source’s explicit capacity measure. |
| `capacity_measure` | Required if capacity present | Exact unit/definition (e.g. seats or another source-defined passenger-capacity measure). Do not conflate seating, nominal, standing or crush capacity. |
| `capacity_source_reference` | Required if capacity present | Page/table/record supporting this value. |
| `commissioning_date` | Optional | Only if explicitly sourced; distinguish commissioning from transfer/assignment dates. |
| `source_reference` | Yes | URL/document number/page/table or controlled record locator. |
| `source_document_date` | Yes | Source publication/record date; separate from effective date. |
| `valid_from`, `valid_to` | Yes/nullable | Dataset record effective interval; unknown end remains null with an explicit “open/unknown” interpretation, never inferred. |
| `data_provenance` | Yes | Controlled source class such as `OFFICIAL_SOURCE`, `OFFICIAL_HISTORICAL_SOURCE`, `AUTHORIZED_IMPORT`, `SECONDARY`, `SYNTHETIC_DEMO`, `UNKNOWN`. Dataset 06 production rows must exclude synthetic data. |
| `verification_status` | Yes | `VERIFIED`, `UNVERIFIED`, `NEEDS_REVIEW`, `SOURCE_AMBIGUOUS`, or `INVALID`, with reviewer and evidence reference stored in audit metadata. An imported declaration does not self-verify. |
| `content_sha256` | Yes for file snapshot | Hash of preserved original source file/export. |

## B. Dated depot assignment and availability snapshot

Proposed file: `mmts_trainset_status_snapshots.csv`

| Field | Required? | Meaning and validation |
|---|---:|---|
| `snapshot_id` | Yes | Links to the source snapshot. |
| `trainset_id` | Yes | Must resolve to a trainset in the same or explicitly linked source snapshot. |
| `depot_id` | Conditional | Source-defined depot ID; do not infer from station proximity or current app depot. |
| `depot_name_as_source` | Conditional | Preserve source’s display value. |
| `availability_status_as_source` | Optional | Exact source term, with a separate reviewed crosswalk if application interpretation is needed. Blank means unavailable, not available. |
| `deployment_status_as_source` | Optional | Record only an explicit dated assignment/operating status. Do not infer deployment from a timetable service number. |
| `observed_at` | Yes | Source snapshot timestamp/date, with timezone if an instant. |
| `valid_from`, `valid_to` | Optional | Effective period when stated. |
| `source_reference`, `data_provenance`, `verification_status` | Yes | Evidence, source class and review outcome. |

## C. Maintenance and inspection events

Proposed file: `mmts_maintenance_events.csv`.

| Field | Required? | Meaning and validation |
|---|---:|---|
| `event_id`, `trainset_id` | Yes | Source event ID and referenced asset. A stable source key is required; do not fabricate one and present it as source-defined. |
| `event_type`, `status_as_source` | Yes | Exact source-defined event/status wording. Maintain an optional reviewed crosswalk separately. |
| `recorded_at` | Yes | When source recorded the event. |
| `scheduled_at`, `actual_start_at`, `due_at`, `completed_at`, `next_inspection_at` | Optional | Distinct source fields; due/scheduled dates are not completion evidence. |
| `mileage_km` | Optional | Source value and explicit unit; no interpolation. |
| `source_reference`, `source_document_date`, `data_provenance`, `verification_status` | Yes | Traceable event-level provenance and review. |

## D. Depots and references

Use `mmts_depots.csv` for depot identity only if an official source defines it: `depot_id`, source name, location-as-stated, effective period, source reference, provenance, verification and hash. Stabling capacity/facilities are optional and require explicit evidence. Do not derive capacity from the number of rows assigned in an import.

## Referential and provenance rules

- Asset IDs and depot IDs must be unique within the declared source snapshot; duplicate source values remain visible and fail validation rather than being silently merged.
- Rake number may differ from stable trainset ID; keep both fields and source relationship.
- Event/snapshot rows must reference an existing trainset in the referenced source period. Unknown references are rejected or quarantined for review, not auto-created.
- Formation and capacity values are versioned by effective date. Do not overwrite history with a later formation.
- Unknown is represented by null plus a reason/status. Zero means the source explicitly reports zero.
- Source-defined status strings are preserved verbatim. Any mapping to `TrainAvailabilityStatus` or `TrainMaintenanceStatus` is a separate, reviewed mapping table with source term, target term, evidence, version and reviewer.
- Use separate records for trainset, formation, depot/status snapshot and maintenance events; avoid putting mutable maintenance state only on the identity row.
- Store source file, retrieval timestamp, URL/document ID, publication/effective dates, hash, extraction method, reviewer and row/page locator. A record’s `VERIFIED` value must refer to independent evidence review, not simply the source declaring it verified.

## Relationship to existing project contracts

`data/templates/mmts/trainsets.csv` and `MmtsTrainset` in `src/types/mmtsRailwayData.ts` already provide a smaller import shape: trainset ID, depot, rake formation, coach count, capacity value/measure/source, fitness, maintenance and operational availability, plus source provenance. It can be extended when evidence exists. The template’s fields are not populated data.

The generic app `TrainSet` type is suitable for current prototype decisions but does not replace the source-preserving Dataset 06 register. Its `passengerCapacity` is a required scalar, while the MMTS import contract correctly allows unknown capacity and pairs any provided value with a source-defined measure and reference. Do not coerce unknown MMTS capacity into the app’s 1,000-passenger demo assumption.

## Fields currently unsupported by MMTS evidence

Repository evidence does not support any actual MMTS values for `trainset_id`, `rake_number`, `coach_count`, `coach_composition`, passenger capacity, depot ID/assignment, commissioning date, fitness/certificate status, maintenance state/event, last inspection, next maintenance, availability or deployment. These remain empty/unavailable until authoritative evidence is obtained.
