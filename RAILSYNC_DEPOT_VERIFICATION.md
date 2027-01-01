# RailSync Depot Management Verification

**Verification date:** 2026-12-31  
**Application:** `http://localhost:3000`  
**Browser:** ChatGPT in-app browser (Chromium), controlled through desktop browser automation  
**Runtime mode:** Local demo, signed out (`LOCAL DEMO · NOT SIGNED IN`)

## Conclusion

The Depot Management page renders and its read-only register, details, filters, planning summary, and maintenance summary work with the current synthetic demo snapshot. A recorded-status display defect was found, corrected, and rechecked in the browser. The module is **verified with limitations**: the depot record is constructed from local demo configuration rather than loaded from a Firestore depot collection, and live persistence could not be tested without an authenticated emulator or authorized Firebase session. No real MMTS depot capacity or fleet information was verified.

## Implementation inspected

- `src/components/DepotManagementWorkspace.tsx` — register, filters, selected depot, fleet membership, capacity display, maintenance and inspection sections, cross-module navigation, local MMTS CSV preview.
- `src/services/depotManagement.ts` — depot record derivation, register rows, snapshot/KPI and warning calculations, capacity and assignment-proposal validation.
- `src/types/depotManagement.ts` — depot, inspection, maintenance-event, provenance, status and validation types.
- `src/components/DepotManagementWorkspace.test.tsx` and `src/services/depotManagement.test.ts` — component/service coverage.
- `src/App.tsx` — local demo depot and fleet wiring, current planning snapshot, trusted-claim gates, and page navigation.
- `src/services/dataService.ts` — authenticated depot-scoped fleet subscription and emulator-only seeding/persistence boundaries.
- `firestore.rules` — depot-scoped authorization and default-deny behavior. Rules were inspected, not changed.

The visible depot register currently contains one locally derived demo record (`DEP-C01`, internal ID `depot-central-01`) with 24 **configured** slots. Physical occupancy is not recorded, so available physical capacity is correctly shown as unavailable. The module has no live depot-register subscription, depot edit transaction, cross-depot assignment transaction, inspection collection workflow, or work-order persistence. The train list is the loaded fleet snapshot filtered by recorded `depotId`; it is not a physical occupancy measurement.

## Browser test cases

| Check | Result | Evidence |
|---|---|---|
| Depot Management navigation and page rendering | PASS | Opened from the sidebar; page sections and register rendered. |
| Depot identity and identifiers | PASS | Register and details showed Central Metro Operations Depot, `depot-central-01`, `DEP-C01`. |
| Depot search by code | PASS | Searching `DEP-C01` retained the matching record. |
| Empty search result | PASS | Searching `zz-no-depot` displayed the no-match empty state. |
| Operational status filter `UNKNOWN` | PASS | The demo record remained visible with `UNKNOWN` status. |
| Operational status filter `ACTIVE` | PASS | No records matched and the empty state appeared. |
| Selected depot details | PASS | Configuration, operator/association unavailable labels, register membership and train table opened. |
| Capacity semantics | PASS | `24 configured slots`; physical occupancy “Not recorded”; available capacity “Unavailable”. No occupancy was inferred from fleet membership. |
| Depot register train membership | PASS | 12 registered trains; membership is explicitly described as recorded `depotId`. |
| Recorded status summary vs detail rows | PASS after fix | Summary showed 7 DEPLOYED, 2 STANDBY, 3 MAINTENANCE, 0 STATIONARY. T-101 detail now showed `DEPLOYED`, matching Fleet & Allocation’s recorded status. |
| Maintenance values and categories | PASS | Due 2, marked overdue 0, mileage threshold reached 1, approaching 2, maintenance eligibility blocks 3, maintenance holding 3. Categories remain separate. |
| Planning summary | PASS | Depot page reported 5 eligible, 5 allocated, 0 standby, 3 maintenance holding for 08:00–09:00. |
| Fleet & Allocation cross-check | PASS | Same 12 train records, 5 eligible, 5 deployed, 3 maintenance holding and 9 deployment / 2 standby shortfall were visible. |
| Dashboard cross-check | PASS | Dashboard showed 5/12 eligible, 5 deployed / 0 standby, 2 maintenance marked due, 0 marked overdue, and the same simulated shortfall. |
| Schedule Planning cross-check | PASS | Same 08:00–09:00 period, eligible count 5, allocated count 5, capacity 4,250 and 9/2 deployment/standby shortfalls. |
| Reports cross-check | PASS | Report preview used the same depot ID, fleet count 12, due/overdue and maintenance metrics, 5 eligible/allocated and simulated status. |
| Synthetic/unverified and non-operational boundaries | PASS | Application repeatedly labelled fleet/depot as synthetic/unverified and planning/report as simulated; no verified MMTS feed was claimed. |
| No-depot browser state | NOT VERIFIED | App currently derives one depot from `DEFAULT_DEPOT`; no browser control can remove the source record. Service logic handles empty inputs where covered by tests. |
| Browser refresh during Firebase load | NOT VERIFIED | This session was signed out in local demo mode and had no live depot load to refresh. |
| Depot CSV file selection and preview | NOT VERIFIED | The local preview control was present; a CSV was not selected in this verification pass. No persistence was claimed. |
| Firestore depot/fleet read | BLOCKED | Local browser displayed `LOCAL DEMO · NOT SIGNED IN`; authenticated emulator/authorized session was unavailable. |
| Authorized maintenance or depot write persistence | BLOCKED | No authorized Firebase identity/custom depot-write claim was available. No write was attempted. |
| Unauthorized Firebase write rejection | BLOCKED | Rules require authenticated trusted claims, but a live unauthorized write was not attempted because no Firebase session/emulator was configured. Rules were inspected only. |
| Physical depot capacity/utilization | NOT IMPLEMENTED | There is no verified physical occupancy record or operational capacity source; configured slots are not treated as occupancy. |
| Depot create/edit and train reassignment transaction | NOT IMPLEMENTED | The UI is read-only and explicitly explains the missing cross-depot transaction/capacity contract. Assignment-proposal validation is pure validation only. |
| Inspection and work-order workflows | NOT IMPLEMENTED | The page reports that no depot inspection/work-order records are available in the current model; create/status/persist forms do not exist. |
| Maintenance update from Depot Management | NOT IMPLEMENTED | This page exposes navigation to the existing maintenance review workflow; it does not itself provide a persisted depot maintenance editor. |

**Browser case count:** 17 PASS (including the corrected/rechecked status row), 0 unresolved FAIL, 3 BLOCKED, 5 NOT IMPLEMENTED, 3 NOT VERIFIED. The initial status mismatch is recorded below as a defect found and fixed.

## Defect found and correction

Before the fix, the selected-depot detail table labelled a column “Recorded status” but populated it with `operationalStatus ?? currentStatus`. This made T-101 appear as `AVAILABLE` even though the recorded-status aggregate and Fleet Register identified it as `DEPLOYED`.

The detail table now reads `train.currentStatus`, matching its label and the existing aggregate. A focused regression assertion checks that T-101’s recorded row contains `DEPLOYED` and not `AVAILABLE`. The page was reopened after the change and the browser snapshot showed the corrected value.

## Capacity, fleet and maintenance findings

- The 24-slot value is a configured demo value; the application does not claim it is an authoritative physical depot capacity.
- 12 fleet records are associated by their recorded depot ID. This does not prove that all 12 are physically stabled there.
- The current planning summary is a simulated snapshot and is explicitly compared against the loaded fleet snapshot.
- Maintenance figures were consistent with the shared definitions displayed by Fleet & Allocation, Dashboard and Reports. Due, overdue, mileage bands, eligibility blocks and simulated maintenance holding are not conflated.
- Recorded status, operational availability, eligibility and simulated allocation remain distinct fields/concepts.
- All current depot and fleet data shown in this browser session is synthetic/unverified demonstration data, not verified Hyderabad MMTS operational data.

## Firebase and persistence

The code inspection found depot-scoped Firestore paths and authenticated trusted-claim checks for supported fleet operations. `subscribeToFleet` is the available fleet read path; emulator seeding is explicitly gated and uses the configured demo depot/fleet. The Depot Management component itself builds its depot record from `DEFAULT_DEPOT`, and it does not issue a depot collection query. The page is read-only in this local demo session.

Firebase rules were not changed. Because the browser session was signed out and no authorized emulator session was available, Firestore reads, persisted writes, post-refresh persistence, and a live unauthorized-write rejection remain unverified/blocked. A rendered page is not evidence of persistence.

## Automated verification

Executed focused Node tests:

```powershell
npx tsx --test src/components/DepotManagementWorkspace.test.tsx src/services/depotManagement.test.ts src/services/fleetReadinessAssessment.test.ts src/services/fleetMaintenanceMetrics.test.ts src/services/trainEligibility.test.ts src/services/planningSummary.test.ts
```

Result: **50 passed, 0 failed, 0 skipped**. Coverage included depot rendering and empty fleet, register filtering, capacity and reference warnings, duplicate IDs/entries, assignment proposal validation, maintenance metrics, readiness/deadlines, eligibility restrictions, planning summaries and the recorded-status regression.

- `npm run lint` (`tsc --noEmit`): **PASS**.
- `npm run build`: **PASS**. Existing warnings remain: Vite `configLoader: 'native'` compatibility warning, large output chunk warning, and ineffective dynamic imports for Firebase modules already statically imported.
- `git diff --check`: **PASS** (exit code 0). Git emitted line-ending normalization warnings for pre-existing working-tree files; it reported no whitespace errors.

## Evidence and limitations

Browser evidence was collected from live accessibility snapshots of the local app at `http://localhost:3000`; no screenshot file was saved. Browser interactions covered the depot page, search, status filters, details and navigation to the four cross-check modules. Service tests covered pure validation edge cases such as duplicate depot IDs, capacity, references and empty fleet. These automated tests do not establish that the same cases are reachable through a browser form.

The local browser could not verify real Firebase authorization/persistence. No actual MMTS depot facility, capacity, fleet assignment, maintenance history, inspection or work-order data was available. The module should be presented as a read-only demo overview with a simulated plan, not as a live depot-management system.

**Final status: PASS WITH LIMITATIONS.** The verified read-only browser paths and shared snapshot values are consistent after the status-display correction. Live Firebase persistence and several depot workflows are unavailable or unverified as itemized above.
