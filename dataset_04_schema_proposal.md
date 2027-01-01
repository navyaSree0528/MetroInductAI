# Dataset 04 — Proposed OD Data Schema

## Purpose and non-goals

Dataset 04 is intended to preserve source-grounded origin-destination journey observations for Hyderabad MMTS. It is not a place to rename Dataset 03 simulation output. The schema must keep observed, proxy and synthetic records distinct and must retain whether a record's route assignment is reported, validated, ambiguous or absent.

No Dataset 04 CSV is created by this task. This is a proposal only.

## Proposed row schema

Suggested canonical table: `mmts_od_passenger_demand.csv`.

| Field | Required? | Type / semantics | Validation and handling |
|---|---|---|---|
| `dataset_id` | Yes | Stable dataset identifier, e.g. a future `DATASET_04` version | Never use Dataset 03's ID for a different source or provenance class. |
| `record_id` | Yes | Stable source-row ID or deterministic import-row ID | Preserve source identifier where supplied; otherwise create an import-local ID and retain source row number. |
| `source_system` | Yes | Named publisher/system (e.g. operator-provided MMTS passenger system, survey, or proxy publisher) | `UNKNOWN` is not sufficient for verified/observed approval. Do not infer UTS/PRS from file contents. |
| `source_snapshot_id` | Yes | Publication/export version, file ID, or snapshot reference | Bind records to a reproducible source snapshot. |
| `data_provenance` | Yes | `OBSERVED`, `PROXY`, or `SYNTHETIC` | A source declaration is not itself independent verification. Never convert `SYNTHETIC` to `OBSERVED`. |
| `verification_status` | Yes | `VERIFIED`, `UNVERIFIED`, `NEEDS_REVIEW`, `REJECTED` (or equivalent versioned enum) | Include evidence for verification; missing evidence remains unverified. |
| `origin_station_id` | Yes | Canonical Dataset 01 station ID | Must resolve to one known station in the selected MMTS station-master version. |
| `origin_station_code` | Yes | Canonical code for the referenced station-master version | Must match the station ID. Preserve the literal source code separately if it differs. |
| `origin_station_code_source` | No | Code token exactly as supplied in source | Preserve `HCTY` literally if present; do not silently rewrite it to `HTCY`. |
| `destination_station_id` | Yes | Canonical Dataset 01 station ID | Must resolve to one known station and differ from origin for a journey row. |
| `destination_station_code` | Yes | Canonical code for the referenced station-master version | Must match the destination station ID. |
| `destination_station_code_source` | No | Code token exactly as supplied in source | Keep original source value for audit/crosswalk. |
| `travel_date` | Yes | Local operating date (`YYYY-MM-DD`) or a documented reporting date | Define whether it is journey date, ticket sale date or report date; do not conflate them. |
| `period_start_local` | Conditional | Local period start for time-bucketed count | Required when source granularity is finer than a daily/reporting-period total. |
| `period_end_local` | Conditional | Exclusive local period end | Must be after start; boundaries and local timezone must be source-defined. |
| `time_zone` | Yes | IANA zone, expected `Asia/Kolkata` for Hyderabad local periods | Store local wall times with a declared zone; preserve original timestamp and offset when provided. |
| `granularity` | Yes | Versioned enum such as `TRIP`, `HOURLY`, `DAILY`, `REPORTING_PERIOD` | Do not claim trip-level precision from an aggregate. |
| `passenger_journey_count` | Yes | Non-negative integer number of source-defined OD journeys for the period | Source must define what one journey counts, treatment of transfers, cancellations, repeats and zero/missing. Never calculate from station entries. |
| `measurement_type` | Yes | `OD_JOURNEYS` for this table | Reject station entries/exits, segment loads and onboard load values from this OD count field. |
| `route_id` | No | Dataset 02 project route ID or separately versioned verified official route ID | Populate only when explicitly reported or a reviewed mapping establishes an unambiguous applicable route. Project IDs must not be presented as official IDs. |
| `corridor_id` | No | Verified corridor/section reference, if source defines one | Leave null if unavailable; do not invent a corridor from station names. |
| `journey_direction` | Yes | Direction from origin station to destination station | This is the passenger journey direction; it is not automatically a timetable service direction. |
| `service_direction_id` | No | Explicit route/service direction identifier from an authoritative source | Keep separate from journey direction and null when not documented. |
| `route_assignment_status` | Yes | `SOURCE_REPORTED`, `VERIFIED_MAPPING`, `AMBIGUOUS`, `UNASSIGNED` | Candidate graph paths alone are not an assigned route. Do not duplicate one count across multiple possible paths. |
| `station_master_version` | Yes | Dataset 01 version/hash used for canonical IDs | Preserve the precise identifier crosswalk used at import time. |
| `route_reference_version` | No | Dataset 02 version/hash used for route mapping | If supplied, mark that current-service validity is not implied by a historical sequence. |
| `source_reference` | Yes | Document/file/API endpoint and source record locator | Include source page/row/query or snapshot reference sufficient to audit the record. |
| `source_record_reference` | Yes | Source-specific record key, page/table, or row number | Do not expose personal journey or ticket identifiers unnecessarily. |
| `license_status` | Yes | `DOCUMENTED`, `RESTRICTED`, `UNKNOWN`, or another versioned value | Record reuse terms and permissions separately from data verification. |
| `validation_status` | Yes | `VALID`, `NEEDS_REVIEW`, `REJECTED` | Store row-level disposition; rejected rows must remain auditable separately from accepted aggregates. |
| `validation_reasons` | No | Structured issue codes or serialized list | Keep all detected issues; do not silently coerce or drop problematic source rows. |
| `imported_at_utc` | Yes | Import processing timestamp | Processing metadata, not the passenger observation time. |
| `source_file_sha256` | Yes for file imports | SHA-256 of original source bytes | Hash original source file without rewriting it. |

### Table-level manifest

Keep a manifest alongside the data with `dataset_id`, provenance class, publisher/source system, source URL/reference, collection/reporting date range, original and normalized timezone conventions, measurement definition, station-master and route-reference versions, source file hashes, licence/reuse status, import software version, accepted/rejected counts, duplicate policy, and generated/imported timestamps. Manifest values must describe evidence actually present.

## Provenance classes

| Class | Meaning | Dataset 04 handling |
|---|---|---|
| `OBSERVED` | Counts reported from an identified passenger-journey collection system or documented survey | Requires traceable source, source-specific measurement semantics, reuse permission review, station mapping and validation. It does not automatically mean independently verified. |
| `PROXY` | Counts from a different geography/system or an indirect measurement used for comparison | Keep publisher/geography visible; never call it Hyderabad MMTS data or merge it into observed MMTS totals. |
| `SYNTHETIC` | Generated scenario values | Retain simulation version, seed and assumptions. Dataset 03 remains Dataset 03 and is never promoted by this schema. |

`verification_status` and provenance class are orthogonal: for example an observed publisher extract may still be `UNVERIFIED` until its identity, definitions and integrity are checked.

## Required validation rules

1. Origin and destination canonical station IDs must exist in the recorded Dataset 01 version; `origin_station_id` must differ from `destination_station_id`.
2. Canonical station codes must correspond to their IDs. Preserve source aliases/codes exactly and resolve them with an explicit, versioned crosswalk and evidence.
3. `HCTY` versus standardized `HTCY` must be retained as a source variation. Do not silently alias raw source tokens without a reviewed mapping. Records mapped to `MMTS-ST-019` require explicit review if identity depends on the variant.
4. Travel date/period and timezone must be consistent. Local intervals must be valid, half-open (`start` inclusive, `end` exclusive), and match declared granularity. Preserve the original source time representation where relevant.
5. Counts must be integers and non-negative. Explicit source-reported zero is allowed only when the source defines it as zero journeys; blank, suppressed, unavailable, and unobserved values remain distinct from zero.
6. Detect duplicate source IDs and duplicate OD/time keys. Identical duplicates may be reported; conflicting counts must be quarantined for review, not summed blindly.
7. A reported route must exist in the cited route-reference version and include both endpoints in an order compatible with the explicitly reported service direction. Historical Dataset 02 compatibility is not proof of current service. No route assignment is inferred where several routes/paths are possible.
8. Reject passenger entries/exits, station activity, route-segment values or train onboard loads entered as `OD_JOURNEYS` unless the source's documented field actually counts journeys between the stated pair.
9. Preserve rejected rows and reason codes separately; do not impute missing station pairs, fill the matrix, or manufacture totals.
10. Keep synthetic, external proxy and MMTS observed records in separate dataset IDs/tables or explicitly partitioned runs. Do not combine their totals without an approved, documented analytical purpose.

## Relationship to existing code

`src/types/hyderabadDemand.ts` already represents OD rows with origin/destination IDs, timestamp, count, measure, source dataset and validation state. `src/services/hyderabadDemandIngestion.ts` and `src/services/hyderabadOdDemandProcessing.ts` can be reused for CSV parsing, row validation, timezone-aware bucketing and sparse aggregation. The current processor keeps absent OD cells unknown and rejects non-OD measures. `src/types/mmtsRailwayData.ts` and its importer provide source/provenance patterns for MMTS imports.

Before implementing a persistent Dataset 04 pipeline, compare the existing contracts against the proposed manifest, source snapshot/hash, licensing, source-token preservation, and route-assignment rules. Do not add a Firestore collection or connect these records to planning as part of schema adoption. Existing frontend imports are session-scoped and their source status is unverified unless separately documented.
