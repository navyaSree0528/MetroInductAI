# RailSync Final Demonstration Readiness

## Result

**PASS WITH LIMITATIONS for local demo mode.** The paired synthetic fleet and maintenance import was confirmed in the browser and restored after refresh. The planning workflow and module navigation rendered in the local application. No authenticated Firestore writes or live Gemini responses were verified.

## Synthetic fleet and maintenance import

- Imported the supplied `data/imports/synthetic/railsync_synthetic_fleet_12_trainsets.csv` and `data/imports/synthetic/railsync_synthetic_maintenance_events.csv` through **Synthetic Demo Fleet & Maintenance Import**, using **Local demo** mode.
- Preview: 12 fleet rows ready, 0 fleet conflicts/invalid rows, and 14 maintenance rows ready with 0 duplicates or invalid rows.
- Confirmation result: **26 saved** = 12 fleet records + 14 maintenance events; 0 unchanged, 0 duplicate, 0 failed/skipped.
- After browser refresh and reopening Fleet & Allocation, the fleet register showed **12 of 12** trainsets and the separate maintenance history showed **14 events**. Event IDs ME-001 through ME-014 and their trainset links were visible; for example, ME-013 → T-102 and ME-014 → T-110.
- Maintenance history remains separate from current fleet status and does not itself alter eligibility. The imported fleet fields are the separate, explicitly confirmed fleet portion of the combined import.
- Root cause of the earlier zero-event view: no paired import had yet populated the browser-local synthetic demo snapshot. Local demo mode does not pre-seed these 14 events into the distinct Firestore-only maintenance import view.
- Repeat-import idempotence was covered by the existing automated service test (`repeated import does not duplicate trainsets or maintenance event IDs`, passed). A second paired file import was **not** performed in the browser during this pass.
- Persistence is browser-local only, not Firestore. The snapshot is available after refresh in the same browser profile; clearing browser storage or using another browser/profile can remove or hide it.

## End-to-end and module verification

The browser showed the selected operating period **08:00–09:00** across Dashboard, Demand Forecast, Fleet & Allocation, Schedule Planning, and Reports.

- The rule-based allocation assigned **T-105, T-107, T-103, T-101**. Schedule Planning and Reports showed the same four train IDs, period and simulated allocation.
- Both planning views reported a shortage of **10 deployment** and **2 standby** trainsets. The selected-period eligibility view showed 4 eligible out of 12; ineligible records such as dirty T-104, unavailable T-109 and maintenance-held records were not assigned.
- Demand Forecast distinguished the synthetic passengers-per-train-load-window planning scenario from Dataset 03's synthetic station-hour activity experiment. It explicitly stated that station activity is not converted into train demand; historical actual-vs-predicted comparison remained pending.
- Reports reflected the same 11,660 passenger/load-window estimate, 4 eligible/allocated trains, capacity assumptions, shortage and fleet maintenance metrics. Report status remained simulated and unverified.
- Dashboard, Demand Forecast, Route Analysis, Fleet & Allocation, Schedule Planning, Model Evaluation, Reports and Depot Management rendered. OCR Ingestion opened the maintenance document preview, which identifies local preview-only behavior and unsupported scanned-image OCR. The AI Assistant opened but showed **Gemini key not configured** and disabled sending.
- Route Analysis identified HMRL as a separate Hyderabad Metro Rail network, not MMTS, and showed passenger-demand unavailable states rather than substituting unrelated passenger data.
- Schedule Planning presented a simulated proposal, not dispatch authorization. No saved schedule was present in the local demo session.
- Browser console and network panels were not inspected in this pass; no claim is made that all console or API errors are absent.

## Python provenance correction

The Dataset 03 synthetic experiment artifact's `geography` value was only `HYDERABAD`, while its target dataset and test scope are Hyderabad MMTS. The artifact value was made explicit as `Hyderabad MMTS (synthetic scenario)`. The artifact still identifies `dataset_designation=SYNTHETIC`, `data_provenance=SYNTHETIC`, `transport_system=SYNTHETIC_SCENARIO`, and demonstration-only use. This corrects geographic wording; it does not assert observed MMTS data.

## Verification

| Check | Result |
|---|---|
| Targeted Firebase-dependent frontend tests | **6 passed, 0 failed** (`firebaseAuthGate`, `DepotManagementWorkspace`, `ReportsView`); used disposable process-level Firebase test values, with no credentials or tracked test configuration |
| Frontend suite | **480 tests: 479 passed, 0 failed, 1 skipped**; Firestore emulator rules test file was run separately |
| Python focused synthetic demand tests | **10 passed** |
| Python suite | **325 passed**, with one Starlette/httpx deprecation warning; `PYTHONPATH=ml` was set so an unrelated MTA investigation test could import the repository's `ml/scripts` module |
| Firestore rules tests | **22 passed, 0 failed** in the local emulator. Firebase CLI then exited nonzero during post-test shutdown/update-check handling (network/config-store permission warning); test assertions completed successfully |
| `npm run lint` | **Passed** |
| `npm run build` | **Passed**; existing Vite config-loader, large-chunk and ineffective dynamic-import warnings remain |
| `git diff --check` | **Passed**; Git emitted existing LF/CRLF normalization warnings |

No production Firebase values were supplied. Firebase security rules were not changed by this task; `firestore.rules` was already modified in the pre-existing working tree and was preserved.

## Files changed in this task

- `ml/src/metroinduct_ml/mmts_synthetic/forecasting.py` — clarified synthetic artifact geography.
- `RAILSYNC_FINAL_DEMONSTRATION_READINESS.md` — this report.

All other pre-existing working-tree changes were preserved.

## Remaining limitations

- Firestore persistence requires a Firebase-authenticated user with the trusted depot-write claim. This was not available in the local browser session, so no production Firestore write or retrieval claim is made.
- Local synthetic demo data is scoped to the current browser storage and configured demo depot.
- Gemini replies require the backend `METROINDUCT_LLM_API_KEY`; it was not configured.
- Genuine MMTS passenger observations, current timetable, verified fleet/maintenance records and onboard train-load measurements remain unavailable. The current demonstrated planning data and schedule are synthetic/unverified and are not operationally validated.
- MAPPO remains offline and experimental; the deterministic rule-based allocator remains active.
