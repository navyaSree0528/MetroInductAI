# Dataset 08 — Hyderabad MMTS maintenance and inspection source audit

**Audit date:** 2026-12-31 UTC
**Scope:** repository inspection only. No maintenance records, application code, or Datasets 01–07 were modified.

## Conclusion

No source-backed Hyderabad MMTS maintenance, inspection, repair, overhaul, failure, component replacement, or equipment-condition records were found in the repository. `data/templates/mmts/maintenance_events.csv` is header-only. No MMTS trainset register is available to join events to identified MMTS assets. The application has synthetic demo maintenance fields and a user-document review/update workflow, but neither constitutes genuine MMTS maintenance history.

The project can define a provenance-preserving event schema, but Dataset 08 must remain unpopulated until authorized SCR records with stable trainset identities, timestamps, event semantics and reuse status are obtained.

## Source inventory

| Source / path | Origin / publisher | System and coverage | Publication/date | Classification / validity | Findings |
|---|---|---|---|---|---|
| `data/templates/mmts/maintenance_events.csv` | RailSync project template | Intended Hyderabad MMTS maintenance-event import | No data date | Header-only schema, not evidence | Columns include `event_id`, `trainset_id`, event type, recorded/due/completed timestamps, status, mileage, source and declared verification. No event rows. |
| `data/templates/mmts/trainsets.csv` | RailSync project template | Intended MMTS asset register | No data date | Header-only schema | No MMTS trainset IDs to support maintenance-event linkage. |
| `data/templates/mmts/depots.csv` | RailSync project template | Intended MMTS depot/facility register | No data date | Header-only schema | No depot rows or maintenance facility identity. |
| `data/templates/mmts/DATA_DICTIONARY.md`, `README.md`, `SOURCE_INVENTORY.md` | RailSync project documentation | Dataset boundaries and validation rules | Source inventory checked 2026-12-30 | Documentation, not maintenance evidence | No verified MMTS maintenance/inspection source was located. Dictionary correctly separates recorded, due and completed dates and warns that blank is not zero or completion. |
| `src/services/aiInductionEngine.ts` — `DEMO_OPERATIONAL_FIELDS`, `INITIAL_DEMO_FLEET` | Hardcoded RailSync demo fixture | Generic synthetic app fleet, not MMTS | Demo as-of marker 2026-11-30 | Synthetic/unverified | Includes seeded statuses, mileage, due dates, last-maintenance dates, certificates, restrictions and cleaning dates for T-101…T-112. Source comments identify values as synthetic demo assumptions. No actual event history, work order or source citation exists per value. |
| `src/types/index.ts` — `TrainSet`, maintenance enums, `MaintenanceReportRecord` | RailSync application types | Generic application state | Current code | Model/schema only | Supports a summary status (`OK`, `DUE`, `OVERDUE`, `IN_PROGRESS`), mileage, optional due date/limit, last maintenance date and readiness. `MaintenanceReportRecord` stores an uploaded document review with metadata/diffs, not an authoritative maintenance ledger. |
| `src/types/depotManagement.ts` — `DepotInspectionRecord`, `DepotMaintenanceEventRecord` | RailSync application types | Generic depot inspection and event model | Current code | Model/schema only | Provides inspection/event structures with source reference, provenance and verification fields. No populated MMTS records are present. |
| `src/types/mmtsRailwayData.ts` — `MmtsMaintenanceEvent` | RailSync source-separated import contract | Intended Hyderabad MMTS | Current code | Import contract only | Defines event ID, trainset, type, recorded/due/completed dates, status, mileage and source provenance. No event records included. |
| `src/services/trainEligibility.ts` — `evaluateTrainEligibility` | RailSync deterministic rule evaluator | Application selected operating period | Current code | Prototype policy, not official railway standard | Considers maintenance statuses, an explicit due date, active maintenance restrictions, certificate validity, mileage against a configured per-train limit, cleaning/readiness and assignment conflicts. Missing critical data fails closed. Does not reconstruct maintenance history or infer completion. |
| `src/services/fleetMaintenanceMetrics.ts` | RailSync metrics service | Loaded app fleet | Current code | Project-defined illustrative metrics | Uses a 50,000 km illustrative threshold and 42,000 km approaching band, counts DUE/OVERDUE labels and maintenance-related eligibility blocks. These are not sourced MMTS limits or official maintenance intervals. |
| `src/services/fleetReadinessAssessment.ts`, `futureFleetReadinessMonitoring.ts` | RailSync pure assessment/monitoring services | Current app snapshot | Current code | Derived from fields supplied to app | Classifies readiness and reports recorded maintenance/certificate deadlines within a horizon. It does not forecast future maintenance completion or infer availability dates. No historical MMTS event source is connected. |
| `src/services/depotManagement.ts` and `src/types/depotManagement.ts` | RailSync generic depot analysis | Loaded application fleet/depot records | Current code | Derived data model/service | Can inspect explicitly supplied inspection and maintenance-event records for date/verification warnings. Generated default records have empty inspection/event arrays and unknown provenance. Inspection/work-order persistence is unavailable in the current contract. |
| `src/services/fleetDocumentParser.ts`, `fleetDocumentReview.ts`, `fleetPdfMaintenanceFindings.ts`, `fleetPdfMaintenanceReview.ts`, `fleetPdfMaintenanceReviewPersistence.ts`, `pdfMaintenanceProposals.ts`; `src/components/DocumentScannerModal.tsx` | RailSync upload/OCR and review workflows | User-selected maintenance CSV/PDF against currently loaded app fleet | Per-upload runtime; no source snapshot inventory | User-provided/imported and unverified until separately evidenced | Extracts/validates proposed field changes and supports human review; not an SCR feed or pre-existing event archive. OCR extraction confidence and acceptance do not establish railway authority. Unknown trains/invalid values are reviewed/rejected by workflow rules. |
| `src/services/dataService.ts` — `saveMaintenanceReport` and maintenance update paths; Firestore `depots/{depotId}/reports/{reportId}` and `depots/{depotId}/trains/{trainId}` | RailSync app persistence | User/depot-scoped application records | Runtime; not inspectable as an MMTS source snapshot here | Runtime application data; source authority depends on each record | Writes uploaded review metadata and authorized field updates using existing depot claims. This stores application review/state, not an independently verified MMTS event log or maintenance system of record. No Firestore contents were inspected or certified in this audit. |
| `data/raw/timetable/mmts_timetable_2021.pdf` and `data/processed/timetable/*` | South Central Railway historical timetable / RailSync extraction | Historical Hyderabad MMTS services | 2021-10-22; current validity unverified | Official historical service timetable | No inspection, repair, overhaul, failure, component replacement or equipment-condition records. |
| `data/raw/hmrl_gtfs/2026-12-01/` | Open Data Telangana / HMRL GTFS feed | Hyderabad Metro Rail, not MMTS | Feed metadata declares 2026-11-03 through 2030-01-01 | Separate system; excluded | GTFS timetable/network records do not establish MMTS maintenance data. |
| Other repository maintenance/inspection/repair/overhaul/failure file inventory | Mixed app source, tests, project docs and data | Varies | Varies | No populated source-backed MMTS maintenance file identified | Tests and demo/example documents describe software workflows or synthetic values. No operator-issued MMTS log/register/report was found. |

## Application implementation and unsupported assumptions

### Data models and status vocabulary

- `TrainMaintenanceStatus` is `OK | DUE | OVERDUE | IN_PROGRESS`. It is an app enum, not a verified SCR status dictionary.
- `TrainSet` holds a current maintenance status, `mileage` in the app’s km convention, optional `maintenanceDueDate`, optional `mileageLimitKm`, and `lastMaintenanceDate`. These fields do not preserve component-level work history, inspection result, repair actions, source row/page or event chronology.
- `MaintenanceReportRecord` holds uploaded file metadata, extracted text, confidence and proposed `TrainDiffItem` changes with review flags. It is a review record, not proof an authority issued or completed the described work.
- `DepotInspectionRecord` and `DepotMaintenanceEventRecord` can represent events, but current `createDepotManagementRecord` supplies empty arrays, and the architecture documentation says inspection/work-order persistence is not implemented.
- `MmtsMaintenanceEvent` and template rows are source-separated import contracts only. There is no populated MMTS data.

### Thresholds and eligibility

- `FLEET_MAINTENANCE_THRESHOLDS.illustrativeMileageLimitKm` is 50,000 km and the approaching band starts at 42,000 km. These are explicitly illustrative project settings, not an MMTS maintenance standard.
- `DEMO_MILEAGE_LIMIT_KM` is 50,000 km. Demo due dates/statuses and last-maintenance dates are synthetic; they cannot be used to infer an MMTS preventive maintenance calendar.
- `evaluateTrainEligibility` uses the configured per-record mileage limit (or rejects if absent), due/status fields and other restrictions. This is an application hard gate, not an authority’s inspection certificate.
- `fleetReadinessAssessment` reports dates supplied in records; it does not predict when maintenance will finish or create future availability.

### Trainset-to-depot relationships

The fixture sets each demo train’s `depotId` to `depot-central-01`. This is an internal synthetic association. Dataset 06 has no verified MMTS trainset identities; Dataset 07 has no verified MMTS facility. Therefore no application assignment demonstrates an MMTS maintenance location or service history.

## Files inspected

- Maintenance-related file inventory across repository source, data and project documentation.
- `data/templates/mmts/maintenance_events.csv`, `trainsets.csv`, `depots.csv`, `DATA_DICTIONARY.md`, `README.md`, `SOURCE_INVENTORY.md`.
- `data/raw/timetable/mmts_timetable_2021.pdf` and Dataset 05 extraction/verification files for possible maintenance content.
- `data/raw/hmrl_gtfs/2026-12-01/agency.txt`, `feed_info.txt` for system identity.
- `src/types/index.ts`, `src/types/depotManagement.ts`, `src/types/mmtsRailwayData.ts`.
- `src/services/aiInductionEngine.ts`, `trainEligibility.ts`, `fleetMaintenanceMetrics.ts`, `fleetReadinessAssessment.ts`, `futureFleetReadinessMonitoring.ts`, `depotManagement.ts`, `dataService.ts`.
- `src/services/fleetDocumentParser.ts`, `fleetDocumentReview.ts`, `fleetPdfMaintenanceFindings.ts`, `fleetPdfMaintenanceReview.ts`, `fleetPdfMaintenanceReviewPersistence.ts`, `pdfMaintenanceProposals.ts`.
- `src/components/DocumentScannerModal.tsx`, related tests, `src/App.tsx`, `ml/docs/depot-management-architecture.md`.

## Source reliability and next step

No original MMTS maintenance publisher, document date, snapshot, reuse terms or current validity could be established because no MMTS event source was found. The SCR 2021 timetable is not maintenance evidence. HMRL records are a separate system. The demo fixture is explicitly synthetic. An authenticated Firestore database may hold application entries, but its records would require independent source/provenance review and are not asserted as MMTS history here.

Request the exact official records listed in `dataset_08_data_availability_report.md`. Keep Dataset 08 empty until the source establishes MMTS asset linkage and event semantics. Do not map `DUE` to a particular maintenance activity or treat due dates as completion dates.
