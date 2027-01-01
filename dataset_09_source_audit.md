# Dataset 09 — Hyderabad MMTS train operations and running source audit

**Audit date:** 2026-12-31 UTC
**Scope:** repository inspection only. No operation records, application code, or Datasets 01–08 were modified.

## Conclusion

No source-backed Hyderabad MMTS actual train-running or performance records were found in the repository. There are no actual arrival/departure observations, delay records, cancellations, diversions, movement logs, train-kilometre records, service interruption reports, control logs, or actual-versus-scheduled performance reports. The repository contains historical scheduled timetable values and synthetic planning/schedule artifacts, which are not actual operation observations.

The generic railway schedule type permits separate actual and scheduled timestamp fields, but no MMTS actual-operation records populate those fields. Dataset 09 must remain unpopulated until dated, source-authorized actual running records are acquired.

## Source inventory

| Source / path | Publisher / origin | System and coverage | Date | Classification / current validity | Finding |
|---|---|---|---|---|---|
| `data/raw/timetable/mmts_timetable_2021.pdf` | South Central Railway | Hyderabad MMTS scheduled service timetable | Dated 2021-10-22; current validity unverified | Official historical **scheduled** timetable | Has printed train numbers and station time columns, not actual running observations, delay, cancellation, diversion, movement or distance-operated data. Do not treat as actuals. |
| `data/processed/timetable/mmts_2021_train_services.csv`, `mmts_2021_stop_times.csv` | RailSync extraction from SCR 2021 PDF | Historical Hyderabad MMTS scheduled services | Source date 2021-10-22 | Historical scheduled extraction | Fields `scheduled_arrival_local` / `scheduled_departure_local` preserve printed timetable values. All rows have `operational_validity=CURRENT_STATUS_UNVERIFIED`. No actual time fields exist in the extract. 45 services / 1,003 stops were independently matched to the source; 11 HCTY station identities remain ambiguous. |
| `data/processed/timetable/dataset_05_extraction_report.md`, `dataset_05_validation_report.md`, `dataset_05_independent_verification_report.md`, `dataset_05_manual_review_manifest.csv` | RailSync audit artifacts | Historical timetable transcription quality | Dataset 05 audit dates; original timetable 2021 | Verification of transcription, not operations | Explicitly states the source is historical; it does not provide actual train movements, complete current service, or current validity. The manual manifest verifies printed cells, not actual running. |
| `data/templates/mmts/services_timetable.csv` | RailSync project template | Intended MMTS schedule import | No data snapshot | Header-only planned timetable schema | Contains service date, planned arrival/departure, route/direction, optional trainset, source and verification. No service rows, actual time columns, delay/cancellation events, or running status. |
| `src/types/mmtsRailwayData.ts` — `MmtsScheduledStop` | RailSync source-oriented import contract | Intended MMTS scheduled stop rows | Current code | Type only | Has `plannedArrivalLocal` and `plannedDepartureLocal`, timezone and optional trainset. Does not include actual event times, delays, cancellation or diversion. |
| `src/types/railwaySchedule.ts` — `RailwayService`, `RailwayScheduleStop`, `RailwayTimetable` | RailSync generic timetable contract | Generic railway schedule/actual-time representation | Current code | Type only; no evidence of operation | Separates `scheduledArrival` / `scheduledDeparture` from `actualArrival` / `actualDeparture`; supports `timingKind` `SCHEDULED` or `ACTUAL`, source/provenance/verification, service identity and status. A field’s existence does not mean actual MMTS rows exist. |
| `src/services/railwaySchedule.ts` — validators and `generateSyntheticTimetable` | RailSync application code | Generic timetable validation and synthetic proposal generation | Current code | Software logic; simulated output only | Validates references, order, timestamps, running-time consistency, assignment/eligibility, headway and conflicts. It returns `canUseForOperationalPlanning: false`. Synthetic generation returns `SIMULATED` / `SYNTHETIC` / `UNVERIFIED` records and sets actual stop timestamps to null. No observed running-time or delay dataset is generated. |
| `src/components/ScheduleTimetableImportPanel.tsx`, `src/components/SchedulePlanningWorkspace.tsx` | RailSync frontend | In-memory timetable preview and simulated plan | Current code | Import preview / synthetic planning, not actual ops | CSV files are previewed and reference-validated in browser memory; the panel has no persistence callback. Active Schedule Planning is a period-level simulated induction proposal, not a timetable execution feed. |
| `src/types/index.ts` — `TrainScheduleAssignment`, `InductionScheduleVersion`, `InductionScheduleRecord` | RailSync application types | Generic fleet assignment / simulated schedule lifecycle | Current code | Simulated planning records | Stores a planned assignment period and versions marked `simulated: true`. It does not record actual train departure, arrival, movement or run completion. |
| `src/services/scheduleLifecycle.ts`, `src/services/dataService.ts`, `src/App.tsx` | RailSync application | Saved/reviewed simulated induction plans | Current code; Firestore runtime if authorized | App proposal/review, not train operation | Schedule transitions and writes preserve simulated plan versions; audit action is `SIMULATED_PLAN_SAVED`. Writes do not claim dispatch or actual service. No running-history collection/contract was found. |
| `src/services/aiInductionEngine.ts`, Dashboard and `PerformanceMetrics.tsx` | RailSync synthetic deterministic planning | Synthetic demo fleet/demand and allocation | Synthetic demo dates/configuration | Synthetic/projected metrics | Computes simulated deployment, standby, capacity and demand coverage/projection. No on-time, delay, cancellation, distance-operated or actual running KPI is calculated. |
| `data/processed/passenger_demand/synthetic/` and `ml/.../mmts_synthetic/` | RailSync synthetic generator/training pipeline | Synthetic MMTS-labeled demand scenarios, not observed operations | Versioned synthetic scenario dates | Synthetic | Demand and section load files are generated/simulated; they are not train movements or actual service performance. Excluded from Dataset 09 operations evidence. |
| `data/raw/hmrl_gtfs/2026-12-01/` | Open Data Telangana / HMRL | Hyderabad Metro Rail | Feed dates in feed metadata | Separate metro scheduled feed, not MMTS actual operations | HMRL feed is a different system and is not a source for MMTS movements, delays, cancellations or operated kilometres. |
| Other local CSV/XLSX/PDF/JSON/operations-related file inventory | Mixed project artifacts | Mixed | Varies | No genuine MMTS actual operations source found | No control-office report, actual movement log, delay/cancellation register, train-km statement, disruption notice or performance export was identified. |

## Application implementation

### Schedule versus actual representation

- `MmtsScheduledStop` and the header-only MMTS service timetable CSV are schedule-import contracts with planned local times only.
- `RailwayScheduleStop` has independent planned and actual arrival/departure fields. These are nullable schema fields, not populated observations.
- `RailwayService.timingKind` selects scheduled or actual values for generic validation. The validator checks data consistency and train conflicts; it is not an actual-running data connector and always returns `canUseForOperationalPlanning: false`.
- `generateSyntheticTimetable` requires caller-supplied route and timing assumptions. Its output is labeled synthetic, simulated and unverified, with actual times null. It is not an MMTS timetable or operations generator.
- Dataset 05’s 2021 values are printed schedule times. Source-cell verification means transcription verification, not proof a train ran at that time.

### Delay, cancellation, diversion and movement

No Dataset 09 event type, actual run entity, movement ingestion endpoint or delay calculation was found. The generic schedule model can hold actual timestamps, but no service-day observations, comparison policy or actual-versus-schedule join is available. Cancellation/diversion handling is not represented as a populated MMTS operational record. “PDF extraction cancelled” in the document scanner is a user action, not a train cancellation record.

### Deployment and KPIs

`TrainScheduleAssignment` and induction schedule records represent assignments/proposals in the planning application. The deterministic allocator and dashboard metrics describe simulated allocation/readiness against demo data; they do not establish a train’s actual dispatch or completed run. There are no actual-versus-scheduled punctuality, delay, cancellation-rate, operated-distance, train-kilometre, service completion or interruption KPIs.

## Unsupported assumptions to avoid

- The 2021 printed timetable is not actual train operation and does not establish current service.
- A simulated schedule version, approved review state or depot assignment does not prove railway dispatch or actual running.
- A service train number is not a trainset ID.
- Missing actual times are not zero delay and do not mean on-time.
- No actual train-kilometre can be calculated from route sequence, map, timetable, or synthetic section loads. Dataset 02 distances are unverified.
- HMRL GTFS scheduled trips are not MMTS operations.
- Current passenger enquiry/status interfaces, if queried for one train/date, are not a full immutable operations history without capture date, scope and source semantics.

## Files inspected

- Data inventory for timetable, run, operations, movement, delay, cancellation, disruption, train-kilometre, actual-time and performance artifacts.
- Dataset 05 source PDF, extracted service/stop CSVs, extraction/validation/independent verification reports and manual review manifest.
- `data/templates/mmts/services_timetable.csv` and Dataset 01/02 references for scheduled-data scope.
- `src/types/railwaySchedule.ts`, `src/types/mmtsRailwayData.ts`, relevant schedule/assignment types in `src/types/index.ts`.
- `src/services/railwaySchedule.ts`, `scheduleLifecycle.ts`, `dataService.ts`, `aiInductionEngine.ts`.
- `src/components/ScheduleTimetableImportPanel.tsx`, `SchedulePlanningWorkspace.tsx`, `PerformanceMetrics.tsx`, `src/App.tsx`.
- `ml/docs/railway-timetable-scheduling.md`, synthetic-data docs/files and HMRL feed agency metadata.

## Recommended official acquisition

Request a dated, authorized SCR source package for MMTS actual operations containing service-day run identifiers, train number and stable trainset/rake ID where recorded, station event timestamps, status and exception information, with data dictionary, coverage, corrections and public-use terms. Details are specified in `dataset_09_data_availability_report.md`.
