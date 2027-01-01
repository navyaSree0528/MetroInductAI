# Dataset 08 — Hyderabad MMTS maintenance and inspection schema proposal

## Status

Schema proposal only. No genuine MMTS maintenance or inspection records were found in the repository. Do not populate this dataset from synthetic app fields or uploaded demo files.

Use an append-only event model with explicit source snapshots. A current status can be derived for display, but event history must preserve source values and not be overwritten by a new status.

## Proposed event table

Proposed file: `mmts_maintenance_events.csv`.

| Field | Required? | Definition / validation |
|---|---:|---|
| `source_system` | Yes | Must identify Hyderabad MMTS/SCR per source. Reject HMRL, generic railway and demo records from the MMTS dataset. |
| `source_snapshot_id` | Yes | Identifies exact publication/export revision. |
| `maintenance_event_id` | Yes when source provides one | Preserve source event/work-order ID. If none exists, any project-generated row key must be explicitly labeled as an extraction key, not a railway ID. |
| `trainset_id` | Yes for train-specific record | Source-defined stable asset ID linked to Dataset 06. Do not use a service train number as a rake ID. |
| `rake_number_as_source` | Conditional | Exact printed rake identifier if available; preserve spelling/format and separately map to stable ID. |
| `depot_id` | Conditional | Source-defined facility ID linked to Dataset 07 when the record identifies a depot/facility. Do not infer from train assignment or nearby station. |
| `maintenance_type_as_source` | Yes | Exact source-defined type (inspection/repair/overhaul/preventive/corrective/etc.). Do not invent controlled operational categories from free text. |
| `component_as_source` | Optional | Source component code/name as printed. Preserve unresolved labels. |
| `inspection_date` | Optional | Date/time specifically identified as inspection occurrence; do not substitute a due/scheduled date. |
| `maintenance_start_date` | Optional | Actual start time if source identifies it; keep separate from scheduled time. |
| `maintenance_completion_date` | Optional | Completion evidence only; never copy from due date or planned date. |
| `scheduled_date`, `due_date`, `next_due_date` | Optional | Keep each source field distinct. A due date is not proof of work performed. |
| `odometer_reading` | Optional | Source value, plus explicit unit (e.g. km only if source says so); no interpolation or inferred reading. |
| `failure_description_as_source` | Optional | Preserve source wording; do not diagnose failure from maintenance status alone. |
| `repair_action_as_source` | Optional | Preserve recorded action and completion evidence; blank does not mean no repair. |
| `inspection_result_as_source` | Optional | Exact result/status. Keep observations, pass/fail and sign-off distinct if source distinguishes them. |
| `status_as_source` | Yes | Source status token as printed/stored. A separate versioned crosswalk may map it to an app label after review. |
| `recorded_at` | Yes | When the record was created/entered by the source; distinct from event date. |
| `effective_from`, `effective_to` | Optional | Validity period of a status or instruction, not automatically the event date. |
| `source_reference` | Yes | Official URL/document ID, page/table, work-order ID or authorized record locator. |
| `source_document_date` | Yes | Publication/export date, distinct from event and effective dates. |
| `data_provenance` | Yes | `OFFICIAL_SOURCE`, `OFFICIAL_HISTORICAL_SOURCE`, `AUTHORIZED_IMPORT`, `SECONDARY`, `USER_PROVIDED`, `SYNTHETIC_DEMO`, or `UNKNOWN`. Only authorized MMTS evidence can support genuine Dataset 08 rows. |
| `validation_status` | Yes | `VALID`, `INVALID`, `NEEDS_REVIEW`, `SOURCE_AMBIGUOUS`, with explicit issue/reviewer evidence. A source declaration does not self-verify. |
| `content_sha256` | Yes for file source | Hash of preserved original file/export. |
| `source_row_or_page` | Yes | Trace each row to a source row, page/table, or controlled record key. |

## Optional separate tables

### Inspection records

If inspections have independent IDs/results, use `mmts_inspections.csv`: `inspection_id`, `trainset_id`, `depot_id`, `inspection_type_as_source`, `scheduled_at`, `performed_at`, `result_as_source`, `finding_reference`, `signoff_role_or_identifier` only where releasable, source reference, provenance and validation. Do not equate “scheduled” with “performed.”

### Component replacement and repair lines

If one maintenance order contains multiple components/actions, use `mmts_maintenance_actions.csv` linked by event ID with component, action, removed/installed part identity only if sourced, action timestamp, outcome and evidence reference. Avoid flattening multiple actions into one ambiguous event string.

### Status crosswalk

Use a separately versioned `mmts_maintenance_status_crosswalk.csv` containing source system, exact source status token, app/display mapping (if needed), valid dates, rationale, source authority and reviewer. Preserve the source token in every event; do not assume app statuses `OK`, `DUE`, `OVERDUE`, `IN_PROGRESS` match SCR terminology.

## Validation rules

- Require source-backed trainset identity for train-specific events. If unknown, preserve the source row in a quarantine/review artifact without attaching it to a guessed train.
- Validate date formats and chronology but do not repair order silently. Actual completion must not precede actual start where both are present; source timezone and date-only semantics must be retained.
- Preserve missing versus zero mileage, unknown component, absent repair action and unknown inspection result as distinct states.
- Require provenance, source reference, document date, snapshot identity and row/page locator.
- Validate references to Dataset 06 trainset IDs and Dataset 07 depot IDs only within compatible source/effective snapshots.
- Keep historical and current event snapshots separate. Do not infer a current state from an old event without a source-supported carry-forward rule.
- Keep maintenance/inspection work events distinct from passenger timetable and train assignment records.
- Quarantine secondary, synthetic and user-uploaded records unless the task explicitly concerns those provenance classes; never mix them into verified MMTS events.

## Relationship to existing application contracts

`MmtsMaintenanceEvent` in `src/types/mmtsRailwayData.ts` and the header-only `data/templates/mmts/maintenance_events.csv` are a starting point. `DepotMaintenanceEventRecord` and `DepotInspectionRecord` in `src/types/depotManagement.ts` are generic app structures. They may be mapped from the Dataset 08 schema only after provenance and semantics are reviewed.

Do not project the event table directly onto `TrainSet.maintenanceStatus` as if it were a source record. That field is a current app summary. Derivation requires an approved status crosswalk, temporal rules and evidence for event completion/current validity. The app’s 50,000 km / 42,000 km thresholds remain illustrative and are not part of Dataset 08 source facts.
