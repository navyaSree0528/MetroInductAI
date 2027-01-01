# Dataset 07 — Hyderabad MMTS depot and stabling schema proposal

## Status

This is a schema proposal, not a populated facility dataset. No genuine MMTS depot/facility rows were identified in the repository. Keep the Dataset 07 data files empty until a source establishes facility identity, MMTS relationship, effective date and reuse/authorization.

## Proposed facility register

Proposed file: `mmts_depots.csv`.

| Field | Required? | Definition and validation |
|---|---:|---|
| `source_system` | Yes | Exact source/system marker. For this dataset it must represent Hyderabad MMTS/SCR. HMRL or a generic SCR facility without documented MMTS scope must not be accepted as MMTS evidence. |
| `source_snapshot_id` | Yes | Document/export revision or controlled snapshot ID. |
| `depot_id` | Yes | Stable source-defined facility identifier. Do not reuse `depot-central-01` or invent an official ID. |
| `depot_name` | Yes | Exact source name, retaining original spelling and any alias in separate fields. |
| `facility_type` | Yes | Source-supported type, e.g. depot, stabling yard, maintenance shed/workshop, inspection point or shared facility. Preserve source wording; do not infer type from location/name. |
| `location_as_source` | Yes | Original location description. Coordinates, locality or station proximity are not inferred. |
| `associated_station_id` | Conditional | Only if an authoritative source explicitly links the facility to a station. Use Dataset 01 ID only after code/name identity is verified; keep source station code/name separately. |
| `associated_station_code_as_source`, `associated_station_name_as_source` | Conditional | Preserve source tokens for audit, including unresolved aliases. |
| `railway_zone_as_source` | Optional | Source-defined zone. Do not infer from app context. |
| `division_as_source` | Optional | Source-defined division and effective date. A Hyderabad Division reference alone does not prove MMTS facility assignment. |
| `stabling_capacity_value` | Optional | Numeric only if explicitly documented. |
| `stabling_capacity_unit_or_basis` | Required with capacity | Exact unit/basis, such as source-defined trainset/track/slot capacity; distinguish rated capacity, usable capacity and physical occupancy. |
| `maintenance_capabilities_as_source` | Optional | Preserve listed capabilities/equipment or scope. Empty/unknown is not “no capability.” |
| `operational_status_as_source` | Optional | Exact status wording, without forced mapping to the app enum. |
| `valid_from`, `valid_to` | Optional | Effective dates as stated by source. Do not infer current operation from publication date alone. |
| `source_reference` | Yes | Official URL, document/revision ID and page/table or record locator. |
| `source_document_date` | Yes | Publication/record date, distinct from effective dates. |
| `data_provenance` | Yes | `OFFICIAL_SOURCE`, `OFFICIAL_HISTORICAL_SOURCE`, `AUTHORIZED_IMPORT`, `SECONDARY`, `SYNTHETIC_DEMO`, or `UNKNOWN`. Production Dataset 07 must not treat demo/secondary data as verified MMTS facility data. |
| `verification_status` | Yes | `VERIFIED`, `UNVERIFIED`, `NEEDS_REVIEW`, `SOURCE_AMBIGUOUS`, or `INVALID`, with reviewer/action evidence recorded separately. |
| `content_sha256` | Required for file source | Hash of preserved original source material. |

## Related tables

### Facility capacity and track/siding records

Proposed file: `mmts_depot_capacity_snapshots.csv`, keyed by `snapshot_id`, `depot_id`, `capacity_type`, `value`, `unit_or_basis`, `effective_from`, `effective_to`, `occupancy_value` (only when explicitly recorded), source reference, provenance and validation. Keep physical occupancy, registered assigned assets, rated slots and serviceable slots as separate measures.

### Facility capabilities

Proposed file: `mmts_depot_capabilities.csv`, keyed by source capability ID and facility ID. Record exact source capability, equipment/workshop scope, eligible asset classes (only if supplied), effective dates, operational status and provenance. Do not infer maintenance functions from facility type.

### Trainset-to-facility assignment

Proposed file: `mmts_trainset_depot_assignments.csv`, keyed by source assignment ID, `trainset_id`, `depot_id`, assignment type, effective-from/to, source reference and validation status. Requires Dataset 06’s source-backed stable trainset identifiers. Distinguish home depot, temporary stabling, maintenance visit and current physical location. Never derive assignment from a current application `depotId` without source evidence.

## Shared rules

- Preserve source IDs, names, station codes, status tokens and units verbatim. Canonical mappings belong in a separately versioned, reviewed crosswalk.
- A facility may be shared across systems; include it as MMTS only when an authoritative source explicitly establishes MMTS scope and the applicable period.
- Null means unavailable/not supplied. Zero means the source reports zero. Use an explicit missingness/review reason rather than interpreting blank capability or occupancy as none.
- Unique IDs are scoped by publisher/source snapshot unless the source guarantees global stability. Preserve duplicate source rows for audit and flag them; do not silently merge records.
- Use effective intervals to keep historical and current records separate. Never overwrite a historical facility state with a new snapshot.
- A station association is not a depot location proof. Coordinates must carry source and verification metadata if later supported.
- Data provenance and verification are independent: an official historical document can be genuine source evidence but not current; a CSV that says `VERIFIED` is not independently verified merely by that declaration.
- Public software integration requires documented permission/reuse terms. Internal or restricted railway working documents must not be redistributed or imported for public use without authorization.

## Relationship to current RailSync types

`DepotConfig` in `src/types/index.ts` is a compact planning configuration. `DepotManagementRecord` in `src/types/depotManagement.ts` adds generic status, optional recorded physical occupancy, assigned train IDs, capabilities, inspections/events and provenance. `MmtsDepot` in `src/types/mmtsRailwayData.ts` provides a source-separated, nullable MMTS import shape. These types can be reused or extended after real source fields are acquired; none currently supplies verified MMTS depot facts.

Avoid mapping `DepotConfig.totalCapacity` to a physical stabling capacity unless the source defines equivalent units and basis. Keep app-only planning values such as nominal passenger capacity, comfort factor and standby buffer outside the official facility register.
