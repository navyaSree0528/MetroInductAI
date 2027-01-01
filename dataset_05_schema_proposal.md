# Dataset 05 — Train Timetable Schema Proposal

## Purpose and boundary

Dataset 05 should store source-backed **scheduled** MMTS service calls, not actual train movements, dispatch authorization, trainset availability, or passenger demand. Historical and current snapshots must be separate, versioned source imports. HMRL GTFS must remain a distinct system and must never be tagged as Hyderabad MMTS.

The local 2021 source provides train numbers, route-table headings, station codes/order and scheduled clock times, with some Sunday exceptions. It does not establish an effective end date, all operating days, trainset assignment, or current status. Those fields must be represented as unknown/not supplied rather than inferred.

## Recommended normalized files

Use a small import manifest plus one long-form service-stop table. If the repository prefers a single CSV, repeat service-level values on each stop row but keep the same semantics.

### A. Timetable snapshot manifest

| Field | Type / allowed form | Meaning and source rule |
|---|---|---|
| `source_system` | Controlled value, `HYDERABAD_MMTS` | Railway system identity. Reject HMRL, BMRCL and synthetic sources for the MMTS dataset. |
| `snapshot_id` | Stable string | Project-assigned immutable import/version ID; not an SCR identifier. |
| `source_publisher` | String | Publisher as printed/verified (e.g. South Central Railway). |
| `source_title` | String | Exact title or heading, retaining source wording. |
| `source_reference` | URL and/or local relative file/page | Traceable source URL, archive path and page reference. |
| `source_sha256` | 64-character hex or explicit `NOT_RECORDED` | Hash of preserved source bytes where available. Never substitute a hash of a derived CSV for the source hash. |
| `publication_or_snapshot_date` | ISO date or `UNKNOWN` | For 2021 PDF, 2021-10-22 (“as on” date); do not equate automatically with an effective date. |
| `effective_from` / `effective_to` | ISO dates or `UNKNOWN` | Only when source explicitly establishes validity. Open-ended validity is distinct from unknown end date. |
| `provenance_class` | `OFFICIAL_SOURCE_HISTORICAL`, `OFFICIAL_SOURCE_CURRENT`, `UNVERIFIED_IMPORT`, `SYNTHETIC` | Identify the nature of source evidence. Synthetic is not allowed as genuine timetable evidence. |
| `verification_status` | `VERIFIED_SOURCE`, `NEEDS_REVIEW`, `UNVERIFIED` | Status of source and transcription review, not an assertion that trains operated as printed. |
| `imported_at` | ISO-8601 instant | Project processing time, distinct from source dates. |
| `notes` | Text | Unresolved source layout, code aliases, partial service restoration, or other qualifications. |

### B. Service-stop schedule records

Recommended columns:

| Field | Type / allowed form | Meaning and validation |
|---|---|---|
| `snapshot_id` | Foreign key to manifest | Prevents mixing schedules from different dates/source versions. |
| `service_id` | String | Stable key within snapshot; use source train number plus a documented direction/table key if needed. Do not claim it is a permanent service ID. |
| `train_number` | String or `NOT_SUPPLIED` | Preserve the source token exactly. Store as text to retain leading zeros if a future source uses them. |
| `route_id` | Dataset 02 project route ID, explicit source route ID, or `UNMAPPED` | Dataset 02 IDs are project-assigned historical sequence keys, not official IDs. Do not force a match when service stops differ. |
| `direction_id` | Source value, project-defined direction key with documented derivation, or `UNKNOWN` | Separate timetable direction from railway signalling/up/down direction. |
| `origin_station_id`, `destination_station_id` | Dataset 01 station ID or explicit unresolved reference | Derived only from first/last stop of this service’s extracted stop sequence. |
| `stop_sequence` | Positive integer | Source order for the individual train column; no duplicates within a service/snapshot. |
| `station_id` | Dataset 01 station ID or unresolved reference | Must map through a source-backed station crosswalk; retain source name/code separately. |
| `source_station_name`, `source_station_code` | Exact source text | Preserve printed variation such as HCTY vs HTCY; never overwrite it with standardized identity. |
| `arrival_time_source` / `departure_time_source` | Raw source string or `NOT_PRINTED` | Exact printed clock token, e.g. punctuation/spacing preserved for audit. Blank source cell means `NOT_PRINTED`, not midnight or zero. |
| `scheduled_arrival_local` / `scheduled_departure_local` | `HH:MM[:SS]` or `UNKNOWN` | Parsed wall time only when unambiguous. Keep null/unknown distinct from a stop that has no arrival/departure event. |
| `time_zone` | IANA timezone or `UNKNOWN` | Use `Asia/Kolkata` only when source/system context supports the interpretation. Do not manufacture an offset instant from an unqualified historical clock time. |
| `operating_days` | Day set plus certainty/status, or `UNKNOWN` | Explicit source days only. A marked Sunday exclusion means that marked train is not scheduled Sunday; it does not prove a full weekday calendar. |
| `service_date` | ISO date or `NOT_APPLICABLE_TO_RECURRING_SOURCE` | A recurring timetable’s publication date is not a one-day operation date. Do not put 2021-10-22 here merely because the PDF is dated that day. |
| `effective_from`, `effective_to` | ISO date or `UNKNOWN` | Service validity, only if separately documented. |
| `timing_kind` | `SCHEDULED` | The SCR timetable prints scheduled times. Actual times belong in a separate observation dataset with actual provenance. |
| `trainset_id` | Source-backed ID or `NOT_SUPPLIED` | Do not infer a rake from train number. |
| `provenance_class`, `verification_status` | Controlled values | Retain historical/official source distinction and transcription review state per record or via manifest. |
| `source_reference` | URL/path + page/table reference | Trace every row to source page and table/column. |
| `validation_status` | `VALID`, `NEEDS_REVIEW`, `INVALID` | Structural/reference validation; does not establish current operation. |
| `validation_notes` | Text or empty | Code discrepancy, unreadable cell, route mismatch, or ambiguity. |

`UNKNOWN`, `NOT_PRINTED`, `NOT_SUPPLIED`, `UNMAPPED`, and an empty/not-applicable field have different meanings. A schema should encode that distinction consistently (prefer nullable value plus a reason/status field rather than relying on blank CSV cells alone).

## Keys and constraints

- Snapshot key: `snapshot_id`.
- Stop-row key: `(snapshot_id, service_id, stop_sequence)`; use a stronger source-column/table key if service numbers repeat in the source.
- A service’s stop sequences must be positive, unique and ordered; each stop must have a source-backed station mapping or remain explicitly unresolved.
- Arrival/departure values must parse as local scheduled times. If a source only provides one event at a terminal, the other event is absent, not inferred.
- Origin/destination must agree with first/last ordered stop after transcription; route and direction references must agree with the actual sequence, not just corridor labels.
- Train number uniqueness must be scoped to source snapshot and documented service identity. Do not impose global uniqueness across timetable dates.
- Service-day and effective-date validation must distinguish source publication date from service validity.
- Do not mark a timetable operationally usable solely because rows pass structural validation. Currentness, authorization and source verification require separate evidence.

## Fit with current project contracts

The existing `MmtsScheduledStop` and `services_timetable.csv` template already provide a long-form starting point: service/date, route/direction, stop sequence, station, planned local arrival/departure, timezone, optional trainset and provenance. The broader `RailwayService`/`RailwayTimetable` types add train number, operating days, effective range and scheduled-vs-actual separation. The Dataset 05 proposal combines those concepts without claiming that current repository data fills all fields.

The existing import UI is a local preview and reference-validation workflow; it does not persist records. The current service-stop template lacks train number, source name/code, publication/effective dates, explicit operating-day uncertainty and raw printed-time tokens. A later implementation task can version the import schema or add a manifest/source crosswalk after obtaining an authoritative timetable. Do not alter those contracts in this audit.

## Source-specific treatment

- **SCR 2021 MMTS PDF:** model as `OFFICIAL_SOURCE_HISTORICAL`, `timing_kind=SCHEDULED`, publication/snapshot date 2021-10-22; effective range and complete operating days remain unknown. Keep the 56 printed train-number tokens and exact source times only after a reviewed transcription.
- **HCTY/HTCY:** preserve source code on each stop. A separately reviewed crosswalk may map a record to Dataset 01 `MMTS-ST-019` while retaining the raw token and alias evidence; do not silently normalize it.
- **HMRL GTFS:** do not load into this MMTS schema. If the application supports HMRL timetable data, keep `source_system=HMRL` in a separate dataset and namespace.
- **Synthetic schedules:** must be labeled `SYNTHETIC` and `SIMULATED`, stored separately from historical or verified-source records, and never described as observed or published services.
