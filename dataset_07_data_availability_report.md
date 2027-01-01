# Dataset 07 — Depot and stabling data availability report

**Audit date:** 2026-12-31 UTC
**Final availability:** no source-backed Hyderabad MMTS depot/stabling records found in the repository.

## Findings

- `data/templates/mmts/depots.csv` contains only a header. It has no depot IDs, names, locations, station links, stabling capacity, facility capabilities or source rows.
- No MMTS depot/yard register, stabling plan, siding/track register, workshop document, maintenance-facility record, or dated facility-to-rake assignment was identified in the repository file inventory.
- Dataset 01 provides station identity/route context; Dataset 02 provides historical 2021 route sequences; Dataset 05 provides historical service train numbers and stop times. None identifies an MMTS depot or proves a station is used for stabling or maintenance.
- `src/services/aiInductionEngine.ts` has one synthetic `DEFAULT_DEPOT`: `depot-central-01`, `DEP-C01`, “Central Metro Operations Depot”, “Line 1 Corridor, Sector 12”, 16 tracks and configured capacity 24. It is an app fixture and has no source reference; these values must not enter Dataset 07 as railway facts.
- The synthetic app fleet T-101…T-112 points to that synthetic depot ID. This does not establish a real MMTS assignment.
- Generic `DepotConfig` and `DepotManagementRecord` models support application planning and warnings. `createDepotManagementRecord` defaults to unknown status, null physical occupancy, empty capabilities/inspection/event arrays, unknown provenance and unverified status; assigned IDs are derived from the currently loaded fleet. This is a derived demo/runtime record, not an official depot register.
- Depot management reports assignment persistence and inspection persistence as unavailable. Current fleet Firestore records may exist at runtime, but the repository audit does not have a source-verified MMTS snapshot or certify external database contents.
- The local GTFS feed is explicitly HMRL / Hyderabad Metro Rail and is excluded. No HMRL depot or facility is treated as MMTS.

## Reliability classification

| Information | Classification | Permitted use |
|---|---|---|
| Header-only MMTS depot template and type definitions | Project schema/template | Design and validation only; not facility evidence |
| `DEFAULT_DEPOT`, demo train-to-depot links and configured capacities | Synthetic demonstration | Demo only; cannot be called MMTS data |
| Dataset 01/02/05 station, route and timetable data | Historical MMTS context | May support station references when relevant; cannot support depot identity or stabling claims |
| HMRL GTFS | Separate Hyderabad Metro system | Exclude from MMTS facility dataset |
| Live Firestore documents not inspected here | Unknown runtime provenance | Do not call verified MMTS without authorized source and record-level evidence |

## Missing information

The project lacks an authoritative, dated source for: facility identity and type; MMTS ownership/use; associated station and codes; zone/division as source-defined; stabling and track/siding capacity with units; maintenance/workshop capabilities; active/current status and effective dates; physical occupancy; and trainset/rake assignment history. It also lacks a permitted public-use source snapshot and a verified source-code crosswalk for any facility-station references.

## Recommended official acquisition

Request from SCR Hyderabad Division and relevant operating, engineering, mechanical and commercial authorities:

1. A current and historical MMTS depot/yard/stabling facility master with stable IDs, official names, facility types, locations and explicit MMTS scope.
2. Official station association and station-code mapping, plus railway zone/division and effective dates.
3. Track/siding diagrams or registers and sourced capacity values with definitions; separate rated, usable, occupied and assigned counts.
4. Workshop/maintenance capability and inspection-facility register with the applicable rolling-stock classes and effective dates.
5. Dated trainset/rake-to-depot assignments and movements, linked to source-backed Dataset 06 identifiers.
6. Facility operational-status history, source/revision metadata, publication date, validity window and written public-use/reuse permission.

Do not accept a map or facility merely because it is in the Hyderabad Division or near an MMTS station. An authorized source must explicitly link the facility to MMTS and the relevant period. Preserve the original source and hash; keep unknowns null and unresolved rather than filling them with demo values.

## Recommended next task

**Task 7B — Acquire and validate authorized MMTS depot/stabling source material.** Keep Dataset 07 unpopulated until source identity, MMTS relationship, values, effective dates and public-use terms are documented. Then create a versioned facility register and row-level audit, validating trainset links against Dataset 06 and station links against Dataset 01. If SCR does not supply a suitable public-use source, record that outcome and leave the dataset empty.
