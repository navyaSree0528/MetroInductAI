# RailSync Hyderabad-Only Browser Verification

**Verification date:** 2026-12-31  
**Application:** `http://localhost:3000/`  
**Browser:** Google Chrome on Windows  
**Observed viewport:** approximately 1536 × 816 px  
**Authentication:** Local demo, signed out; no trusted depot claims

## Verdict

**PASS WITH ISSUES.** All eight requested modules rendered and were navigable. The visible application consistently distinguished the Hyderabad MMTS research scope from the HMRL network and labelled the demo fleet/planning data as synthetic or unverified. No verified MMTS passenger, timetable, or fleet feed was presented as loaded. The browser console did show a repeated Recharts zero-dimension warning, and the Dashboard demand chart merits a focused follow-up. CSV/PDF download contents and unsupported import cases were not verified in the browser.

No application source, data, or configuration files were changed during this verification. This report is the only file created for Task 20.

## Module checks

| Module | Browser result | Geographic/provenance observations |
| --- | --- | --- |
| Dashboard | Rendered and navigated successfully. | Banner states Hyderabad MMTS scope, synthetic fleet/planning, HMRL as a separate system, and no verified MMTS demand/timetable/fleet feed. The demand KPI and chart are labelled synthetic. |
| Demand Forecast | Rendered and navigated successfully; synthetic forecast chart was visible. | Dataset 03 and its XGBoost evaluation are labelled synthetic/offline. HMRL reference ingestion identifies the separate HMRL registry and says uploaded counts remain unverified. Historical BMRCL metrics are explicitly identified as a BMRCL station-entry proxy, not operational validation. Actual-vs-predicted MMTS comparison is pending; no MMTS XGBoost model is represented as available. |
| Route Analysis | Rendered; HMRL network validation completed as `VALID WITH WARNINGS`. | Page identifies HMRL Hyderabad Metro Rail and explicitly says it is not MMTS route/timetable data. It showed 3 GTFS routes, 57 parent stations, 117 platform stops, 6 GTFS directions, 37 patterns, 112 directed connections, and 70,819 accepted / 0 rejected feed rows. Passenger OD, segment flow, and route-load panels stated that demand was unavailable; GTFS alone was not treated as passenger flow. |
| Fleet & Allocation | Rendered and navigated successfully. | Fleet banner labelled the 12 records synthetic/unverified. The deterministic rule-based allocator was identified as active; MAPPO was described as offline/experimental. Eligibility, allocations, and shortages were presented as a simulated snapshot. The 50,000 km value was labelled an illustrative project threshold. |
| Schedule Planning | Rendered and navigated successfully. | Demand was labelled synthetic and as passengers per train-load window. The timetable register was marked local preview/not persisted. The plan and review lifecycle were marked simulated; the page stated that it is not dispatch authorization. |
| Model Evaluation | Rendered and navigated successfully. | Saved historical XGBoost/BMRCL proxy metrics were labelled historical, with the BMRCL station-entry proxy disclaimer. Synthetic held-out evaluation was separately labelled. MAPPO results were labelled experimental/not live and described as synthetic simulator results; the displayed comparison did not claim MAPPO superiority. |
| Reports | Rendered and navigated successfully. | Report was marked `SIMULATED`, unverified, and generated from synthetic demonstration fleet/planning inputs. Report content identified synthetic demand, configured assumptions, unavailable saved schedule, and no operational authorization. A report-category selection from Allocation to Depot updated the selected state and the CSV action label. |
| Depot Management | Rendered and navigated successfully. | The single depot and its trainset membership were labelled synthetic/unverified. Physical occupancy and available capacity were unavailable rather than inferred from register membership. The page stated that inspection/work-order records were unavailable and that the MMTS validation preview keeps rows local. |

## Navigation and interactions exercised

- Opened all eight requested modules from the sidebar: **8/8 rendered**.
- Waited for the HMRL GTFS validation state to resolve and inspected network, service-calendar, provenance, and passenger-demand availability sections.
- Inspected the synthetic 24-hour forecast visualization and the Dashboard demand/capacity visualization.
- Switched the Reports category from Allocation to Depot. The selected-category status and CSV button label changed to Depot.
- Inspected available local CSV preview and validation boundaries on Demand Forecast, Schedule Planning, and Depot Management without selecting or uploading a file.
- Did not use any non-project data, submit operational data, change fleet state, or attempt authenticated writes.

## Console and rendering findings

Chrome DevTools Console showed no uncaught JavaScript exception in the visible console output. It showed a Recharts warning saying the chart width/height was zero; DevTools reported this warning repeated **62 times**. The warning appeared during this browser session after chart-bearing modules had been visited and the DevTools dock changed the available viewport width. No failed-request conclusion is made because the Network panel was not audited.

The Dashboard screenshot showed the 24-hour chart and its 18:00 peak marker, but most of the blue demand trace appeared close to the lower axis. The Demand Forecast page’s synthetic chart rendered visibly. The Dashboard trace was not quantitatively compared to the generated series in-browser, so record this as a **possible chart rendering/readability defect**, not as proof of a geographic-data leak or incorrect calculation.

## Checks not performed

- No MMTS/HMRL/BMRCL/MTA/unknown-source CSV was uploaded. No safe, controlled browser fixture was available; source rejection behavior was covered by automated tests instead.
- CSV and simulated PDF actions were not successfully verified as downloads, and no exported file was opened or inspected. Print was not invoked.
- Browser search/filter controls, timetable file selection, depot workflows, OCR, and AI Assistant were not exhaustively exercised.
- Responsive behavior below the observed desktop viewport was not tested.
- Firebase persistence, trusted-claim authorization, live backend connectivity, Gemini, and operational MMTS data access were not validated in this browser session.
- No screenshot file was saved; browser screenshots were inspected in-session.

## Automated verification

| Command | Result |
| --- | --- |
| `npx tsx --test src/services/geographicProvenance.test.ts src/services/mmtsRailwayDataImport.test.ts src/services/hyderabadDemandIngestion.test.ts src/services/hyderabadForecastApi.test.ts src/services/hyderabadDemandPlanningIntegration.test.ts src/services/reportCsv.test.ts` | **33 passed, 0 failed** |
| `ml/.venv/Scripts/python.exe -m pytest tests/test_provenance.py tests/test_hyderabad_forecasting.py tests/test_hyderabad_evaluation.py tests/test_xgboost_experiment.py` (from `ml/`) | **36 passed** |
| `npm run lint` | **Passed** (`tsc --noEmit`) |
| `npm run build` | **Passed**. Existing warnings: Vite native config uses `__dirname`; several chunks exceed 500 kB; Firebase modules are both statically and dynamically imported. |
| `git diff --check` | **Passed**; Git emitted existing LF-to-CRLF normalization notices for already-modified files. |

## Remaining issues and readiness boundary

1. **Medium — chart rendering warning:** investigate the repeated Recharts zero-width/height warning across chart-bearing pages, including whether hidden/resized chart containers need a stable measured size.
2. **Medium — Dashboard chart readability:** repeat the Dashboard chart check at a stable viewport and compare its rendered series against the generated demand values before treating the apparent near-baseline trace as a confirmed calculation defect.
3. **Unverified — export and upload workflows:** verify using controlled non-operational fixtures and inspect downloaded output in a follow-up browser session.
4. **Data dependency:** genuine MMTS passenger observations, current timetable, source-backed fleet/depot/maintenance data, and a compatible validated model remain unavailable in the loaded application state.

The browser evidence supports geographic separation and transparent synthetic/unavailable states in the inspected views. It does **not** establish genuine Hyderabad MMTS operational validation, MMTS model performance, production authorization, or complete browser workflow coverage.
