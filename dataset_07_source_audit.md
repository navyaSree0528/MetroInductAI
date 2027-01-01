# Dataset 07 — Hyderabad MMTS depot and stabling facility source audit

**Audit date:** 2026-12-31 UTC
**Scope:** inspect repository evidence and application assumptions only. No application code, depot records, or Datasets 01–06 were modified.

## Conclusion

No source-backed Hyderabad MMTS depot, yard, stabling or maintenance-facility record was found in the repository. `data/templates/mmts/depots.csv` is header-only and has no facility rows. No facility name/location/associated station, railway division, stabling capacity, maintenance capability or current operational-use evidence can be established from the files inspected.

The app includes one synthetic `DEFAULT_DEPOT` and a depot-management workspace, but these are generic project/demo assumptions, not an MMTS depot record. The HMRL GTFS snapshot is for Hyderabad Metro Rail and does not establish MMTS facilities. No nearby or general SCR facility has been assigned to MMTS based on proximity.

## Repository and source inventory

| Source / path | Publisher or origin | Geography/system | Date | Evidence status | What it establishes / does not establish |
|---|---|---|---|---|---|
| `data/templates/mmts/depots.csv` | RailSync project | Intended Hyderabad MMTS import contract | Template; no source snapshot date | Header-only template | Columns exist for source system, snapshot, depot ID/name, location, stabling capacity, facilities, source and verification. It contains no depot records. |
| `data/templates/mmts/trainsets.csv` | RailSync project | Intended Hyderabad MMTS fleet contract | Template; no source snapshot date | Header-only template | Has a depot reference column but no trainset-to-depot assignments. |
| `data/templates/mmts/maintenance_events.csv` | RailSync project | Intended Hyderabad MMTS maintenance events | Template; no source snapshot date | Header-only template | No maintenance facility, workshop, inspection or event records. |
| `data/templates/mmts/DATA_DICTIONARY.md`, `README.md`, `SOURCE_INVENTORY.md` | RailSync project | MMTS dataset boundaries | Source inventory checked 2026-12-30 | Project documentation, not facility evidence | Says depot templates are empty; depot identity, location, stabling capacity and facility list must be sourced. The MMTS rake/depot/maintenance source was not established. |
| Dataset 01 station master and route mappings under `data/processed/station_master/` | Historical 2021 timetable extraction and station research | Hyderabad MMTS station identities / historical route sequence context | Historical inputs; current operational status unverified | Station and route references only | A station appearing in a timetable/route does not establish a depot, yard, stabling location, workshop or facility association. |
| Dataset 02 route/section files under `data/processed/route_sections/` | RailSync project from historical 2021 timetable sequence; distance notes from 2019 timetable | Historical MMTS route sequences | Sources dated 2019/2021 | Historical route evidence only | No depot/stabling register. All section distances remain unverified; route adjacency cannot identify facilities. |
| Dataset 05 PDF and extracted service tables under `data/raw/timetable/` and `data/processed/timetable/` | South Central Railway historical MMTS timetable and RailSync extraction | Historical services, Hyderabad MMTS | 2021-10-22; current service validity unverified | Official historical timetable; not a facility source | Service/train numbers and station times only. It does not provide MMTS rake identities, depot allocation, yards, stabling capacity or workshop details. |
| `data/raw/hmrl_gtfs/2026-12-01/agency.txt`, `feed_info.txt` and GTFS files | Open Data Telangana / Hyderabad Metro Rail | HMRL Hyderabad Metro | Feed metadata declares 2026-11-03 through 2030-01-01 | Separate system; excluded from MMTS | `agency.txt` names HMRL. Routes, stops and trips are metro feed material; they do not establish MMTS depot or train stabling facts. |
| `src/services/aiInductionEngine.ts` — `DEFAULT_DEPOT`, `INITIAL_DEMO_FLEET` | Hardcoded RailSync demo fixture | Generic MetroInductAI/RailSync demo context, not evidenced MMTS geography | Demo snapshot dates in code | Synthetic/unverified | One depot ID `depot-central-01`, code `DEP-C01`, name “Central Metro Operations Depot”, location “Line 1 Corridor, Sector 12”, 16 tracks and configured capacity 24. Twelve synthetic T-101…T-112 records reference that depot. These are not an MMTS facility identity, station association or sourced capacities. |
| `src/types/index.ts` — `DepotConfig` | RailSync application type | Generic planning model | Current code | Schema only | Requires ID, code, name, location, tracks, total capacity, nominal train capacity, comfort factor and standby buffer. It does not represent source reference, facility type, station association, railway zone/division, provenance or verification. |
| `src/types/depotManagement.ts` — depot management records | RailSync application type | Generic multi-depot presentation/analysis | Current code | Schema only | Includes depot config, operator, status, optional physical recorded occupancy, trainset IDs, capabilities, inspection/event arrays, provenance and review status. Does not provide actual records by itself. |
| `src/services/depotManagement.ts` — `createDepotManagementRecord`, `buildDepotManagementSnapshot` and validation | RailSync application service | Generic loaded app depot/fleet | Current code | Derived application state; not authoritative source evidence | `createDepotManagementRecord` starts with status `UNKNOWN`, occupancy `null`, capabilities/inspections/events empty, provenance `UNKNOWN`, verification `UNVERIFIED`, source `null`; assigned train IDs are derived by filtering the current fleet’s `depotId`. Snapshot analysis can warn about unverified data and distinguishes registered count from physical occupancy. |
| `src/components/DepotManagementWorkspace.tsx`, `src/App.tsx` | RailSync frontend | Current app depot context and user workflows | Current code | UI, not independent evidence | Displays loaded records and warnings. App initializes depot from `DEFAULT_DEPOT` and fleet from synthetic records before any permitted authenticated Firestore snapshot. The UI cannot establish MMTS facility identity. |
| `src/services/dataService.ts` / Firestore `depots/{depotId}` and `depots/{depotId}/trains/{trainId}` | RailSync runtime persistence | User/depot-scoped application data | Runtime; no source snapshot supplied for this audit | Potential runtime data, provenance unknown unless record evidence is provided | Firestore may hold user/imported depot and train documents. The repository audit cannot inspect or certify live database contents. Emulator seeding uses the synthetic default depot/fleet; no public MMTS facility source is connected. |
| Other local CSV/Excel/PDF/JSON and infrastructure documents | Repository file inventory | Mixed historic route/timetable, synthetic demand, project config and HMRL GTFS | Varies | No MMTS facility record found | No distinct MMTS yard plan, depot directory, stabling-capacity list, workshop register, siding diagram, maintenance-facility publication or source-backed depot/fleet assignment file was identified. |

## Facility identity assessment

| Candidate information | Classification | Reason |
|---|---|---|
| `depot-central-01` / `DEP-C01` / “Central Metro Operations Depot” | Synthetic application demo | Hardcoded in `DEFAULT_DEPOT`; location and capacity are demo configuration and no MMTS source reference is attached. |
| `data/templates/mmts/depots.csv` | Empty schema only | Header row, no facility identities. |
| HMRL GTFS stop/route information | Different railway system | Feed agency identifies Hyderabad Metro Rail; it does not establish suburban MMTS depot use. |
| Historical MMTS timetable stations/routes | Not a depot source | Service routing does not establish that a station has stabling, a yard, a workshop or assigned rake storage. |
| Other SCR facilities that may be geographically near MMTS stations | Unverified / out of scope without direct evidence | No source reviewed establishes MMTS assignment or current use. Proximity and division membership are insufficient. |

## Application assumptions and limits

- `DepotConfig.totalCapacity` is a configured number of trainsets, not necessarily an observed physical stabling capacity. The demo value 24 is not a surveyed MMTS capacity.
- `totalTracks: 16` is a demo assumption, not a siding or track count for a named railway facility.
- `DepotManagementRecord.recordedOccupancy` is intentionally distinct from register membership. In the generated default record it is unknown (`null`).
- `assignedTrainsetIds` can be calculated from current app fleet records, but the initial assignments are to the synthetic depot ID and do not prove physical stabling or an MMTS home-depot assignment.
- The depot-management analysis flags unverified records and physical occupancy/capacity issues; its calculations do not verify location, railway ownership or operating status.
- Depot-to-trainset persistent assignment writes and inspection persistence are not available in the current depot-management contract (`persistentAssignmentAvailable: false`, `inspectionPersistenceAvailable: false`). Existing fleet-scoped Firestore updates are separate from a complete depot asset register.

## Files inspected

- `data/templates/mmts/depots.csv`, `trainsets.csv`, `maintenance_events.csv`, `README.md`, `DATA_DICTIONARY.md`, `SOURCE_INVENTORY.md`.
- Dataset 01 station master and route mapping, Dataset 02 route/section files, and Dataset 05 historical service files for any depot/facility references.
- `data/raw/hmrl_gtfs/2026-12-01/agency.txt`, `feed_info.txt` to confirm system identity.
- `src/types/index.ts`, `src/types/depotManagement.ts`, `src/types/mmtsRailwayData.ts`.
- `src/services/aiInductionEngine.ts`, `src/services/depotManagement.ts`, `src/services/dataService.ts`, `src/services/mmtsRailwayDataImport.ts`.
- `src/App.tsx`, `src/components/DepotManagementWorkspace.tsx`, `src/components/DepotManagementWorkspace.test.tsx`, `src/services/depotManagement.test.ts`, and the depot architecture documentation.
- Repository file inventory for depot, yard, siding, workshop, stabling, maintenance and infrastructure-related source files.

## Official material to request

Request from SCR Hyderabad Division and the relevant operating, engineering, mechanical and commercial authorities:

1. Official MMTS depot/yard/stabling facility master, with stable facility ID, official name, railway organization, location and associated station/railway code.
2. Explicit facility role and scope: MMTS home depot, stabling yard, maintenance shed/workshop, inspection point, shared facility or other; identify which trainset classes/services are assigned.
3. Dated track/siding layout or register, usable stabling capacity and capacity definition, current restrictions, and effective dates. Request explicit distinction among physical track capacity, rated stabling slots and currently recorded occupancy.
4. Maintenance/workshop capability register, equipment and inspection scope if releasable, plus facility operational status and relevant effective dates.
5. Fleet-to-depot assignment records with stable rake/trainset IDs, assignment type, effective-from/to dates, and corrections/history.
6. Publication date, revision, signed/official reference, currentness confirmation, source files/hash, and written public-use/reuse permission. Do not request or use restricted material for public integration without authorization.

## Recommended next task

**Task 7B — Acquire and validate an authorized MMTS depot/stabling source.** Keep Dataset 07 empty until a source establishes that a named facility serves Hyderabad MMTS and provides dated identities and fields. If SCR supplies authorized files, preserve them, validate references against the separate Dataset 06 asset source and Dataset 01 station master, and document every unsupported or unresolved value. Do not promote the synthetic default depot or HMRL facilities into Dataset 07.
