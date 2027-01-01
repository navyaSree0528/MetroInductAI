# MetroInductAI Hyderabad MMTS scope and readiness

## Scope decision

MetroInductAI's target is Hyderabad's local/suburban railway operations context (MMTS): trainsets/rakes, railway stations and sections, services, depots, fleet preparation, passenger demand, induction, and timetable planning. It must not inherit conventional metro corridor assumptions without MMTS-specific evidence.

The repository's `data/raw/hmrl_gtfs/2026-12-01` feed is explicitly for **Hyderabad Metro Rail (HMRL)**, not MMTS. Its `agency.txt` names HMRL / Hyderabad Metro Rail and its `routes.txt` contains metro corridor routes. The `feed_info.txt` publisher is Open Data Telangana and lists the feed period 2026-11-03 through 2030-01-01. These are the feed's declared values, not proof of MMTS applicability or feed quality. The local files do not establish reuse/license terms; those must be reviewed at the source before redistribution or training.

The HMRL feed remains an isolated, labelled reference for its own network parser. It must not be used to populate MMTS station, section, timetable, train service, depot, or passenger fields. The application displays this scope boundary and labels its current demo fleet/planning data as synthetic. No verified MMTS passenger-demand, service/timetable, or fleet snapshot is present in the project inventory reviewed for this sprint.

## Existing reusable foundation

- Typed GTFS ingestion, network modelling, identifiers, service calendars, validation, and source snapshot references are present under `src/services/hyderabadMetroGtfs*` and `src/types/gtfs.ts`; these are currently HMRL feed-oriented and must only be reused for MMTS after feed identity and semantics are checked.
- Historical demand ingestion/quality services preserve source rows and distinguish station/route entries from train-load-window demand. No verified MMTS observations are available to train a genuine MMTS model.
- The Hyderabad XGBoost wrapper is an isolated, gated station-entry experiment. The status endpoint returns insufficient data/not trained when no compatible approved artifact exists. It is not a train-load model and is not connected to induction allocation.
- The active planning mechanism is the deterministic eligibility-gated allocator on a clearly labelled synthetic scenario. MAPPO remains offline and experimental. No reported synthetic performance is an operational result.
- Firebase currently supports authenticated, depot-scoped fleet and simulated schedule records through existing collections/rules. This is not a complete multi-depot register, work-order/inspection history, dataset repository, Storage workflow, or centralized approval service.
- This sprint adds a Depot Management workspace over the existing current-depot snapshot. It does not create a second fleet store or claim physical stabling, work orders, cross-depot coordination, or central approval.

## Data readiness inventory

| Domain | Current project evidence | MMTS readiness |
| --- | --- | --- |
| Network and timetable | Local HMRL GTFS snapshot dated in its folder `2026-12-01`; source metadata identifies Hyderabad Metro Rail | Not MMTS-ready; do not remap by name |
| Passenger demand / OD | Generic CSV ingestion and Hyderabad station/OD processing foundations; no verified MMTS demand records located | Blocked on source, definitions, identifiers, period coverage, and reuse terms |
| Trainset/rake composition | Existing generic `TrainSet` demo/model | Synthetic or unverified; MMTS composition and capacity evidence absent |
| Depot and stabling | One configured demo depot in application state; current fleet subscription is scoped to that depot | Not a verified multi-depot MMTS register or physical occupancy record |
| Maintenance / failures / incidents | Maintenance CSV/PDF review and fleet fields; imported values remain unverified until reviewed | No verified MMTS work-order, inspection, failure, incident, cancellation, or delay history established |
| Models | BMRCL and Hyderabad station-entry tooling/artifacts remain separately scoped | No genuine MMTS model or MMTS performance result established |

## Safe next data contract work

Before ingesting MMTS files, obtain a documented publisher/source and reuse basis, effective date range, timezone convention, stable station/section/service/trainset/depot identifiers, measurement definitions and null-versus-zero semantics. Keep source observations immutable and record import ID, source hash, extraction time, mapping version, row-level validation results, and provenance. Do not place records from distinct geographies in one training or operational dataset.

Templates may define schemas, but template rows must be empty or explicitly synthetic fixtures. Required first schemas are:

1. Network reference: MMTS source station ID, display name, section/line identity if source-defined, direction semantics, source effective dates, and mapping evidence.
2. Service timetable: source service/trip ID, operating date/calendar, origin/destination station IDs, sequence, planned departure/arrival timestamps and timezone. Actual-operation timestamps must be separate.
3. Trainset/rake register: stable trainset ID, depot ID, coach composition, documented capacity definition, provenance and verification state.
4. Passenger observations: explicit entry/exit/OD/segment/onboard measure, station/OD/segment identifiers appropriate to that measure, interval boundaries, timezone, observed count, and missingness semantics.
5. Maintenance/incident/work order: record ID, trainset ID, event type, source timestamps, status, source references, and review/verification state.

## Remaining implementation blockers

- An authoritative MMTS dataset/feed and its reuse terms have not been established here.
- No legitimate MMTS station/service/depot/trainset identifiers or passenger data were available for mapping or end-to-end validation.
- Cross-depot Central Operations requires the verified depot collection shape, trusted SYSTEM_ADMIN claim provisioning, and explicit aggregation/query design; the existing client rules do not demonstrate that workflow.
- Firebase Storage uploads, dataset/import history persistence, and maintenance work-order/inspection persistence are not established by SDK initialization and are not implemented by the new workspace.
- Actual timetable constraints (headways, turnarounds, route/section conflicts, depot origin/return) require sourced MMTS values before they can be enforced.

## Data foundation and preview status

The seven header-only schemas in `data/templates/mmts/` now have a data dictionary and source inventory. `src/types/mmtsRailwayData.ts` defines separate MMTS station, route/section, depot, trainset, service-stop, maintenance-event, passenger-observation, provenance and validation contracts. `src/services/mmtsRailwayDataImport.ts` parses the existing CSV parser output and performs local schema, duplicate, explicit-reference, timestamp/timezone, count and maintenance chronology checks. It preserves invalid/review rows and emits a downloadable non-valid-row CSV report. Depot Management exposes this as a browser-only preview and explicitly reports `persisted: false`.

This is software validation progress, not MMTS operational data readiness. The importer rejects source-system labels other than `HYDERABAD_MMTS`; reference checks require a caller-supplied index and produce `NEEDS_REVIEW` when one is absent. A declared `VERIFIED` cell is retained as an untrusted source declaration and does not change the effective preview provenance, which remains `UNVERIFIED`. The current Firestore fleet/schedule collections do not define collections or trusted write contracts for MMTS network, timetable, passenger, trainset or maintenance datasets, so no MMTS persistence is attempted. The South Central Railway timetable references in the source inventory are historical published timetable documents, not a verified current machine-readable MMTS source or a passenger-demand source; reuse terms remain unresolved.

Depot Management also has a multi-depot typed register and pure validation/summary foundation documented in `ml/docs/depot-management-architecture.md`. The UI still receives only the existing configured single-depot snapshot; it does not represent a verified MMTS depot register or physical occupancy. Depot assignment writes, inspections, and work-order persistence remain pending a safe schema/authorization contract.

No MMTS model was trained, no unrelated Hyderabad Metro or Bengaluru observations were relabelled, and no operational validation is claimed.
