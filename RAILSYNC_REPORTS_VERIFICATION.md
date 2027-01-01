# RailSync Reports Verification

## 1. Existing report architecture

`src/components/ReportsView.tsx` receives the current depot, fleet, deterministic allocation decision, selected demand cycle, shared planning summary, maintenance metrics, current user profile and schedule lifecycle state. The page builds the detailed simulated preview and category-specific CSV rows from those props. `src/services/reportCsv.ts` formats metadata and report rows as quoted CSV with escaped fields. The full PDF is generated client-side in `ReportsView.tsx` with jsPDF; it is a consolidated simulated report, independent of the selected CSV category. Print uses `window.print()` and `src/index.css` limits print visibility to `.report-preview`.

The report reference, creation timestamp, depot and selected operating period are generated/client-provided context. Audit writes use the existing `recordAuditLog` path only when `canPersistAudit` permits; this verification used the local demo profile and did not verify or write a persisted audit record.

## 2. Categories inspected

The browser presented and allowed selection of all seven categories:

| Category | Current data included / limitation |
| --- | --- |
| Fleet | Current application fleet props, maintenance/cleaning/readiness fields and simulated assignment. The app labels the fleet synthetic/unverified. |
| Depot | Depot identity, recorded tracks and configured capacity; not actual physical occupancy or verified stabling use. |
| Demand | Current selected forecast/cycle values and their source/measure; the observed demo snapshot was synthetic. It does not substitute station-entry data for train occupancy. |
| Route Analysis | Exports provenance and validation metadata for demand imports held in the current browser session. With no import present, it reports that no session import or persistent route report snapshot is configured; it does not fabricate route flows. |
| Allocation | Shared planning summary for the selected period; explicitly names the deterministic rule-based allocator and exposes counts/shortages. |
| Schedule | Current saved schedule metadata when available; otherwise the browser showed “No saved schedule record”. The current simulated allocation is not called a saved or authorized schedule. |
| Model Evaluation | Latest versioned offline planning-policy evaluation. The earlier CP-SAT report is kept separate. Forecast-model metrics are not included in this category CSV; they remain in the Model Evaluation workspace. |

## 3. Browser interactions and findings

Tested at `http://localhost:3000`:

- Reports opened from the sidebar and showed the report reference, generated time, depot, operating period and `SIMULATED` status.
- Switched through Fleet, Depot, Demand, Route Analysis, Allocation, Schedule and Model Evaluation; selected-state and CSV button labels updated.
- Route Analysis empty/session state appeared without substituting results and exposed the Route Analysis workspace action.
- Model Evaluation explanation identified the synthetic offline planning comparison and separate earlier CP-SAT artifact. After the refinement, it explicitly says forecast metrics are separate from this CSV.
- The fleet/allocation preview exposed the current 12-record demo fleet, five eligible and allocated trains, 9 deployment and 2 standby shortfalls, maintenance counts and per-train rejection reasons. These match the synthetic planning snapshot, not operational data.
- The schedule preview stated no saved record was available and that the current allocation is a simulated planning snapshot, not dispatch authorization.
- Clicked **Download Model Evaluation CSV** after the scope clarification; the page confirmed `Model Evaluation CSV downloaded · local file only`.
- Clicked **Download Simulated PDF**; the page confirmed `PDF downloaded · local only`.
- Attempted **Print Document**, but print-preview state could not be confirmed through the available browser interaction. CSS inspection confirms the print rules hide the application shell and show `.report-preview` only.

The browser sandbox did not expose either downloaded artifact as a local file that could be opened or read. Therefore the CSV/PDF actions were confirmed by the application success state, but the downloaded outputs themselves were **not** inspected. The CSV formatter output is covered by a unit test; this is not a substitute for inspecting that specific browser download. No screenshot was saved.

## 4. Data accuracy and provenance checks

- Fleet and allocation outputs are derived from the props supplied for the active planning snapshot. They remain clearly labeled as synthetic/unverified and simulated.
- Depot CSV rows distinguish configured capacity from fleet record count; they do not imply physical track occupancy.
- Demand report rows include measure, method and provenance. The preview describes synthetic passenger demand and says it does not establish onboard occupancy. No genuine Hyderabad MMTS passenger observations were present in this browser session.
- Route-report fallback is an explicit empty/session state. Imported records are reported as demand import metadata; GTFS scheduled connections are not represented as observed passenger flows.
- Allocation data identifies the deterministic allocator, period, required train estimate, deployment and standby counts, shortfalls and coverage. CP-SAT is not represented as the selected allocator.
- Schedule text distinguishes the planning snapshot, saved schedule record and dispatch authorization. Historical and imported schedules are not promoted to current operational service.
- Evaluation export rows carry the Task 4B v2 artifact reference and synthetic provenance, with the earlier CP-SAT comparison identified as separate. MAPPO remains offline and experimental.
- Null/unknown values in planning summary rows are serialized as blank CSV values; the consolidated PDF uses “Unavailable”/“unknown” for unavailable planning values. Neither export should interpret those as measured zero.

## 5. Defects and changes

1. The Model Evaluation category explanation said a “synthetic evaluation” was included without saying it was specifically the planning-policy comparison. That CSV did not include XGBoost forecast metrics. The category explanation and its CSV rows now state the evaluation scope and explicitly say forecasting metrics are separate.
2. CSV export audit events used the action label `FLEET_CSV_EXPORTED` for every category. The event label is now `REPORT_CSV_EXPORTED`; category and file details remain in the existing audit details field. Authorization and persistence behavior are unchanged.
3. No source-backed defect was found in the current fleet/demand/route/schedule preview calculations during this inspection. No report generation algorithm, forecasting or planning calculation was changed.

## 6. Automated verification

- Frontend report and related regression tests: **60 passed, 0 failed**. Command: `npx tsx --test src/components/ReportsView.test.tsx src/services/reportCsv.test.ts src/services/planningSummary.test.ts src/services/fleetMaintenanceMetrics.test.ts src/services/trainEligibility.test.ts src/services/hyderabadDemandIngestion.test.ts src/services/hyderabadDemandAggregation.test.ts src/services/hyderabadDirectionSegmentAnalysis.test.ts src/services/offlinePlanningEvaluation.test.ts`. The Reports test required temporary dummy Firebase values in the test process because the repository intentionally fails fast without local Firebase configuration; no environment file was edited, and those process variables were cleared after the run.
- CSV formatter test verifies column headers, category metadata, operating period, provenance and CSV escaping.
- No dedicated PDF-generation test exists in the repository. The browser showed a PDF success state, but artifact contents could not be opened/inspected here.
- `npm run lint` — passed (`tsc --noEmit`).
- `npm run build` — passed. Existing warnings: Vite config `__dirname` compatibility, large minified chunk, and ineffective Firebase/firestore dynamic imports.
- `git diff --check` — passed; only existing LF-to-CRLF advisories were emitted.

## 7. Remaining limitations

- Browser CSV and PDF downloads could not be opened from the isolated browser download area. Their output content is not claimed as browser-verified.
- Print preview could not be confirmed interactively; only its CSS visibility/page rules were inspected.
- No dedicated PDF-generation test exists.
- Route reports are session-scoped demand-import metadata, not persisted route-analysis reports. No route report was available in the tested browser session.
- No authenticated Firebase audit write was performed; browser used local demo mode. The workflow’s trusted authorization boundary was not changed.
- Data shown in the demo fleet/planning snapshot is synthetic and unverified; it is not current railway operational evidence.
