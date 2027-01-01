# RailSync Fleet & Allocation Verification

## Scope and environment

Verification covered the existing Fleet & Allocation screen at `http://localhost:3000` in Google Chrome, focused frontend regression tests, lint, and a production build. The displayed fleet and planning inputs are synthetic demonstration data and are explicitly labelled unverified. They are not evidence of current Hyderabad MMTS operations.

## Components and services inspected

- `src/components/FleetAllocationPage.tsx` — fleet register, filters, train details, allocation summary, planning-method selector, and Maintenance & Readiness content.
- `src/components/FleetReadinessWorkspace.tsx` and `src/components/FleetReadinessWorkspace.test.tsx` — per-train readiness assessment presentation.
- `src/components/HighMileageModule.tsx` — maintenance radar and maintenance-related controls.
- `src/components/CpSatAllocationComparison.tsx` — optional comparison UI and snapshot compatibility checks.
- `src/services/trainEligibility.ts` — assignment eligibility authority and hard restrictions.
- `src/services/fleetMaintenanceMetrics.ts` — separate maintenance status, mileage, eligibility-block, and maintenance-holding counts.
- `src/services/planningCoordinator.ts`, `src/services/planningSummary.ts`, `src/services/dashboardMetrics.ts`, and `src/services/aiInductionEngine.ts` — planning snapshot, derived counts, and deterministic allocation.
- `src/services/cpSatOptimizationApi.ts` and its tests — comparison request construction, response validation, timeout and error handling.
- Related fleet-readiness, maintenance, planning, allocator, dashboard, and CP-SAT tests listed below.

## Browser interactions tested

- Opened Fleet & Allocation through application navigation and confirmed its fleet, readiness, allocation, and maintenance sections rendered.
- Searched for `T-109`; the register filtered to one of 12 trainsets. Opened its details and checked mileage, maintenance due date, certificate, operational availability, recorded assignment, cleaning, and provenance.
- Used the operational-readiness filter and recorded-assignment filter. They produced 9 of 12 operationally-ready records and 7 of 12 records with a recorded `DEPLOYED` status, respectively.
- Used the Maintenance records filter; it showed 3 of 12 records.
- Selected the CP-SAT comparison method and invoked **Run CP-SAT comparison**. The screen displayed `CP-SAT optimization request failed.` The current deterministic allocation remained visible. A successful solver response was not verified.
- Refreshed the page after the label clarification and confirmed the filters are named **Operational readiness: ready** and **Operational readiness: not ready**, and the register heading is **Operational Readiness**.

The browser pass did not exercise every possible loading/empty/error state, mobile viewport, maintenance write, or authenticated workflow. Browser developer-console inspection was not performed, so this report makes no claim that the console was error-free.

## Data consistency checks

The observed planning snapshot contained 12 train records. The shared eligibility assessment classified 5 as ready and 7 as blocked, with 0 needing data. The active deterministic allocation showed 5 deployed, 0 standby, a deployment shortage of 9, and a standby shortage of 2. Its displayed deployment IDs were T-105, T-103, T-106, T-101, and T-107; standby was empty. The same view showed 3 trains in maintenance holding.

Maintenance figures remained separate: 2 marked DUE, 0 marked OVERDUE, 1 at or above the illustrative 50,000 km project threshold, 3 blocked by maintenance-related eligibility, and 3 in maintenance holding. The 50,000 km figure is labelled an illustrative project setting, not an approved railway standard.

The operational-readiness flag, eligibility result, historical/recorded assignment status, and current simulated allocation are distinct fields and concepts. In this snapshot, 9 records had the raw operational-readiness flag set, while only 5 passed eligibility. Seven records carried a recorded `DEPLOYED` assignment status, while the current simulated plan deployed 5. The screen presents these as different measures; they must not be read as contradictory current allocations.

Train detail inspection confirmed examples of eligibility restrictions: T-109 had `UNAVAILABLE` operational availability despite a recorded `DEPLOYED` status; T-104 was `DIRTY` and not operationally ready; and T-111 had a critical maintenance hold. T-102 and T-110 were among the maintenance-restricted records. None appeared in the displayed active deployment assignment list. The eligibility evaluator remains the authority; this task did not alter its rules or the deterministic allocator.

## Defect found and correction

The fleet register filter and corresponding column used the short label **Readiness**, although they represented the `operationalReadiness` field rather than the eligibility assessment. This could lead a user to confuse an operational-readiness flag with assignability. The filter labels and table heading were clarified to **Operational readiness**. No filter behavior, business calculation, or planning state was changed.

## CP-SAT comparison result

The UI accepted the comparison action but displayed `CP-SAT optimization request failed.` The API adapter targets `POST /api/v1/optimization/cp-sat/allocate` at the configured backend base URL (default `http://127.0.0.1:8000`), and surfaces a bounded server detail or a generic request-failed message. The browser evidence did not identify the underlying cause, so endpoint availability and successful CP-SAT comparison remain unverified. The comparison is optional and does not replace or persist the active deterministic plan. Automated request-construction and adapter tests passed; they do not establish that a live solver service was reachable.

## Automated verification

Focused tests were run with:

```powershell
npx tsx --test src/services/trainEligibility.test.ts src/services/fleetMaintenanceMetrics.test.ts src/services/fleetReadinessAssessment.test.ts src/services/futureFleetReadinessMonitoring.test.ts src/services/fleetPreparationRecommendations.test.ts src/services/fleetAvailabilityWhatIf.test.ts src/services/cpSatOptimizationApi.test.ts src/services/planningSummary.test.ts src/services/planningAgents.test.ts src/services/marlSimulationEnvironment.test.ts src/services/aiInductionEngine.test.ts src/components/FleetReadinessWorkspace.test.tsx src/services/dashboardMetrics.test.ts
```

Result: **135 passed, 0 failed**. There is no dedicated `FleetAllocationPage` component test in this focused set.

- `npm run lint` — passed.
- `npm run build` — passed.
- `git diff --check` — run for the final working-tree diff; see final response for its result.

The build emitted existing warnings about Vite configuration (`__dirname` and native config loading), a Firebase static/dynamic import, chunk size over 500 kB, and plugin timing. No build error occurred.

## Remaining limitations

- All observed fleet and planning records are synthetic and unverified; the screen is suitable for demonstrating prototype behavior, not operational fleet status.
- A successful live CP-SAT comparison was not verified; the attempted request produced the explicit failure alert. No cause was inferred from that message.
- The browser pass was not exhaustive for responsive layouts, all filters, loading and empty states, signed-in writes, or browser console logs.
- Counts and restrictions are tied to the observed synthetic planning snapshot and can vary with the selected period or current application state.

## Conclusion

The browser-checked Fleet & Allocation view presented its synthetic records and deterministic planning results with distinct eligibility, operational-readiness, recorded-assignment, and maintenance meanings. The only code correction was a presentation-label clarification. Automated focused tests, lint, and build passed. Optional CP-SAT live execution remains unverified after the browser request failure.
