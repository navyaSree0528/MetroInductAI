# RailSync Synthetic Demo Import Verification

## Implementation

Fleet & Allocation now has a separate **Synthetic Demo Fleet & Maintenance Import** workflow. It uses the paired supplied CSVs, exact-header validation, allowlisted field mappings, row-level preview errors, existing-record conflict checks, duplicate-event detection, confirmation, and per-record results. The original Fleet CSV Update and Maintenance History Import remain separate and unchanged in their UI contracts.

The import maps `SIM-DEPOT-A` and `SIM-DEPOT-B` to the currently configured app demo depot only in this workflow. Both original source depot IDs remain in the original fleet source row or the maintenance event source metadata. The mapping is explicitly labelled as a demo-only association, not a real railway depot relationship.

Fleet rows update existing T-101–T-112 records only; the workflow never creates a missing train. A proposed fleet patch is revalidated against the current record before application and writes only mapped fields. Maintenance history is stored separately and does not itself modify fleet eligibility or certify a train. Source maintenance type/result/status tokens are retained alongside their explicitly mapped application values.

## Source-file verification

| Source file | Parsed records | Unique IDs | Outcome |
|---|---:|---:|---|
| `data/imports/synthetic/railsync_synthetic_fleet_12_trainsets.csv` | 12 | 12 (`T-101`–`T-112`) | All 12 pass the new preview against the configured synthetic demo fleet; all are applied or recognized as unchanged. |
| `data/imports/synthetic/railsync_synthetic_maintenance_events.csv` | 14 | 14 (`ME-001`–`ME-014`) | All 14 pass the preview; every train reference matches a supplied existing train record. |

The files declare `SYNTHETIC`, include simulation-only validation labels and state that the scenario is not an SCR record. Fleet original fields are retained in `syntheticImportSource.sourceFields`. Maintenance fields that need application mappings retain their original tokens, and all remaining values are represented in event fields. Optional blank dates are accepted and preserved as `null`.

Mapping examples:

- Fleet `READY` → application maintenance status `OK`; `MAINTENANCE_DUE`, `INSPECTION_DUE`, and `OVERHAUL_DUE` → `DUE`.
- Fleet `induction_eligible` accepts `True`/`False` case-insensitively and maps to the application readiness boolean; the exact CSV value remains in retained source fields.
- Maintenance source types map through an explicit allowlist to `INSPECTION`, `PREVENTIVE`, or `OVERHAUL`.
- Maintenance source result/state values map through an explicit allowlist. `DUE`, `IN_PROGRESS`, and `OVERHAUL_DUE` map to `NOT_APPLICABLE` as inspection outcomes while retaining their exact source token; they are not reinterpreted as passed inspections.

## Persistence and repeat import

- **Local demo:** writes a versioned snapshot to browser `localStorage` under the configured demo depot key. The app restores that fleet and separate event list after auth state resolves on refresh. This is browser-local persistence, not a database write.
- **Firestore:** available only while Firebase is signed in and the existing trusted depot-write claim is present. Fleet writes are per-train transactions with current-record revalidation; maintenance history uses the existing trusted writer and append-only event records. Partial outcomes are reported per record. The existing Firestore security rules remain claim-gated; constrained source metadata fields were added to the maintenance-event allowlist.
- Local mode is disabled during an authenticated Firebase session so the UI does not silently fall back from a denied Firestore write.
- Re-import recognizes fleet rows as unchanged and event IDs as duplicates. It does not add duplicate trainsets or event records.

The actual CSVs were exercised by the service tests. Re-import after the first local application produced 12 unchanged trains and 14 duplicate maintenance IDs, with the total remaining 12 trains and 14 events. The storage adapter save/load test verified the imported snapshot is available after a reload-style read.

## Tests and checks

- Focused tests for the exact CSV files, source mappings, optional dates, invalid values, duplicate source rows, stale fleet conflict handling, repeat import, train/event links, eligibility separation, and local snapshot reload: **7 passed, 0 failed**.
- Existing fleet CSV parser, maintenance import, and train eligibility regression tests: **43 passed, 0 failed**; combined suite: **50 passed, 0 failed**.
- Existing maintenance persistence tests: **17 passed, 0 failed**.
- Firestore rules emulator suite: **22 tests passed**, including trusted-role boundaries and a new accepted/rejected synthetic source-metadata case. The Firebase CLI then emitted an unexpected post-run error during emulator shutdown/update-check and returned a nonzero command status; the test runner itself reported all 22 tests passed.
- `npm run lint`: passed (`tsc --noEmit`).
- `npm run build`: passed. Existing Vite bundle-size, config-loader and dynamic-import warnings remain.
- `git diff --check`: passed; Git reported line-ending normalization warnings on existing modified files.

## Verification limits

No authorized Firebase account or trusted depot-write claim was available for a real Firestore import, so no production Firestore write was attempted and no cloud persistence is claimed. A browser tab could not connect to the local Vite server on port 3001 during this verification attempt; therefore, browser interaction and real browser refresh were not verified. Local persistence was verified through the storage adapter save/load test, and the app startup path restores that stored snapshot when no Firebase user is signed in.

The source datasets are synthetic demonstration data only. They do not establish genuine Hyderabad MMTS fleet, depot, maintenance, capacity, or eligibility facts.
