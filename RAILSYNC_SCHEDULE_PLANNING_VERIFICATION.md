# RailSync Schedule Planning Verification

## Scope and environment

The Schedule Planning module was inspected and exercised at `http://localhost:3000` in the local Chrome browser. The app reported `LOCAL DEMO · NOT SIGNED IN`; no authenticated Firebase write was possible or attempted. This verification does not establish operational MMTS timetable validity.

## Architecture inspected

- `src/components/SchedulePlanningWorkspace.tsx` — operating-period summary, shared demand chart, train deployment table, eligibility reasons, proposed schedule, and review/simulation controls.
- `src/components/ScheduleTimetableImportPanel.tsx` — ordered station, route/section, and service-stop CSV review. It is local-only and has no persistence callback.
- `src/types/railwaySchedule.ts` — distinct scheduled and actual times, service/timetable metadata, provenance/status and issue contracts.
- `src/services/railwaySchedule.ts` and `src/services/railwaySchedule.test.ts` — timetable validation and explicitly synthetic schedule generation.
- `src/services/mmtsRailwayDataImport.ts` and `src/services/mmtsRailwayDataImport.test.ts` — CSV schema, provenance, date/time, reference and duplicate validation.
- `src/services/scheduleLifecycle.ts` and `src/services/scheduleLifecycle.test.ts` — lifecycle transitions, runtime parsers, immutable simulated versions and persistence error handling.
- `src/services/dataService.ts`, schedule handlers in `src/App.tsx`, and `firestore.rules` — authenticated depot-scoped schedule persistence and trusted depot-write checks.
- `src/services/trainEligibility.ts`, `src/services/aiInductionEngine.ts`, `src/services/planningSummary.ts`, and `src/components/CpSatAllocationComparison.tsx` — eligibility and deterministic planning boundary; CP-SAT is a separate optional allocation comparison.

## Browser workflows tested

- Navigated to Schedule Planning and confirmed the selected period (`08:00 - 09:00`), synthetic demand label, capacity/shortage summary, current deterministic allocation, train-level eligibility table, constraint messages and proposal all rendered.
- Confirmed there was no saved schedule record. The lifecycle panel showed `LOCAL · NOT SAVED`; **Save generated plan** was disabled while signed out.
- Opened the station-reference CSV chooser and selected a temporary invalid-header fixture created only for this check. The preview showed `0 typed records · INVALID` and did not enable route/service import. Opened its validation details and confirmed missing required columns and row issue messages were displayed. The fixture was removed after the check.
- No source-backed current MMTS station/route/service CSV was available for a valid cross-file browser preview. No synthetic fixture was relabelled as MMTS to force a positive result.
- Did not attempt authenticated Save, Submit, Approve, Reject, or Revise actions. No Firebase schedule write was made.

## Validation logic checked

Source inspection and service tests confirmed that the validator:

- Requires timetable metadata and non-empty services; checks effective date ranges and service dates.
- Rejects duplicate service identifiers, missing/unknown station and route references, route/direction mismatch, non-contiguous stop sequence, and origin/destination inconsistencies.
- Requires valid date/timezone data and explicit-offset ISO instants for the full timetable validator; checks missing times, arrival/departure ordering, and positive running time. Actual and scheduled fields remain separate and are selected via `timingKind`.
- Checks a supplied trainset against the supplied fleet and selected-period eligibility evidence; unknown or ineligible assigned trainsets block. Missing eligibility evidence is advisory. Unassigned trainsets are not represented as feasible assignments.
- Checks headway only when an explicit minimum is supplied, trainset time overlaps, and explicit turnaround requirements. It does not invent a headway or turnaround.
- Reports unavailable depot/infrastructure capacity as an advisory limitation rather than inferring platform or track capacity.
- Keeps imported preview provenance unverified and returns `canUseForOperationalPlanning: false`. Import previews never persist or promote a source to verified.

## Data and integration findings

The current schedule table is a period-level deterministic allocation proposal. It is not a detailed, station-by-station train timetable. The import panel is a separate local review tool. The panel explicitly says the 22 October 2021 timetable is historical evidence and is not directly ingested there; imported records are not made current by structural validation. Schedule Overview now presents the displayed demand's existing `PASSENGERS_PER_TRAIN_LOAD_WINDOW` measure rather than labelling that value as passengers per hour.

The app-wide banner distinguishes the Hyderabad Metro Rail GTFS feed as a different metro system and states that verified MMTS demand, timetable, and fleet feeds are not loaded. The active planning method remains deterministic rule-based allocation. CP-SAT is described in the Fleet module as an allocation comparison, not a timetable optimizer. The schedule lifecycle marks its records as simulated and states that review approval is not real authorization, dispatch, or execution. MAPPO remains offline/experimental in the app's planning-status content.

Schedule persistence uses depot-scoped Firestore `schedules` and immutable `versions` documents. Creation and transitions use transactions; the app requires an authenticated Firebase user plus a trusted depot-write claim, and rules restrict writes accordingly. Because the browser was in local demo / signed-out mode, persistence and authorization success were not browser-verified.

## Defect and correction

The parser produced specific missing-header and row issues, but the import UI previously displayed only aggregate status/counts for station and route previews and only an aggregate cross-file status for service previews. Users could see `INVALID` without the existing reason. `ScheduleTimetableImportPanel.tsx` now exposes expandable per-file validation details and expandable cross-file findings with blocking/advisory counts and messages. It uses the existing parser results and validator output; no validation policy or persistence behavior changed.

The browser also showed a unit-label inconsistency: the current planning measure was `PASSENGERS_PER_TRAIN_LOAD_WINDOW`, but the overview labelled the numeric value “passengers / hour.” `SchedulePlanningWorkspace.tsx` now renders the existing demand measure as the supporting label. It does not change forecast values, requirement calculations, or chart data.

## Automated verification

Focused command:

```powershell
npx tsx --test src/services/railwaySchedule.test.ts src/services/mmtsRailwayDataImport.test.ts src/services/scheduleLifecycle.test.ts src/services/trainEligibility.test.ts src/services/planningSummary.test.ts src/services/aiInductionEngine.test.ts
```

Result: **69 passed, 0 failed**.

- `npm run lint` — passed (`tsc --noEmit`).
- `npm run build` — passed.
- `git diff --check` — run after documentation creation; see final response.

Build warnings remain for Vite's `__dirname`/native config loader, chunks exceeding 500 kB, ineffective dynamic imports involving Firebase, and plugin timing. They did not fail the build.

## Remaining limitations

- The browser verified an invalid CSV path and its now-visible messages, not a valid multi-file MMTS timetable import. No current source-backed MMTS CSV inputs were available, and no fake MMTS data was used.
- Browser tests did not establish successful Firebase persistence, trusted-claim authorization, or review actions.
- The import preview is intentionally not persisted or promoted to an operational schedule. The simulated lifecycle concerns the existing period-level allocation plan, not a railway-authorized timetable.
- Station/route data, explicit railway headways/turnaround constraints, fleet-to-service compatibility, and physical depot/platform/track capacity may be missing. A structurally valid result is not proof of operational feasibility.
- Responsive layout, exhaustive empty/error states, and browser console logs were not comprehensively inspected.
