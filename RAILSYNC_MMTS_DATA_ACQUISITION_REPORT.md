# RailSync Genuine Hyderabad MMTS Data Acquisition and Source Investigation

**Research date:** 2026-12-31  
**Scope:** Hyderabad Multi-Modal Transport System (MMTS), Telangana. This report distinguishes source evidence from repository files and does not promote HMRL, BMRCL, MTA, or synthetic data to MMTS observations.

## 1. Executive summary

The repository contains historical MMTS reference material, synthetic demand and fleet data, and a separate HMRL GTFS feed. It does **not** contain a genuine, row-level Hyderabad MMTS passenger-demand dataset suitable for XGBoost training. It also does not contain source-backed current MMTS fleet, depot, maintenance, train-load/occupancy, or actual-running data.

A source search found two useful additional records outside the repository:

1. An official CAG audit chapter, *Report No. 6 of 2007 (Railways), Chapter 4: Planning, Execution and Utilisation of MMTS, Hyderabad*. It reproduces historical aggregate MMTS passenger counts for 2003–04 to 2005–06 and some station-level averages. This is genuine, official historical evidence at report-summary granularity, not a machine-readable hourly training dataset.
2. A Telangana Open Data MMTS GTFS listing, with a historic archived feed identified by Transitland as covering **2019-04-01 through 2020-04-01** and fetched on 2020-11-17. It is useful historical scheduled network/service data, not passenger demand or proof of current service. The current source URL timed out in Transitland’s latest fetch; a 2019 Open Data Telangana announcement described email-based access. No GTFS archive was downloaded in this task.

The 2021 SCR timetable and station/route extractions were already present and verified under earlier tasks, so they were not reacquired or duplicated. No new raw data file was acquired. The operating shell could not resolve `saiindia.gov.in` during the CAG download attempt; browser retrieval was also unavailable through the local browser control. The source is therefore documented as publicly discoverable but **not locally acquired**.

**Genuine MMTS model readiness:** not ready. The CAG figures are sparse annual/daily aggregates over old years and cannot support a valid time-series training/evaluation split. GTFS and timetable fields describe scheduled service, not passenger observations. No XGBoost training was run.

## 2. Inspection scope and existing repository state

Reviewed the provenance and migration reports, Dataset 01/02/05 validation reports, Dataset 03 docs/data/status, MMTS templates and source inventory, raw data inventory, relevant frontend/service and Python model boundaries.

Key local findings:

- `RAILSYNC_DATASET_PROVENANCE_AUDIT.md` and `RAILSYNC_HYDERABAD_ONLY_MIGRATION_REPORT.md` classify the old BMRCL-proxy model, synthetic Dataset 03 experiment, HMRL GTFS, synthetic planning records, and historical MMTS references separately. Their boundaries remain unchanged.
- Dataset 01 has 26 station identities and 70 route-stop mappings. The source-derived identity and mapping basis is historical; the 26 coordinates are secondary-source-only, not surveyed/official railway coordinates. The report preserves the HTCY/HCTY variation.
- Dataset 02 has four project-assigned 2021 route sequences and 66 consecutive section pairs. All section distances remain blank/UNVERIFIED. Its 2019 source-KM CSV preserves 26 printed source records, but no pairwise distances are claimed.
- Dataset 05 has the retained official 2021 PDF and extracted historical service/stop-time tables: 56 service columns, 1,014 stop-time rows, 45 services/1,003 rows independently verified, and 11 HCTY references unresolved. All records are explicitly historical and current status unverified.
- Dataset 03 files are project-generated synthetic station activity, OD and section-load scenarios. They are not observations.
- `data/raw/hmrl_gtfs/2026-12-01/` is HMRL Hyderabad Metro GTFS. It remains separate from MMTS and is not passenger count data.
- `data/templates/mmts/` contains header-only contracts, not operational records.
- `src/services/aiInductionEngine.ts`, `src/services/demandForecastService.ts`, `src/services/trainEligibility.ts`, `src/services/dataService.ts`, `src/services/railwaySchedule.ts`, and `ml/src/metroinduct_ml/{experiments,mmts_synthetic,hyderabad,api/routes}` show synthetic active planning, eligibility/persistence boundaries and separate research forecast pipelines. The dedicated Hyderabad forecast path does not fall back to BMRCL. XGBoost is not connected to train allocation.

### Files inspected

- `RAILSYNC_DATASET_PROVENANCE_AUDIT.md`
- `RAILSYNC_HYDERABAD_ONLY_MIGRATION_REPORT.md`
- `data/processed/station_master/{mmts_station_master_final.csv,mmts_station_route_mapping_final.csv,final_station_master_validation_report.md}`
- `data/processed/route_sections/{mmts_routes_final.csv,mmts_route_sections_final.csv,mmts_2019_source_km_values.csv,dataset_02_documentation.md,final_dataset_02_validation_report.md,route_section_source_audit.md,route_section_official_research.md,mmts_2019_kilometer_verification.md}`
- `data/processed/timetable/{mmts_2021_train_services.csv,mmts_2021_stop_times.csv,dataset_05_extraction_report.md,dataset_05_validation_report.md,dataset_05_independent_verification_report.md,dataset_05_manual_review_manifest.csv}`
- `data/processed/passenger_demand/synthetic/{synthetic_station_demand.csv,synthetic_od_demand.csv,synthetic_section_loads.csv,dataset_03_documentation.md,dataset_03_validation_report.md,dataset_03_xgboost_integration_status.json,simulation_parameters.json}`
- `data/raw/hmrl_gtfs/2026-12-01/{agency.txt,feed_info.txt,routes.txt,stops.txt,trips.txt,stop_times.txt,calendar.txt,shapes.txt,fare_rules.txt,fare_attributes.txt}`
- `data/raw/timetable/mmts_timetable_2021.pdf` and `data/raw/station_master/mmts_timetable_2021.pdf` (existing source copies)
- `data/templates/mmts/{SOURCE_INVENTORY.md,DATA_DICTIONARY.md,stations.csv,routes_sections.csv,depots.csv,trainsets.csv,services_timetable.csv,maintenance_events.csv,passenger_observations.csv}`
- `src/App.tsx`, `src/services/aiInductionEngine.ts`, `src/services/demandForecastService.ts`, `src/services/trainEligibility.ts`, `src/services/dataService.ts`, `src/services/railwaySchedule.ts`, `src/services/hyderabadMetroGtfsSource.ts`, `src/services/hyderabadMetroGtfs.ts`, `src/services/historicalDemandPipeline.ts`, and their relevant page components.
- `ml/docs/historical-demand-dataset-strategy.md`, `ml/docs/hyderabad-xgboost-forecasting.md`, `ml/src/metroinduct_ml/experiments/runner.py`, `ml/src/metroinduct_ml/mmts_synthetic/dataset.py`, `ml/src/metroinduct_ml/hyderabad/forecasting.py`, `ml/src/metroinduct_ml/api/routes/hyderabad_forecasts.py`, and `ml/scripts/train_mmts_synthetic_xgboost.py`.

## 3. Sources investigated

| Source | Publisher / identity | Date and coverage | Access / license evidence | What it establishes | Classification and project disposition |
|---|---|---|---|---|---|
| [SCR 2021 MMTS timetable](https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1634899585234-mmts-2021.pdf) | South Central Railway; Hyderabad MMTS | PDF says 22 Oct 2021; station-wise timetable/service columns | Public official SCR page/PDF; no license terms established in the project audit | Historical scheduled services and printed timings. It says 56 services restored at the time and remaining services would be notified later. | **VERIFIED OFFICIAL MMTS DATA** for historical timetable evidence only. Already retained and extracted locally; not current timetable or actual running data. |
| [SCR 2019 MMTS timetable](https://scr.indianrailways.gov.in/uploads/files/1562405018637-MMTS.TT-2019.pdf) | South Central Railway; Hyderabad MMTS | Marked updated 01-07-2019; station-wise schedule and `KMs` column | Public official PDF URL; no license terms established in the project audit | Historical timings and printed KM values, whose convention is unresolved in project verification. | **VERIFIED OFFICIAL MMTS DATA**, historical. The extracted source KM values are in Dataset 02; do not infer pairwise distances. Original PDF was not found in this repository listing. |
| [CAG Report No. 6 of 2007 (Railways), Chapter 4](https://saiindia.gov.in/uploads/old_reports/union/union_performance/2006_2007/Railways/Report_no_6/chap_4.pdf) | Comptroller and Auditor General of India; chapter specifically titled MMTS, Hyderabad | Report covers historic project/operations; explicit service/passenger figures for FY 2003–04, 2004–05, 2005–06 and station examples | Public official audit PDF URL. Reuse/license terms were not separately established. | Aggregated daily carried-passenger counts: 13,104, 25,486 and 35,770 for those years; 56 services vs 176 projected; capacity utilisation range 12.73–25.57%; station examples Arts College ~706/day and Necklace Road 533/day. These are historical values quoted in the audit, not raw observations or current demand. | **VERIFIED OFFICIAL MMTS DATA** at published audit-summary granularity. Newly discovered online; **not acquired locally** because the execution environment could not resolve the source host. Not usable for hourly XGBoost training. |
| [Telangana IT Department Annual Report 2020–21, Open Data section](https://telangana.gov.in/wp-content/uploads/2023/05/Telangana-IT-Department-Annual-Report-2020-21.pdf#page=53) | Government of Telangana, IT/E&C Department | FY 2020–21 | Public official report | Says Telangana Open Data hosted high-value sources including SCR (MMTS), and reports 82 MMTS GTFS downloads in its displayed snapshot. It confirms a data offering existed; it is not the feed itself. | **OFFICIAL HYDERABAD MMTS DATA** as catalog/publication evidence only; not a passenger dataset, GTFS payload, or proof of currentness. |
| [Telangana Open Data MMTS GTFS listing](https://data.telangana.gov.in/dataset/gtfs-mmts-hyderabad) | Government of Telangana portal, MMTS feed listing | 2019-era listing; portal announcement said feeds were intended for quarterly updates | 2019 Open Data Telangana announcement described email-ID submission to obtain HMRL/MMTS GTFS; current portal page could not be opened by the web tool. | Existence of a GTFS distribution path, not proof that the current URL works or that an updated feed is available. | **ACCESS RESTRICTED / UNAVAILABLE FOR THIS RUN**. No form was submitted and no file acquired. |
| [Transitland MMTS feed record](https://www.transit.land/data/feeds/f-mmts~hyderabad) | Transitland third-party archive of a feed attributed to Hyderabad MMTS; source URL points to Telangana Open Data | Archived GTFS version fetched 2020-11-17; service dates 2019-04-01 to 2020-04-01 | Transitland metadata says redistribution is allowed with required attribution “Contains data provided by MMTS”; feed ZIP download requires a Transitland plan that includes feed-version downloads. Its latest fetch of Telangana source timed out. | A historically archived MMTS GTFS version and its date/service window. It is static scheduled network/service data, not observed ridership. | **VERIFIED SECONDARY MMTS DATA** for archive metadata only. Download not available to this run; not current service data. |
| [SCR MMTS Timings offering](https://scr.indianrailways.gov.in/offerings/schemes-and-services/preview/1114) | South Central Railway | Page is a live offering index; page metadata is not a timetable effective date | Official page URL, but browser tool could not open it directly | Confirms SCR has an MMTS Train Timings offering entry; no complete current timetable was independently obtained. | **UNAVAILABLE / CURRENT STATUS UNVERIFIED** for complete current station-wise timetable. |
| [SCR press-release index](https://scr.indianrailways.gov.in/documents/press-release/view/1436) | South Central Railway | Index reviewed on 2026-12-31; lists PR No. 191 dated 20-06-2026, “Cancellation of MMTS Trains” | Public official press-release index | Current-period MMTS service notices exist, but the index alone does not specify a full service master/timetable. | **VERIFIED OFFICIAL MMTS DATA** for a notice listing only; the notice is not a full timetable. |
| [SCR contact directory](https://scr.indianrailways.gov.in/connect/directory/preview/867) | South Central Railway | Directory page last reviewed 28-05-2026 | Public official directory | Identifies Hyderabad Division and passenger transport/commercial contacts for an authorized data request. | Official contact route, not a dataset. |
| [Lok Sabha answer on MMTS](https://sansad.in/getFile/loksabhaquestions/annex/175/AS402.pdf?source=pqals#page=2) | Ministry of Railways / Parliament of India | Answered 24-03-2021 | Public official parliamentary answer | Identifies Hyderabad MMTS as a suburban railway system and describes responsibility/cost-sharing context. No passenger row data. | Official context, not a demand dataset. |
| [2026 Telangana MMTS policy announcement](https://www.newindianexpress.com/cities/hyderabad/2026/Mar/27/mmts-frequency-to-be-increased-says-cm-revanth-reddy) | The New Indian Express reporting on Telangana CM review | 26–27 Mar 2026; Hyderabad MMTS | Secondary news source | Reports directions to review frequency/punctuality and prepare a study; no data table or current timetable. | **VERIFIED SECONDARY MMTS DATA** only as a reported policy announcement; not an operational feed or observations. |
| Repository HMRL feed | HMRL, Hyderabad Metro Rail; not MMTS | Local snapshot path `data/raw/hmrl_gtfs/2026-12-01/`; feed metadata is in local GTFS files | Existing local feed | Separate metro agency network schedules/stops. No passenger counts. | **OFFICIAL HYDERABAD METRO DATA — NOT MMTS**; preserved and excluded from MMTS dataset inventory/training. |
| Dataset 03 and app fleet/planning fixtures | RailSync project generators | Synthetic periods/assumptions | Local project files | Reproducible synthetic station activity, OD/section scenarios, fleet and planning values. | **SYNTHETIC**; retained only for clearly labelled pipeline development/demo. Not genuine data. |

### Web retrieval and acquisition attempt

- Shell HEAD request to the public CAG PDF failed with `No such host is known (saiindia.gov.in:443)`. This is an environment DNS/network limitation, not evidence that the source is absent.
- The local browser could not navigate to the external PDF URL in this session; no PDF download was produced.
- The Telangana portal and SCR offering pages were not directly retrievable by the web reader. Search results and official publications still establish historical references and the portal’s prior listing; this does not verify current download availability.
- Transitland states that its archived source feed is downloadable only under plans with feed-version downloads. No plan/account was used or bypassed.
- No third-party transport data was downloaded into `data/raw/hyderabad_mmts/` or any other project directory. Existing local raw files were not changed.

## 4. Dataset inventory and status

| Dataset | Source | Genuine MMTS? | Acquired in repository? | Validated? | Usable for XGBoost? | Status |
|---|---|---:|---:|---|---|---|
| 01 — Station master | SCR 2021 historical timetable plus identity directory and secondary coordinate research | Historical source-derived identities: yes; coordinates: secondary only | Yes, processed final station master and mapping; original 2021 PDF is retained | Yes, 26 records / 70 mappings; 11 timetable HCTY references remain unresolved in Dataset 05 | No | Historical reference only; not current operating registry |
| 02 — Route and sections | SCR 2019/2021 timetable evidence and project sequences | Historical route evidence: yes | Yes, processed route and section CSVs; 2019 original PDF not present in `data/raw` | Yes, 4 route records, 70 stop mappings, 66 sections; all pairwise distances unverified | No | Historical network evidence; not complete current route register |
| 03 — Synthetic passenger demand | Project generator | No, synthetic | Yes | Yes under synthetic-only policy | **Synthetic experiment only** | Cannot support genuine MMTS model claims |
| 04 — OD demand | No genuine source found; synthetic OD is Dataset 03 only | No genuine observations found | No genuine observations | No genuine dataset to validate | No | Unavailable |
| 05 — Train timetable | SCR 2021 historical PDF | Yes, historical schedule | Yes, PDF and extracted CSVs | Yes with exceptions: 45 services/1,003 stop rows verified; 11 HCTY stop references unresolved | No, timetable is not passenger target data | Current validity unverified |
| 06 — Trainset/rake fleet | No source-backed roster in repository | No | No | No | No | Unavailable; app records are synthetic |
| 07 — Depot/stabling | No source-backed MMTS facility register in repository | No | No | No | No | Unavailable; app depot is synthetic |
| 08 — Maintenance/inspection | No source-backed event/history records in repository | No | No | No | No | Unavailable; app fields/thresholds are demo assumptions |
| 09 — Network/schedule data | SCR historical PDFs and historical MMTS GTFS archive metadata | Yes, historical | PDF/derived refs yes; GTFS ZIP no | PDF extracts validated as historical; GTFS payload not independently validated locally | No | Historical scheduled service only; no current complete feed acquired |
| 10 — Passenger observation/train occupancy | CAG has old aggregate traffic/capacity-use figures; no row-level train/coach/section observation source | Limited official historical summary evidence; no usable occupancy dataset | CAG PDF not acquired; no detailed records | Source report values documented; no raw row-level dataset to validate | No | Critical operational demand/load evidence unavailable |

### Files acquired or inspected

**Acquired during this task:** none. The failed download did not create a partial file.  
**Existing local source/evidence files inspected:**

- `data/raw/timetable/mmts_timetable_2021.pdf`
- `data/raw/station_master/mmts_timetable_2021.pdf`
- `data/raw/hmrl_gtfs/2026-12-01/` (HMRL, not MMTS)
- Dataset 01 final station master, route mapping and validation report
- Dataset 02 route/section CSVs, 2019 source-KM transcription and validation report
- Dataset 05 historical service/stop-time CSVs and extraction/independent-validation reports
- Dataset 03 synthetic demand tables, provenance/status and validation documents
- MMTS templates and source inventory
- XGBoost and geographic provenance documents and relevant source code listed in Section 2

**Discovered external sources not acquired:** CAG 2007 MMTS audit chapter; Telangana Open Data MMTS GTFS listing; Transitland historical GTFS archive record; SCR MMTS timings listing and 2026 cancellation notice index.

## 5. Dataset quality and use assessment

### Existing historical MMTS sources

- Dataset 01 standardizes station references against the project’s identity evidence and retains the original timetable code variants. Coordinate values remain secondary source only; no official railway GIS verification is claimed.
- Dataset 02 preserves route-stop order and leaves all 66 pairwise section distances unverified. The 2019 timetable `KMs` column is retained as source values, not converted to section distances.
- Dataset 05’s independent validation found no transcription mismatch in 56 service columns/1,014 stop-time rows; 11 HCTY references are intentionally unresolved rather than silently mapped to HTCY. The historical PDF’s operating-day notes are not a current service calendar.
- Historical public CAG figures are aggregates with limited years and mixed units/definitions (annual-year daily average/actual traffic, station examples, capacity utilisation). The report alone does not provide hourly timestamps, consistent station-period rows, full metadata, ticket counts, or present-day coverage. It must not be converted into invented hourly records.
- Archived GTFS represents scheduled network trips in a 2019–2020 service window. It supplies route, stop, trip, calendar and schedule records if obtained; it cannot supply patronage, journey counts, train occupancy, actual running, or current service validity.

### Synthetic and unrelated sources

- Dataset 03 synthetic station/OD/section loads are valid only for generator, parser, synthetic-policy and prototype experiments. Synthetic quality-gate pass is not genuine-data evidence.
- The older BMRCL proxy model and New York MTA diagnostic remain isolated. Neither is a Hyderabad MMTS model/data source.
- The HMRL GTFS local feed is for Hyderabad Metro Rail, a different system. It is not a replacement for unavailable MMTS network or passenger data.
- App fleet, depot and 24-hour scenario inputs are synthetic; they are not MMTS roster, depot, maintenance, passenger observations or occupancy.

## 6. XGBoost training readiness

**Genuine Hyderabad MMTS XGBoost training is not justified and must not begin.**

The repository contains no verified MMTS passenger observation table with repeated time-indexed targets. The public CAG audit summary has only a few aggregate years/selected station examples; it cannot support feature/target construction, station-series coverage, chronological train/validation/test splits, or defensible held-out evaluation. Timetables/GTFS are schedule data rather than passenger demand. Synthetic and BMRCL artifacts are explicitly excluded from genuine MMTS training.

Minimum source requirements before an XGBoost study can be approved:

1. A licensed, source-authenticated passenger observation extract from SCR (or another explicitly authorized MMTS data owner) with collection dates and an explicit unit/measurement definition.
2. Stable station/service identifiers and an approved station-code/alias crosswalk, including the HCTY/HTCY discrepancy.
3. A consistent time granularity (the requested unit/window must be stated by the source), timezone and timestamp rules, and explicit distinctions among recorded zero, missing interval, outage, rejected count and not-applicable.
4. Sufficient repeated history per station or service series to form chronological training, validation and test periods without leakage; exact duration/volume needs a documented learning task and data coverage assessment, not an invented threshold.
5. Provenance, delivery date, publisher, geographic/system scope, access restrictions, license/permission and checksum; data quality review with rejected rows retained separately.
6. If the planner is intended to consume predictions, a target compatible with the agreed train-load-window/service requirement contract. Station entries, ticket transactions and daily patronage are not automatically train load or onboard occupancy. A validated passenger-flow/load-window mapping or direct train/section load observations are needed for that use.

A station-entry forecasting study could be considered separately once real time-indexed entries are supplied. It still would not justify using those predictions as onboard load or direct train allocation input.

## 7. Missing data, access restrictions and exact request checklist

### Recommended formal request recipients

- **South Central Railway (SCR), Hyderabad Division** for MMTS timetable/service master, operations/ridership, rolling-stock and maintenance records; use the official SCR directory and formal records/data request route.
- **SCR Headquarters / Passenger Transportation and Commercial departments** for passenger count definitions, ticketing-derived aggregates, and permitted anonymized station/time extracts.
- **Government of Telangana Open Data Unit / IT & E&C Department** for the MMTS GTFS payload, its release date, update history, license/attribution terms and whether a newer public version exists.
- The relevant **SCR electrical/mechanical/carriage-and-wagon and depot/EMU shed custodians** for rake, depot, fitness, maintenance and capacity records. Ask SCR to identify the current responsible unit rather than assuming historic facilities remain in current use.

### Data-request checklist

Request a versioned, date-stamped delivery and the data dictionary/license for each item below; ask for data in CSV/Excel/GTFS plus PDF publication where available. Request no passenger personal information.

1. **Stations and identifiers:** official MMTS station master with current station code, name, station ID if used, validity dates, station/route membership, and an approved alias mapping for HCTY/HTCY; coordinate source/accuracy if coordinates can be shared.
2. **Routes and sections:** current MMTS route/service corridors, sequence and direction, branch/section membership, section identifiers, pairwise distances with chainage reference and units, and effective dates.
3. **Passenger demand:** anonymized station entry/exit or ticket validation aggregate counts by station and timestamp/window; measurement definition, included/excluded ticket types, zero-vs-missing semantics, service dates, timezone, quality/revision flags, and provenance. Request historical span and update cadence explicitly.
4. **OD journeys:** anonymized station-pair counts by date/time interval, route/direction if recorded, treatment of transfers, unassigned journeys and suppressed small cells; no passenger identifiers.
5. **Timetable:** current effective service master and complete stop times, train numbers, station codes, arrival/departure/pass-through semantics, service calendar, effective-from/to, notices, cancellations and short-terminations; distinguish planned schedules from actual running records.
6. **Trainset/rake fleet:** current trainset/rake identifiers, formation/coach count, source-backed capacity definition and any permitted capacity values, validity dates, and availability data; distinguish unit/rake number from train service number.
7. **Depot/stabling:** current MMTS-assigned depot/yards, location/station relationship, stabling track/physical capacity, facility capability and status with validity dates; distinguish registered assignments from physical occupancy.
8. **Maintenance/inspection:** anonymized or operationally appropriate asset maintenance/inspection event extracts, units, dates, due/completion distinction, odometer source, status and record update history; permission and role restrictions.
9. **Operations:** scheduled-versus-actual train runs, delays, cancellations, diversions, service dates and running-time measurement; source system and completeness per period.
10. **Train/section loads:** measured passenger counts by train/coach/section/time, measurement method and sampling coverage, capacity/occupancy definitions, and any sensor/survey calibration metadata. Do not derive these from station entries without a documented/validated model.
11. **Licensing and governance:** written reuse permission, attribution requirements, redistribution restrictions, permitted research/publication use, retention rules and contact for corrections.

If the portal or records require an email gate, paid subscription, agreement, or institutional approval, use the official request path and obtain the required permission. Do not scrape around the gate or reuse a third-party copy whose permitted terms do not cover the intended use.

## 8. Recommended priorities and next actions

1. Ask the Telangana Open Data Unit whether the MMTS GTFS listing still has a downloadable current release, and request a dated payload plus terms. The archived 2019–2020 feed is not a substitute for current services.
2. Ask SCR for current MMTS service/timetable records and the official station code crosswalk, resolving HCTY/HTCY through written source evidence.
3. Request anonymized historical station/time passenger observations and their measurement dictionary/permission. This is the critical XGBoost dependency.
4. In parallel, request current fleet/rake, depot, maintenance and actual operations records for authentic operations modules; keep all existing demo inputs separately labelled until then.
5. When any file is delivered, preserve the source unchanged, record source URL/delivery reference, received date, license, and SHA-256; validate to a separate processed table and preserve rejected rows. Only after quality and target suitability review should a genuine XGBoost experiment be proposed.

## 9. Final conclusion and direct answers

1. **How many genuine Hyderabad MMTS datasets were found?** There are several genuine historical source families/reference datasets, but **zero genuine row-level passenger-demand/OD/train-load datasets in the repository**. Dataset 01/02/05 are historical source-derived reference packages, not passenger observations. The CAG audit provides sparse official aggregate historical MMTS counts online, not a usable row-level dataset.
2. **Which datasets were successfully acquired?** No new file was acquired in this task. Existing Dataset 01/02/05 historical references and the separate HMRL snapshot were already present; HMRL is not MMTS. No current MMTS GTFS or CAG PDF was added.
3. **Which datasets are suitable for XGBoost?** None of the genuine MMTS sources currently available in the repository. Dataset 03 is suitable only for the separately labelled synthetic experiment already recorded.
4. **Is genuine MMTS demand data available?** Not as a usable row-level, time-indexed dataset in the repository. Official historical aggregate figures are available in the CAG audit report, but are insufficient for training.
5. **Which critical datasets remain unavailable?** Current MMTS station/route registry and alias crosswalk; time-indexed passenger observations; OD data; current full timetable/GTFS; trainset/rake register and capacity; depot/stabling records; maintenance/inspection history; actual operations; and measured train/coach/section loads.
6. **Which organizations should be contacted?** South Central Railway (Hyderabad Division and relevant passenger/commercial, operations, and mechanical/electrical custodians) and the Government of Telangana Open Data Unit / IT & E&C Department. Use formal data/records requests and request use terms.
7. **Can the project proceed to genuine MMTS model training?** **No.** There is no suitable time-indexed target dataset; the CAG aggregates and historical timetables do not supply it. Do not substitute HMRL, BMRCL, MTA, or synthetic data.
8. **What is the next practical action?** Submit the data-request checklist in Section 7 to SCR and Telangana Open Data Unit, prioritizing an authorized time-indexed passenger-count extract, the current MMTS GTFS/service data and the official station alias crosswalk.

No application functionality, existing dataset, model artifact, Firebase record, or historical project file was modified by this task. The only intended repository change is this report.
