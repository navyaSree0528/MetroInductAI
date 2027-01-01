# RailSync Pending Work

This checklist contains only outstanding work identified in the Task 18 audit. It does not repeat completed module implementation or the 2021 extraction/validation work. Priorities describe the dependency order for the stated outcome; operational work is conditional on receiving approved data and access.

## Mandatory work for academic submission

- [ ] **High —** Assemble the institution-required project report, presentation and demonstration script using `RAILSYNC_FINAL_PROJECT_STATUS.md` and `RAILSYNC_TECHNICAL_DOCUMENTATION.md`; cite each dataset/source and state its date and provenance.
- [ ] **High —** Include the deterministic planner, capacity assumptions, quality limitations, historical timetable status, XGBoost metric caveats, and MAPPO underperformance accurately. Do not describe the prototype as operational, MARL-integrated, or dispatch-authorizing.
- [ ] **High —** Resolve the 11 historical HCTY stop references with a reviewed alias crosswalk before using Dataset 05 as normalized station data. Preserve source code and manual review history.
- [ ] **Medium —** Prepare a reproducible frontend verification appendix and record that 22 frontend tests are skipped by default and that the Python suite was blocked in the current interpreter.
- [ ] **Medium —** Choose the intended publication workflow. The working tree has extensive pre-existing modified/untracked files and two remotes. Review a complete intended upload and security scan before any staging, commit or push. The presence of a remote is not proof of publication.

## Work requiring genuine Hyderabad MMTS data

- [ ] **Critical for operational claims —** Obtain a current, authorized SCR service/timetable source with effective dates, train numbers, ordered station calls, arrival/departure times, operating days, cancellations and official station-code crosswalk.
- [ ] **Critical for demand-to-induction —** Obtain passenger observations with explicit measurement semantics: station entries/exits, OD journeys, segment loads or train/coach onboard load; include time window, direction, coverage, missing-vs-zero meaning, provenance and reuse permission. Do not add station entries as if they were onboard loads.
- [ ] **High —** Obtain a source-backed rake/trainset register, coach formation and capacity definition, fitness/availability state, and dated identifiers.
- [ ] **High —** Obtain authoritative depot/stabling facilities and physical capacity definitions, plus current depot-to-trainset associations.
- [ ] **High —** Obtain maintenance/inspection/repair records with event completion dates, odometer basis, certificate dates and source verification. Replace no demo value until reviewed evidence exists.
- [ ] **High —** Obtain actual operations data (actual arrival/departure, delay, cancellation, diversion and distance operated) if reliability/performance claims are required.
- [ ] **Medium —** Resolve pairwise section distances from an authoritative engineering/chainage record. The 2019 timetable `KMs` convention is unresolved; all 66 Dataset 02 section distances remain blank.
- [ ] **Medium —** Confirm publisher identity, permitted use, retention and redistribution terms for every acquired dataset.

## Work requiring live Firebase/backend access

- [ ] **High —** Create an isolated emulator/test environment and provision legitimate test identities through the trusted claim-provisioning process. Verify sign-in restoration, account/depot boundaries, allowed writes, denied writes and persistence after refresh.
- [ ] **High —** Install the Python project's declared development dependencies in an isolated supported environment, then run `pytest ml/tests -q`; preserve full counts and diagnose failures instead of suppressing them.
- [ ] **High —** Verify local FastAPI `/api/v1/health`, dataset validation, forecast, optimization and agent error/timeout behavior with the frontend. Verify Gemini only with a properly configured test key and record that a live provider call occurred; do not fabricate it.
- [ ] **Medium —** Decide whether raw dataset files should use Firebase Storage. Storage code/rules are not currently implemented; do not imply metadata-only `importMetadata` persists file contents.
- [ ] **Medium —** Decide whether a durable report archive is required. The Reports workspace generates local CSV/PDF; existing Firestore report helpers do not prove that this workspace archives generated outputs.
- [ ] **Medium —** Implement depot editing, physical capacity, inspection and work-order persistence only after data contracts, trusted authorization and rules are reviewed. These workflows are currently not implemented.

## Additional ML experimentation

- [ ] **High, conditional on verified data —** Train an MMTS-specific station-entry model only after data provenance and the existing genuine-data quality gate pass. Use chronological splits, explicit entry target, reproducible baselines and station/time error review. Keep station entries separate from onboard load.
- [ ] **Medium —** Re-evaluate BMRCL proxy results with the documented common-row metric policy if the source artifact is used in research. Preserve historical artifacts and the higher BMRCL XGBoost MAPE finding.
- [ ] **Medium —** Treat Dataset 03 synthetic XGBoost metrics as generator-pipeline evidence only. Do not call them MMTS accuracy or enable them for prototype planning.
- [ ] **Low / research —** Consider MAPPO changes only as a separately versioned offline experiment with paired deterministic baselines. Current MAPPO underperforms on coverage/reward and is not connected to live planning.
- [ ] **Low —** Review CP-SAT against deterministic allocation on compatible cases if an optimization comparison is academically required. It is not a verified timetable optimizer.

## Optional future enhancements

- [ ] **Low —** Investigate Vite chunk splitting and Firebase import warnings after measuring their effect; build currently succeeds.
- [ ] **Low —** Investigate initial Recharts zero-size warnings if they persist in a clean browser session or correspond to a visibly broken chart.
- [ ] **Low —** Add automated artifact inspection for generated CSV/PDF downloads and explicit browser print-preview verification.
- [ ] **Low —** Expand browser-driven invalid CSV cases (missing columns, invalid dates, duplicates) after preserving the current no-real-data test policy.

## Stop conditions

- Do not use Dataset 03, HMRL GTFS, BMRCL proxy station entries or the synthetic fleet as genuine MMTS observations.
- Do not bypass trusted claims, modify production Firebase, or weaken Firestore rules to enable a demo.
- Do not integrate XGBoost station entries or MAPPO into active allocation without a separately approved compatible demand contract and evidence.
- Do not present a simulated or saved schedule as actual dispatch authorization.
