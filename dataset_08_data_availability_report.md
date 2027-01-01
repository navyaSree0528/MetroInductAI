# Dataset 08 — Maintenance and inspection data availability report

**Audit date:** 2026-12-31 UTC
**Final status:** no source-backed Hyderabad MMTS maintenance, inspection, repair or condition records found in the repository.

## Availability

| Requested information | Available evidence | Conclusion |
|---|---|---|
| Maintenance history / work orders | No MMTS records found; only a header-only import template and generic app model | Unavailable |
| Safety/fitness inspections and results | App type and processing logic only; generated default record has empty inspections | Unavailable as genuine MMTS data |
| Preventive maintenance schedule | Synthetic `maintenanceDueDate` values and illustrative rules only | Unavailable; no official interval/calendar established |
| Corrective repairs, component replacement and overhaul | No populated MMTS files/logs found | Unavailable |
| Failure reports / equipment-condition observations | No MMTS source records found | Unavailable |
| Odometer/mileage history | Synthetic demo mileage fields only; no event-linked MMTS readings | Unavailable |
| Maintenance status and current train fitness | App enum and synthetic demo statuses; no source dictionary or current MMTS asset register | Unverified / not available |
| Trainset-to-depot event linkage | No verified MMTS trainset or depot source (per Datasets 06–07 audits) | Cannot be established |
| User-uploaded CSV/PDF maintenance preview | App can parse, validate and review proposals against loaded app trains | Workflow capability, not an MMTS source or historical event archive |
| HMRL Metro maintenance records | No MMTS evidence; HMRL GTFS is separate and contains no relevant MMTS maintenance history | Excluded |

## Application assumptions (not MMTS facts)

- `TrainMaintenanceStatus` supports `OK`, `DUE`, `OVERDUE` and `IN_PROGRESS`; no SCR vocabulary mapping was found.
- The demo fixture seeds T-101…T-112 with synthetic status, due dates, mileage, last-maintenance dates, certificates and restrictions. The fixture marks provenance `SYNTHETIC_DEMO` and verification `UNVERIFIED`.
- The application uses an illustrative 50,000 km mileage limit and a 42,000 km approaching band. These values are project settings, not confirmed MMTS maintenance standards.
- Eligibility is a fail-closed prototype rule evaluation over current app fields; it does not replace railway inspection, engineering acceptance or operator authorization.
- Fleet readiness/deadline services report dates present in a snapshot; they do not predict maintenance completion or future availability.
- Depot inspection and maintenance event models can process explicitly supplied dates, but the default record has empty arrays and the architecture documentation says inspection/work-order persistence is not implemented.
- PDF/CSV review tracks uploaded filename, extracted content/confidence, proposed changes and human decisions. These app review fields do not verify that a document is issued by SCR or that a maintenance action was completed.
- Firestore persistence is depot-scoped and authorization-gated, but no live records were examined as a verified MMTS maintenance source. Application updates do not create an official maintenance system of record.

## Source reliability

- The repository’s MMTS data templates and type contracts are project schema only.
- The 2021 SCR MMTS timetable is an official historical timetable, but it contains no maintenance/inspection information.
- HMRL is a different railway system; its feed must not enter Dataset 08.
- Synthetic fixture data and tests are not operational evidence.
- No SCR maintenance publication, authorized export, work order archive, inspection register or public MMTS maintenance feed was present to assess for date, authenticity or reuse terms.

## Exact information to request from SCR

Request an authorized, dated source package from the relevant South Central Railway Hyderabad Division operating, mechanical, electrical and safety/inspection authorities, with written public-use/reuse guidance:

1. Current/historical MMTS trainset/rake master and stable asset-ID crosswalk, including rake-number aliases and effective dates.
2. Complete preventive maintenance schedule by asset/formation/class, source-defined intervals/triggers, applicable units and effective dates; do not substitute RailSync’s illustrative kilometre threshold.
3. Maintenance work-order/event export with event IDs, event type, component, recorded/scheduled/actual start/completion/due timestamps, source status and source document/page references.
4. Inspection/fitness/safety records with inspection type, performed date, results/findings, sign-off/authority fields that may be shared, and validity dates.
5. Corrective repair, failure, component replacement and overhaul history with asset links, action taken, outcome and source vocabulary.
6. Odometer/mileage readings and units with observation timestamps, source system and corrections; distinguish a reading from a threshold.
7. Associated MMTS depot/workshop IDs and dated assignment/location evidence, linked to Dataset 07; do not infer location from a station or app depot.
8. Status definitions, cancellation/correction history, retention gaps, date/timezone conventions, publication/revision metadata, source hashes or controlled identifiers, and confirmation that material can be transcribed into an academic public software project.

Do not treat due dates as completion, maintenance status as a full event, generic railway rules as MMTS policy, or an OCR proposal as verified data. If restricted internal maintenance records cannot be released, keep Dataset 08 empty and document the access limitation.

## Recommended next task

**Task 8B — Acquire and validate authorized MMTS maintenance and inspection source records.** First obtain Dataset 06/07 stable asset/facility references or acquire them alongside Dataset 08. Preserve original authorized source files, provenance and hashes; create an event-level extraction/validation manifest; leave ambiguous asset links and source statuses unresolved. Do not update the operational planner from Dataset 08 until a separate approved integration contract defines source trust, temporal status derivation and authorization.
