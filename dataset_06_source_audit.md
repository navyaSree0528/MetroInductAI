# Dataset 06 — Hyderabad MMTS trainset/rake fleet source audit

**Audit date:** 2026-12-31 UTC
**Scope:** repository inspection only. No fleet records, application code, or Datasets 01–05 were modified.

## Conclusion

No source-backed Hyderabad MMTS trainset/rake register was found in the repository. There are **zero genuine MMTS trainset records** in the checked project files. The only explicit MMTS trainset CSV is a header-only import template. The application's twelve train records are explicitly synthetic demonstration data and cannot be re-labelled as MMTS fleet. No MMTS rake numbers, coach formations, verified capacity, assigned depot/stabling locations, maintenance history, inspection evidence, or dated availability/deployment records were located.

The repository therefore supports a schema and a future source acquisition workflow, but not a populated or operational Dataset 06.

## Repository source inventory

| Source / path | Publisher or origin | System / coverage | Date | Classification and currentness | Findings |
|---|---|---|---|---|---|
| `data/templates/mmts/trainsets.csv` | RailSync project template | Intended schema for Hyderabad MMTS; no source rows | Project template; no data snapshot date | Template, not evidence | Header only: `source_system,source_snapshot_id,trainset_id,depot_id,rake_formation,coach_count,capacity_value,capacity_measure,capacity_source_reference,fitness_status,maintenance_status,operational_availability,source_reference,verification_status`. No trainsets or rake numbers. |
| `data/templates/mmts/maintenance_events.csv` | RailSync project template | Intended MMTS maintenance-event schema; no source rows | Project template; no snapshot date | Template, not evidence | Header only. No inspection or maintenance event records. The dictionary distinguishes recorded, due and completed timestamps. |
| `data/templates/mmts/depots.csv` | RailSync project template | Intended MMTS depot/stabling schema; no source rows | Project template; no snapshot date | Template, not evidence | Header only. No MMTS depot identities, stabling capacity or facilities. |
| `data/templates/mmts/DATA_DICTIONARY.md`, `README.md`, `SOURCE_INVENTORY.md` | RailSync documentation | Hyderabad MMTS intended import boundaries | Source inventory checked 2026-12-30 | Project documentation; not fleet evidence | Explicitly states no verified MMTS rake/depot/maintenance feed was located and templates contain no records. Requires sourced capacity units and references; coach count alone does not establish capacity. |
| `src/services/aiInductionEngine.ts` — `INITIAL_DEMO_FLEET` and `DEMO_OPERATIONAL_FIELDS` | RailSync hardcoded demo fixture | Generic/synthetic application demonstration, not an MMTS fleet source | Demo snapshot marker `2026-11-30T23:00:00.000Z` | Synthetic; no operational validity | Twelve IDs T-101 through T-112. All fixture entries set `passengerCapacity: 1000`; `trainType` labels include “Alstom Metropolis 6-Car” and “Bombardier Movia 6-Car.” These are application assumptions, not evidence of MMTS trainsets or their capacity/formation. Some demo maintenance, certificate, mileage and restriction values are also seeded. |
| `src/types/index.ts` — `TrainSet`, `DepotConfig` | RailSync application type definitions | Generic planning application model | Current code | Schema only; not evidence | Includes app ID/train ID, depot ID, train type, passenger capacity, mileage, operational status, maintenance/cleaning/readiness, optional certificates/restrictions, assignment and provenance. It has no explicit rake number, coach-by-coach composition, source document identity, vehicle class/formulation history, or capacity measurement/source fields. |
| `src/types/mmtsRailwayData.ts` — `MmtsTrainset`, `MmtsDepot`, `MmtsMaintenanceEvent` | RailSync import contract | Intended Hyderabad MMTS data separation | Current code | Proposed data contract; not evidence | Provides source-separated MMTS types, source snapshot and SHA-256 provenance, nullable formation/count/capacity and source-defined status strings. No records are embedded in the type. |
| `src/services/mmtsRailwayDataImport.ts`, `src/services/mmtsImportMetadata.ts` and tests | RailSync import/validation implementation | MMTS-specific CSV preview validation | Current code | Software functionality; not evidence | Validates candidate imported records and source references; it does not establish that supplied records are true, verified or current. No populated fleet dataset is imported by these files. |
| `src/services/trainEligibility.ts` — `evaluateTrainEligibility` | RailSync deterministic eligibility logic | Application planning period | Current code | Prototype rule logic; not official MMTS policy | Fails closed for missing operational status, certificate data and mileage limit; checks maintenance, active restrictions, certificate coverage, mileage, cleaning/readiness and overlapping assignment. Defaults are documented as prototype rules, not railway standards. |
| `src/services/fleetMaintenanceMetrics.ts` | RailSync calculation | Application fleet snapshot | Current code | Project metric definitions | Includes an explicitly illustrative 50,000 km mileage threshold and approaching band. Not an MMTS-prescribed maintenance interval or source record. |
| `src/services/dataService.ts` — `subscribeToFleet`, `seedInitialDepotData` | RailSync + Firebase/Firestore | Depot-scoped application fleet | Runtime data; no source snapshot in repository | Runtime source can vary; no MMTS provenance established | Subscribes to `depots/{depotId}/trains` when authenticated. Emulator-only seeding writes `INITIAL_DEMO_FLEET`. A configured Firebase database may hold user-entered/imported records, but its current contents and source evidence were not available for this repository audit. |
| `data/raw/hmrl_gtfs/2026-12-01/agency.txt`, `feed_info.txt` and the GTFS directory | Open Data Telangana / HMRL GTFS package | Hyderabad Metro Rail, not MMTS suburban railway | Feed declares 2026-11-03 through 2030-01-01 | Separate HMRL network/schedule feed; no MMTS fleet relevance | `agency.txt` names HMRL / Hyderabad Metro Rail. Excluded from Dataset 06. No trainset/rake, MMTS depot or MMTS fleet records were inferred from this feed. |
| `data/raw/timetable/mmts_timetable_2021.pdf` and `data/processed/timetable/mmts_2021_train_services.csv`, `mmts_2021_stop_times.csv` | South Central Railway historical MMTS timetable and RailSync extraction | Historical Hyderabad MMTS services, not fleet register | Timetable dated 2021-10-22; current validity unverified | Official historical timetable evidence | Contains service/train numbers and stop-time tables. It does not identify assigned rakes/trainsets, coach formations, capacity, maintenance state or depot allocation. A train number is not a trainset/rake ID. |
| Other repository CSV/JSON/PDF/XLSX files found by filename inventory | Mixed project datasets and generated outputs | Stations, route sections, historical timetable, synthetic demand, status artifacts, app configuration | Dates vary by dataset | Not fleet evidence unless explicitly identified above | No separate MMTS fleet/rake register, capacity publication, inspection book, or maintenance ledger was identified. Dataset 03 synthetic demand output does not establish fleet composition. |

## Application fleet implementation

`App.tsx` initializes the React fleet state from `INITIAL_DEMO_FLEET`. The fixture is explicitly marked `dataProvenance: 'SYNTHETIC_DEMO'` and `verificationStatus: 'UNVERIFIED'`. App flows may later replace that snapshot with depot-scoped Firestore data or a user/imported snapshot, but no repository-resident, source-verified MMTS records were found.

Important differences from a suitable genuine MMTS fleet register:

- T-101…T-112 are application demo IDs, not verified MMTS rake numbers.
- The demo vehicle model labels and uniform 1,000 passenger capacity are assumptions in the fixture; they do not establish MMTS ownership, fleet type, coach arrangement or rated capacity.
- App `TrainSet` stores aggregate readiness/maintenance/status fields, not authoritative event history, per-coach formation, source-system asset identifiers, validity intervals or a cited evidence trail for each value.
- `DEFAULT_DEPOT` (“Central Metro Operations Depot”), 16 tracks, total capacity 24, and capacity assumptions are generic demo configuration, not an established MMTS depot register.
- Eligibility and maintenance rules are prototype calculation policy. Their output is not an official railway certification or maintenance clearance.
- Maintenance document review and update workflows can propose/persist depot-scoped application field changes under existing authorization; this does not mean an MMTS source ledger or verified historical maintenance archive is present.

## Evidence and currentness

No source file in the repository identifies a publishing authority for a genuine MMTS fleet snapshot. A service timetable cannot be used to infer rake identity or formation. Generic Indian Railways vehicle information cannot establish which stock is assigned to MMTS, and HMRL trainset details concern a different operator/system. Any operational Firebase contents would require an authorized review of the actual source, snapshot date, provenance and reuse permission before they could qualify; this audit does not inspect or certify a live database.

## Files inspected

- `data/templates/mmts/trainsets.csv`, `maintenance_events.csv`, `depots.csv`, `DATA_DICTIONARY.md`, `README.md`, `SOURCE_INVENTORY.md`.
- `data/raw/timetable/mmts_timetable_2021.pdf` and Dataset 05 service/stop-time outputs (identity/date only; not treated as fleet data).
- `data/raw/hmrl_gtfs/2026-12-01/agency.txt`, `feed_info.txt` (system-separation check).
- `src/types/index.ts`, `src/types/mmtsRailwayData.ts`.
- `src/services/aiInductionEngine.ts`, `trainEligibility.ts`, `fleetMaintenanceMetrics.ts`, `dataService.ts`, `mmtsRailwayDataImport.ts`, `mmtsImportMetadata.ts`.
- Fleet/depot components and related test files were searched for source records and data contracts; they contain application workflows and fixtures, not a verified MMTS rake register.

## Recommended next steps

1. Request an authorized, dated SCR Hyderabad Division MMTS rake/trainset master and its public-use/reuse status.
2. Request official rake number ↔ stable trainset ID mapping, current assignment/depot and effective date, and explicit treatment of temporarily unavailable/withdrawn stock.
3. Obtain source-backed formations and passenger-capacity definition per formation; keep seating, rated passenger capacity, crush/standing capacity and any source-specific measure distinct.
4. Request dated depot/stabling register and source-defined status/maintenance/inspection events, including event semantics and corrections.
5. Retain source files, checksums, extraction provenance and unresolved values; validate identifiers against the authorized source before loading. Do not populate a current fleet by copying demo data.
