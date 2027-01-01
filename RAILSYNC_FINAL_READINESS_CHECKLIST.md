# RailSync Final Readiness Checklist

Use this checklist to prepare a truthful academic demonstration and submission. `READY` means the check has evidence in this repository; `READY WITH LIMITATIONS` means usable in the stated local/demo scope; `BLOCKED` means an external service, authorization, data or environment is required; `NOT READY` means the required operational evidence/workflow does not exist.

## Academic demonstration

- [x] **READY WITH LIMITATIONS** — Local app launches at `http://localhost:3000` and all eight primary modules rendered in Task 17 browser verification.
- [x] **READY WITH LIMITATIONS** — Dashboard, demand, fleet, schedule, model evaluation, reports and depot overview retain visible simulated/unverified labels.
- [x] **READY WITH LIMITATIONS** — Safe invalid and review-only demand CSV cases were shown; rows remained session-only and did not enter allocation.
- [x] **READY WITH LIMITATIONS** — Deterministic rule-based allocator remains active; simulated shortage is visible.
- [x] **READY WITH LIMITATIONS** — CP-SAT is presented as optional allocation comparison; MAPPO as offline experimental and underperforming on documented paired synthetic cases.
- [ ] **High** — Prepare an oral walkthrough script that states synthetic fleet/demand, HMRL-vs-MMTS distinction, station-entry-vs-occupancy distinction, and no dispatch authorization.
- [ ] **High** — Choose a clean local demo configuration and verify it on the actual presentation machine without copying credentials into the repository.
- [ ] **High** — Decide whether the skipped optional performance test is needed for the academic demonstration; if so, run it in the intended environment and record its result.

## Research paper

- [x] **READY WITH LIMITATIONS** — Existing historical/synthetic provenance and evaluation reports are available for citation.
- [x] **READY WITH LIMITATIONS** — BMRCL proxy results retain higher XGBoost MAPE; synthetic MAPPO does not claim improvement.
- [ ] **High** — Use only the exact split, row count, zero-target treatment, data scope and artifact version from cited evaluation evidence.
- [ ] **High** — State that synthetic evaluation validates pipeline behavior, not real MMTS prediction or service outcomes.
- [ ] **High** — Cite source publication date and permission/reuse status; state unresolved permissions or code aliases.
- [ ] **Critical for operational claims** — Do not make operational performance claims without authoritative data and independent validation.

## Project report

- [x] **READY WITH LIMITATIONS** — Final architecture/status/readiness documentation has been created in this task.
- [ ] **High** — Assemble the institution-required report and include a component/data-source matrix based on the final status document.
- [ ] **High** — Include software architecture, schemas, deterministic allocation, evaluation methods, tests, screenshots/evidence and limitations.
- [ ] **High** — Distinguish implemented, unit-tested, browser-verified, emulator-tested, live-service-verified, blocked and unimplemented capabilities.
- [ ] **Medium** — Reconcile final narrative with all prior Task 1–17 artifacts; do not silently replace historical results.

## Presentation

- [ ] **High** — Demonstrate one deterministic simulated planning case and explain why ineligible trains are excluded.
- [ ] **High** — Show actual measured evidence separately from generated scenario data and import previews.
- [ ] **High** — Include MAPPO underperformance and explain it is offline and not used by active planning.
- [ ] **Medium** — Do not display or mention unverified Firebase/Gemini success as a demo result.

## GitHub publication

- [x] **READY WITH LIMITATIONS** — Existing `origin` and separate `metroinductai` remote are visible in local Git configuration.
- [ ] **Critical before any publication** — Review all currently modified and untracked files, secrets, ignored model artifacts, generated logs and large data. Working tree is not clean.
- [ ] **High** — Confirm target repository, intended branch, visibility and final complete file inventory. A configured URL does not prove a push or the current snapshot’s contents.
- [ ] **High** — Decide whether ignored local XGBoost/MAPPO experiment artifacts should be published, separately archived, or intentionally excluded; document that decision.
- [ ] **High** — Verify `.env` and Firebase private/service credentials remain excluded; use placeholders only.
- [ ] **High** — Recheck the intended upload snapshot and obtain explicit approval before any push if required by the project workflow.

## Data provenance disclosure

- [x] **READY** — Dataset 01 coordinates are marked secondary-source only; Dataset 02 distances are blank/unverified; Dataset 05 is 2021 historical with 11 HCTY references unresolved.
- [x] **READY** — Dataset 03 is generated synthetic; synthetic OD/section rows are not journey/load observations.
- [x] **READY** — HMRL GTFS is a separate Hyderabad Metro scheduled network; it is not MMTS and does not prove ridership.
- [x] **READY** — BMRCL data is a Bengaluru station-entry proxy with NEEDS_REVIEW quality.
- [ ] **High** — Confirm all citations, access/reuse rights and disclosure wording in the final submission.
- [ ] **High** — Obtain/review a formal HCTY/HTCY alias mapping before normalized use of the 11 timetable stop references.

## Backend verification

- [ ] **High** — Set up an isolated supported Python environment and install declared dev extras (`pytest`) without modifying production or global Python.
- [ ] **High** — Run the full Python suite and record pass/fail/skip results.
- [x] **READY WITH LIMITATIONS** — Isolated Firestore rules test body reported 21/21 passing; Firebase CLI wrapper exited nonzero during shutdown/update-config handling and must be rerun or its environment issue resolved before a clean check is claimed.
- [ ] **High** — Verify FastAPI health, endpoint contracts, request timeout, unavailable backend and CORS from the frontend in the target demo environment.
- [ ] **High** — Verify Gemini with an authorized key only when the project owner has configured it; report exact model/provider status without exposing the key.
- [ ] **High** — Use legitimate emulator test users/custom claims to verify persistence, role/depot isolation and denied operations. Do not use local demo-role selection as authentication evidence.
- [ ] **Medium** — Inspect live report, schedule, import-metadata and audit behavior after test persistence; no raw Firebase Storage persistence should be claimed.

## Operational validation

- [ ] **NOT READY** — Obtain current authoritative SCR/MMTS station and service/timetable dataset with effective dates and documented station alias mapping.
- [ ] **NOT READY** — Obtain genuine passenger demand with explicit unit/measurement, direction, route/segment, load-window semantics, source, coverage and missingness.
- [ ] **NOT READY** — Obtain source-backed rake/trainset formation, passenger capacity, availability, certificates, depot/stabling and maintenance records.
- [ ] **NOT READY** — Obtain actual operation observations and documented railway operating constraints if comparing operational outcomes or enforcing timetable feasibility.
- [ ] **NOT READY** — Independently validate all demand-to-service conversion and capacity assumptions with a qualified domain reviewer; do not infer entry counts as onboard load.
- [ ] **NOT READY** — No generated or saved schedule may be treated as dispatch authorization.

## Final submission

- [x] **READY WITH LIMITATIONS** — `RAILSYNC_FINAL_PROJECT_STATUS.md` records separate readiness classifications.
- [x] **READY WITH LIMITATIONS** — `RAILSYNC_PENDING_WORK.md` lists remaining tasks with priorities and dependencies.
- [x] **READY WITH LIMITATIONS** — `RAILSYNC_TECHNICAL_DOCUMENTATION.md` describes architecture and data/workflow boundaries.
- [x] **READY WITH LIMITATIONS** — `RAILSYNC_FINAL_READINESS_CHECKLIST.md` provides this submission checklist.
- [ ] **High** — Project team reviews every unchecked item relevant to its institutional deliverables and signs off on the final external claims.
- [ ] **High** — Preserve test logs and verification reports with the final submitted source snapshot.
- [ ] **Critical for an operational claim** — Do not submit RailSync as a railway-ready or production-authorized system based on current evidence.

## Release gate

The project may be demonstrated as a **local academic prototype with limitations disclosed**. The operational and production release gates remain closed until authoritative data, authenticated service verification, backend test completion and appropriate domain review are available.
