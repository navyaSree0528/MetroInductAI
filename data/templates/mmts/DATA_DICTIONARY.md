# Hyderabad MMTS CSV data dictionary

These header-only templates define an import shape. They contain no operational records. Examples below are illustrative format examples only and must not be copied as MMTS data. Every row must retain its publisher/source reference and snapshot identity. The preview validator always treats imported rows as unverified, even when a file declares `VERIFIED`.

## Shared provenance fields

| Field | Type / format | Required | Meaning / illustrative example |
|---|---|---:|---|
| `source_system` | literal text | Yes | Must be `HYDERABAD_MMTS`; other systems are rejected to prevent HMRL, BMRCL and demo mixing. |
| `source_snapshot_id` | text | Review if absent | Publisher revision, extraction batch, or source snapshot. Example: `publisher-revision-2026-01` (illustrative). |
| `source_reference` | URL or document identifier | Review if absent | Exact source document, dataset, or file locator. |
| `verification_status` | `VERIFIED` / `UNVERIFIED` | Review if absent | Source declaration only. The client preview cannot certify verification. |

## `stations.csv`

| Field | Type / format | Required | Meaning / illustrative example |
|---|---|---:|---|
| `source_station_id` | source-defined text | Yes | Stable station key. Example `ILL-STN-01` (illustrative). |
| `station_name` | text | Yes | Source display name. |
| `latitude`, `longitude` | decimal degrees | Optional pair | Must be supplied together; latitude −90..90 and longitude −180..180. |
| `operational_status` | source-defined text | Optional | No status vocabulary is invented by this template. |
| `valid_from`, `valid_to` | `YYYY-MM-DD` | Optional | Effective-date boundaries; `valid_to` cannot precede `valid_from`. |

## `routes_sections.csv`

| Field | Type / format | Required | Meaning / illustrative example |
|---|---|---:|---|
| `route_id`, `section_id` | source-defined text | Yes | Preserve the publisher's separate route and section keys. |
| `origin_station_id`, `destination_station_id` | station IDs | Yes | Must agree with first and last IDs in sequence. |
| `station_sequence` | `id>id>...` | Yes | Explicit ordered source sequence; not generated from names. |
| `direction_id` | source-defined text | Yes | Preserve source direction semantics. |
| `track_sharing_information` | source-defined text | Optional | Only record when evidenced; blank does not mean no sharing. |
| `distance_km` | non-negative decimal km | Optional | Source-published distance only. |

## `depots.csv`

| Field | Type / format | Required | Meaning / illustrative example |
|---|---|---:|---|
| `depot_id`, `depot_name` | source-defined text | Yes | Stable source identity and display name. |
| `location` | source-defined text | Optional | Keep source wording; no inferred coordinates. |
| `stabling_capacity` | non-negative integer | Optional | Must be sourced; not inferred from current trainset row counts. |
| `facilities` | source-defined text | Optional | Source list, if available. |

## `trainsets.csv`

| Field | Type / format | Required | Meaning / illustrative example |
|---|---|---:|---|
| `trainset_id` | source-defined text | Yes | Rake/trainset key. |
| `depot_id` | depot ID | Yes | Must map to a known depot snapshot before acceptance. |
| `rake_formation` | source-defined text | Optional | Preserve the documented formation string. |
| `coach_count` | positive integer | Optional | Does not imply capacity. |
| `capacity_value` | non-negative number | Optional | Capacity only with source-defined unit/measure. |
| `capacity_measure` | source-defined unit | Required when capacity is present | For example, source-defined seats or passenger capacity; do not assume equivalence. |
| `capacity_source_reference` | URL/document ID | Required when capacity is present | Evidence for the capacity. |
| `fitness_status`, `maintenance_status`, `operational_availability` | source-defined text | Optional | No railway status enum is invented. |

## `services_timetable.csv`

| Field | Type / format | Required | Meaning / illustrative example |
|---|---|---:|---|
| `service_id` | source-defined text | Yes | Published service/trip identifier. |
| `service_date` | `YYYY-MM-DD` | Yes | Operating date for this timetable row. |
| `route_or_section_id`, `direction_id` | source-defined text | Yes | Route context and direction from source. |
| `stop_sequence` | positive integer | Yes | Ordered stop number; duplicate within service/date/direction is invalid. |
| `station_id` | station ID | Yes | Must exist in supplied station reference. |
| `planned_arrival_local`, `planned_departure_local` | `YYYY-MM-DD HH:mm[:ss]` local wall time | Optional | No UTC conversion is attempted; supply a valid IANA `time_zone`. Overnight clock order is reviewed, not rewritten. |
| `trainset_id` | trainset ID | Optional | Only if source explicitly assigns a trainset. |

## `maintenance_events.csv`

| Field | Type / format | Required | Meaning / illustrative example |
|---|---|---:|---|
| `event_id`, `trainset_id`, `event_type`, `status` | source-defined text | Yes | Event identity, affected rake, source type and source status. |
| `recorded_at`, `due_at`, `completed_at` | ISO-8601 instant with `Z` or numeric offset | `recorded_at` yes | Distinct event-recording, due and completion times. A due date is never treated as completion. |
| `mileage_km` | non-negative number | Optional | Record only the source value and unit. |

## `passenger_observations.csv`

| Field | Type / format | Required | Meaning / illustrative example |
|---|---|---:|---|
| `record_id` | source-defined text | Yes | Observation row key. |
| `measure` | enum below | Yes | `STATION_ENTRIES`, `STATION_EXITS`, `OD_JOURNEY`, `SEGMENT_LOAD`, `TRAIN_ONBOARD_LOAD` are not interchangeable. |
| `station_id` | station ID | For station entries/exits | Single-station measure only. |
| `origin_station_id`, `destination_station_id` | station IDs | For OD journey | Preserve the source OD pair. |
| `route_or_section_id`, `direction_id` | source-defined text | For segment load | Segment direction must remain explicit. |
| `trainset_id` | trainset ID | For onboard load | Only source-linked onboard observations may use this measure. |
| `interval_start_local`, `interval_end_local` | local `YYYY-MM-DD HH:mm[:ss]` | Yes | Explicit IANA timezone required. End must follow start. DST ambiguity requires separate source resolution. |
| `passenger_count` | non-negative number | If observed | Preserve publisher precision. Blank is missing, never zero. |
| `missingness_status` | source-defined text | Yes | Use the source's missingness code; `OBSERVED` requires a numeric count. |

The validator checks schema, local row integrity, source-system isolation, duplicate keys, explicit references (when supplied), dates, units, and missingness. It does not establish source truth, normalize ambiguous DST times, infer timetables, or persist records.
