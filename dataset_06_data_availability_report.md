# Dataset 06 — Trainset/rake fleet data availability report

**Audit date:** 2026-12-31 UTC
**Status:** source audit complete; Dataset 06 is not populated.

## Availability summary

| Data item | Repository evidence | Availability conclusion |
|---|---|---|
| Genuine Hyderabad MMTS trainset/rake identifiers | No MMTS fleet register or source-backed asset rows found | **Unavailable in repository** |
| Train numbers in the 2021 timetable | Historical service identifiers and stop times only | Available as timetable records, not trainset/rake identities |
| Coach count / rake composition | No MMTS source rows; only header-only template | **Unavailable** |
| Passenger capacity by formation | No MMTS source values or cited units | **Unavailable**; do not infer from coach count or other metros |
| Depot/stabling relationships | Header-only depot and trainset templates; generic app depot defaults | **Unavailable as genuine MMTS evidence** |
| Maintenance and inspection records | Header-only event template; synthetic demo statuses in app | **Unavailable as genuine MMTS history** |
| Availability/deployment snapshots | No dated MMTS source snapshot | **Unavailable** |
| Application fleet records | Twelve hardcoded T-101…T-112 demo records; Firestore may hold runtime user data | Available only as synthetic app demo; runtime records are not source-verified MMTS data in this audit |
| HMRL GTFS | Feed under `data/raw/hmrl_gtfs/2026-12-01`; `agency.txt` identifies HMRL | Present but a separate metro system; **not usable for MMTS fleet facts** |

## Source and reliability findings

1. **No genuine MMTS fleet source was located locally.** The MMTS template is header-only. Its documentation itself says no verified MMTS rake/depot/maintenance feed was located.
2. **Historical timetable is not a fleet register.** The 2021 SCR PDF has train/service numbers and timings but no assigned rake/trainset identities, formation, fleet capacity, maintenance, depot or availability history. A train number refers to a service, not necessarily a specific physical trainset.
3. **Application fleet is synthetic.** `INITIAL_DEMO_FLEET` in `src/services/aiInductionEngine.ts` creates 12 T-101…T-112 records, applies `SYNTHETIC_DEMO` provenance and `UNVERIFIED` status, uses demo train-type labels and assigns each record a 1,000 passenger capacity. These are demonstration assumptions, not facts about MMTS.
4. **Generic application depot is synthetic.** `DEFAULT_DEPOT` is “Central Metro Operations Depot” with demo capacity/track assumptions. No evidence links it to an MMTS depot.
5. **Firebase is a runtime persistence path, not evidence of source truth.** `src/services/dataService.ts` reads depot-scoped fleet records from Firestore when authenticated and seeds the demo fixture only in emulator mode. The currently configured database contents and their source/authorization evidence were not available for this audit. No claim is made that an external database has no genuine records.
6. **Eligibility policy is not railway certification.** `evaluateTrainEligibility` checks app fields and fails closed on missing critical values. `fleetMaintenanceMetrics.ts` uses a 50,000 km illustrative project threshold. Neither defines or proves an official MMTS maintenance standard or a train’s actual fitness.

## Recommended acquisition

Request from SCR Hyderabad Division / the appropriate rolling-stock and operations authority:

- Current and historical MMTS rake/trainset asset master with stable IDs, rake numbers, aliases, vehicle type and status.
- Coach-by-coach composition and effective dates, including formation changes.
- Capacity value, exact unit/definition, operating assumptions and source references for each formation.
- Depot assignment/stabling location, effective dates and whether assignment is home depot or current stabling.
- Dated availability/deployment snapshot and the source status dictionary.
- Maintenance and inspection event export with event IDs, recorded/scheduled/due/start/completion timestamps, mileage, source status, corrective history and asset linkages.
- Official station/depot/asset crosswalks, revision history, publication/effective dates and written public-use/reuse terms.
- Confirmation of whether the source is intended for public use and may be transcribed for an academic software project. Do not use internal or restricted records without authorization.

Preserve raw authorized files and hashes, separate historical from current records, and keep missing values null with explicit review status. Validate every asset/depot reference and source-defined status before any application mapping. Only after evidence is approved should Dataset 06 receive source-backed rows.

## Recommended next task

**Task 6B — Acquire and independently validate an authorized MMTS trainset/rake source.** Begin with source authorization and a written SCR data request. If a complete public-use source is supplied, preserve it and create a versioned extraction plus row-level audit. If no such source is supplied, leave Dataset 06 empty and document the request outcome; do not repurpose the synthetic application fleet.
