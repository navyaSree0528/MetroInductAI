# RailSync Data Gaps and Acquisition Priorities

This inventory reflects files actually present in the current repository. Missing data is not replaced with demo, HMRL, BMRCL, MTA, or generated records.

## Blocking source gaps

| Priority | Gap | Why it matters | Required evidence / next action |
|---|---|---|---|
| **P0** | Synthetic fleet CSV is present but incompatible with the Fleet CSV Update contract | It contains 12 unique T-101–T-112 rows, but uses a full fleet schema (`trainset_id`, `odometer_km`, etc.), while the updater accepts only `trainId` plus supported update columns and rejects unknown columns. Its SIM-DEPOT-A/B identities also do not match the app's configured demo depot. | Preserve the source. Define an explicit, reviewable field mapping and depot-snapshot compatibility before adapting the updater. Do not map `induction_eligible` or source maintenance categories to app fields without semantic approval. Do not persist the source as current fleet state. |
| **P0** | Synthetic maintenance CSV is present but blocked by current importer contract and depot context | All 14 event IDs and train references are structurally valid and each event depot matches its referenced train in the supplied fleet CSV. The app's preview rejects all rows because its selected depot is `depot-central-01` while the file has SIM-DEPOT-A/B; its enum contract also does not accept 13 of 14 source maintenance types, five result/status values, or `SIMULATION_ONLY`. | Preserve source tokens. Define a non-lossy mapping/schema for source event type, result/status, simulation provenance, and depot identity before import. Use existing trusted-claim-gated persistence only after the target depot and current train records are authoritatively matched. |
| **P0** | No genuine MMTS passenger observations / onboard-load records | No defensible genuine-data training or occupancy-aware planning. Dataset 03 is synthetic; station entries, journeys and section loads have distinct meanings. | Obtain licensed SCR/authorized-source observations with measure definitions, station/service identity, date/timezone, interval, missing/zero semantics, provenance, and approval for use. Train-load integration additionally requires measured train/coach/section load evidence and capacity definitions. |
| **P1** | No current complete MMTS timetable/service calendar | 2021 timetable is historical; current service status is unverified. | Obtain current service master, stop-level schedules, operating days and effective dates from an authoritative SCR source; retain the source and review unresolved station identities. |
| **P1** | MMTS fleet, depot, rake capacity and maintenance records are absent as source-backed datasets | Demo trainsets/depot and import templates do not establish MMTS assets, physical capacity, status, work history or maintenance capability. | Request source-backed asset/depot/work-order registers, definitions, dates, current-status semantics, source IDs and reuse permissions. |
| **P1** | Actual running and train-load observations are absent | Cannot validate schedule punctuality, delay, running performance, occupancy, load factor or passenger shortfall against operations. | Request service-date train movement, actual arrival/departure, disruption/cancellation, trainset/rake assignment and measured load data with join keys and provenance. |
| **P2** | HCTY/HTCY historical station identity alias remains unresolved for 11 Dataset 05 stops | Historical values are preserved, but these rows cannot join to Dataset 01 station identity without an approved alias. | Obtain authoritative station-code crosswalk or written approval. Keep source value HCTY and record the crosswalk as a separate, traceable mapping. |
| **P2** | Dataset 02 pairwise section distances are unverified | Route sequence is structurally validated, but no distance-based section calculations are supported. | Obtain engineering chainage or official consecutive-section distance records. Do not derive pairwise distance from unexplained timetable KMs. |
| **P2** | Legacy/generic MMTS import metadata stores provenance and counts only | Metadata write does not persist uploaded rows or integrate them into planning. | Continue using validation-only semantics until row persistence, schema, auth, review, retention and integration contracts are explicitly approved. |

## Data that is present but must remain separate

- **Dataset 01/02:** 26 historical station identities, 70 stop mappings, four project-assigned historical route sequences and 66 sequence-only section pairs. This is not proof of current operations or verified distance.
- **Dataset 03:** synthetic station activity (683,904 rows), synthetic OD (315,648), and synthetic section load (1,736,064). Retain the generator, hashes, timestamps, seed, and `SYNTHETIC` declarations. These are not actual passenger observations, journeys, onboard occupancy, or railway operating performance.
- **Dataset 05:** historical SCR 2021 timetable, 56 services and 1,014 stop rows, with 11 HCTY identity cases. Do not present as current or dispatch-authorized service.
- **HMRL GTFS:** separate Hyderabad Metro Rail feed. It is not MMTS route/timetable data and contains no passenger counts or train-load measurements.
- **BMRCL and MTA materials:** separate Bengaluru proxy and New York research sources. Never relabel as Hyderabad MMTS.
- **Application demo state:** synthetic fleet and configured depot remain available for demonstration; they are not sourced MMTS fleet/depot records.

## Current import and persistence boundaries

- Fleet CSV Update compares a selected fleet-state CSV to current fleet documents and uses the existing reviewed, trusted-claim-gated train update workflow. It changes current fleet fields only after review.
- Maintenance History Import is a separate 15-column history workflow. It validates, previews, asks for confirmation, writes append-only unverified events under trusted depot claims, and does not update current train records.
- `data/templates/mmts/maintenance_events.csv` remains a separate header-only template with a different schema from the now-present synthetic 14-event CSV.
- MMTS CSV preview and metadata paths do not persist arbitrary data rows or make them eligible for planning.
- Firestore persistence cannot be demonstrated without a compatible import preview and trusted account/test context. A local preview is not proof of permanent storage.

## Safe next sequence

1. Preserve the two supplied synthetic CSVs unchanged and retain their hashes/provenance.
2. Agree on an explicit, non-lossy adapter for the fleet CSV's field names and the maintenance CSV's event/result/status tokens. Verify how its two simulated depots relate to the single configured demo depot; do not infer a mapping.
3. Re-preview against a compatible fleet snapshot. Test duplicate rejection and per-record results. Perform Firebase writes only with trusted claims and verify Firestore readback; otherwise report the permission blocker.
4. Acquire authoritative current timetable, fleet, depot and maintenance evidence from SCR.
5. Acquire compatible, licensed passenger-demand and measured train-load evidence before genuine model training or demand-to-train integration.
6. Resolve HCTY/HTCY only with an approved source crosswalk; acquire official section distance evidence independently.

Do not relax genuine-data quality gates, infer passenger load from station entries, or use synthetic/proxy values as fallbacks for missing operational sources.
