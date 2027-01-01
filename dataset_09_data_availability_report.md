# Dataset 09 — Train operations and running data availability report

**Audit date:** 2026-12-31 UTC
**Final status:** no genuine Hyderabad MMTS actual-running/performance records found in the repository.

## Availability summary

| Requested record type | Evidence found | Availability |
|---|---|---|
| Actual arrival/departure | Generic nullable fields in `RailwayScheduleStop`; no populated source observations | Unavailable |
| Delays / punctuality | No actual-versus-scheduled dataset or delay calculation found | Unavailable |
| Cancellations / short-terminations / diversions | No MMTS operating notice/log or event records found | Unavailable |
| Train movements / control logs | No control-office movement, signal/control log, or event stream found | Unavailable |
| Distance operated / train-km | No operations mileage statement; Dataset 02 section distances remain unverified | Unavailable |
| Interruptions / incidents | No source-backed MMTS service interruption reports in repository | Unavailable |
| Historical schedules | SCR 2021 timetable and 56-service extraction, with 1,014 stop rows | Available as historical scheduled values only; current validity unverified |
| Synthetic schedules and planning | Application demo allocation and opt-in synthetic timetable generator | Available as simulated/proposed records only; not actual operations |
| HMRL Metro schedules | Separate HMRL GTFS package | Not MMTS; excluded |

## Application findings

- `RailwayScheduleStop` contains distinct scheduled and actual arrival/departure fields, but no actual MMTS records were found to fill them.
- `MmtsScheduledStop` and `data/templates/mmts/services_timetable.csv` hold planned local times only. The import panel is an in-memory preview and the template is header-only.
- `generateSyntheticTimetable` creates output labeled `SIMULATED`, `SYNTHETIC`, and `UNVERIFIED`; actual timestamp fields remain null.
- `validateRailwayTimetable` checks schedule structure and consistency, train eligibility/conflicts and timing order, but its result explicitly says `canUseForOperationalPlanning: false`. Validation is not operational approval.
- Saved induction schedule versions are explicitly simulated. `TrainScheduleAssignment` represents planning assignment periods, not actual vehicle movement.
- Dashboard/PerformanceMetrics report simulated fleet, demand, coverage and allocation/projected metrics. No delay, cancellation rate, punctuality, operated kilometres or completed-run KPI was found.
- Dataset 05 extraction was independently checked against the original PDF; this verifies historical printed schedule transcription, not that a service ran or achieved those times.

## Source reliability and limitations

The only official MMTS timetable in the repository is a 2021 historical schedule. No source-authenticated operations feed, control report or observed movement record is present. The current service/timetable status is not established by that source. HMRL GTFS is a separate metro system. Synthetic demand section loads and app fixtures must not be treated as operated train movements or passenger observations.

No records were found from SCR control/operating reports, NTES history exports, station arrival/departure registers, cancellation/diversion notices, rake movement books, train-kilometre statements, or disruption logs. This is a repository availability finding, not a claim that SCR has no such internal records.

## Exact records to request from SCR

Request an authorized and dated Hyderabad MMTS operations extract for a clearly specified coverage period, preferably machine-readable and with a data dictionary:

1. Daily service/run master with service/train number, date, direction, actual run identifier, scheduled timetable version and current source status.
2. Stop-level scheduled and actual arrival/departure timestamps, station codes/names, stop sequence, pass-through/skip semantics, timezone, source observation time and correction flag.
3. Cancellation, short-termination, partial-run and diversion records with affected service/date, effective time, reason/status as source, actual path/stop changes and resolution where documented.
4. Delay/punctuality reports, including whether delay is source-reported or computed and the source’s sign/threshold/rounding conventions.
5. Train movement/control records or station event logs sufficient to identify observed movement and distinguish scheduled from actual.
6. Train-kilometre/distance-operated statements with period, train/service/rake linkage, route/path, unit, calculation/source method and revisions. Do not substitute Dataset 02’s unverified distances.
7. Train number ↔ service ID ↔ rake/trainset ID crosswalk, where retained, linked to the correct date and timetable revision.
8. Publication/record date, effective dates, coverage completeness, omitted data/missingness codes, source revision, extraction authority, source hash or controlled locator and written public-use/reuse authorization.

If the available passenger-facing NTES source returns only current/date-specific inquiry results, retain the query date, train/date and complete response reference; do not represent sampled inquiries as a complete history. Do not use restricted internal working or control documents in public project files without explicit authorization.

## Recommended next implementation task

**Task 9B — Acquire and validate an authorized MMTS actual-running sample.** Obtain SCR approval and one bounded sample period with documented coverage and schedule-version linkage. Preserve original source, hashes and row-level extraction mapping; validate station identities, timestamp/timezone semantics, duplicates, gaps, cancellation states and trainset attribution. Only then calculate clearly defined delay metrics. If no authorized actual data is supplied, keep Dataset 09 empty and retain the historical timetable strictly as scheduled reference data.
