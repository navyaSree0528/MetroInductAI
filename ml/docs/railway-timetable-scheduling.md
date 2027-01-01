# Railway timetable and schedule planning foundation

## Scope and current application boundary

The application currently has a period-level induction proposal and review lifecycle. `SchedulePlanningWorkspace` displays the selected synthetic demand period, existing eligibility evidence, the deterministic allocator's deployment/standby result and shortage values. `scheduleLifecycle.ts` creates and transitions simulated induction-plan versions. Authenticated Firestore writes apply only to that existing schedule record/version shape and still require the current trusted depot-write authorization. This work does not change that persistence contract.

The new timetable register preview is separate. It holds station, route and service-stop CSV previews in page memory, validates cross-file references when the files share a snapshot ID, and reports source, sequence and timing limitations. It has no persistence callback. The historical 22-10-2021 PDF is not parsed or promoted to an active timetable by the application.

## Data model

`src/types/railwaySchedule.ts` defines a versioned timetable with source reference, provenance, verification status, effective dates and lifecycle state. Services include service ID, optional train number/trainset, route/direction, origin/destination, service date, operating days, optional minimum headway and required turnaround. Each stop keeps scheduled and actual arrival/departure timestamps in separate fields. Timetable times in this domain contract are ISO-8601 instants with an explicit UTC offset; an importer of local wall-clock strings must resolve the IANA zone and DST occurrence before mapping them into this model.

The existing `MmtsScheduledStop` CSV contract remains a source-oriented per-stop representation. Its rows include local planned times and IANA timezone; it currently has no train number, operating-day recurrence, headway, turnaround, actual timing or timetable version columns. The preview does not infer those missing fields.

## Import and validation

`ScheduleTimetableImportPanel` accepts station, route/section and service-stop CSV previews in that order. It uses the existing `previewMmtsCsv` parser and reference checks. All records retain `UNVERIFIED` effective provenance and stay in browser memory. A schedule preview is not available for operational planning or Firebase persistence.

`validateImportedMmtsTimetable` checks grouped service rows against supplied station and route snapshots, station order, contiguous stop sequence, local timezone/timestamp parsing, positive inter-station running time and arrival/departure order. It reports missing service recurrence/headway/turnaround fields, unverified provenance and unavailable fleet eligibility as review findings. It does not manufacture route identities, current service days, fleet eligibility or timing values.

`validateRailwayTimetable` checks the richer typed model: timetable metadata/effective dates, unique service IDs, station/route/direction references, contiguous route subsequences, timestamp order, running/dwell implications, day values, configured headway, trainset references and supplied selected-period eligibility. It detects trainset overlap and checks turnaround only when a requirement is explicitly present. A missing headway or turnaround is never replaced by a project guess. The validator returns `canUseForOperationalPlanning: false`; even a structurally valid result is not railway approval.

Warnings are explicit records with code, severity, affected service/train/station and interval. Blocking findings indicate invalid references or infeasible submitted timings/assignments. Advisory findings include unverified source data and absent recurrence/depot/infrastructure evidence.

## Schedule generation

`generateSyntheticTimetable` is a pure utility that requires an explicit ordered route, service count, first local departure, timezone, operating days, positive running minutes for every route segment, dwell minutes for intermediate stations and (for multiple services) a positive headway. No timing, headway, dwell, turnaround or route data is supplied by default. It converts each generated wall time to an unambiguous UTC instant and rejects DST gaps/folds rather than guessing. Its output is labelled `SIMULATED`, `SYNTHETIC`, and `UNVERIFIED`. This is a fixture/proposal generator, not an MMTS timetable generator.

The current live UI's existing period-level plan remains the deterministic rule-based allocator result and does not consume this timetable generator or historical station-entry forecasts.

## Assignment, conflict checks and optimization

The typed timetable validator uses caller-supplied fleet and `TrainEligibilityResult` records. It blocks unknown trainsets and assignments that fail the existing selected-period deployment eligibility result. It detects simultaneous service assignment to the same trainset and applies an explicit prior-service turnaround requirement if one exists. It never recalculates or overrides eligibility.

Existing Python CP-SAT code optimizes a period-level deployment/standby allocation from caller-supplied candidate masks. It is not a timetable, route, headway, platform or track-occupancy optimizer. No schedule-level CP-SAT model was added: complete MMTS service times, trainset roster, explicit headway/turnaround requirements and infrastructure occupancy/capacity inputs are not established, and no justified objective ordering/weights are available. Existing allocation CP-SAT and the deterministic allocator were not modified.

Depot management currently contains register and occupancy metadata, but no verified MMTS depot-to-route compatibility, timed stabling occupancy or dispatch/return event feed. No physical depot-capacity or route/platform/track conflict is asserted from register capacity alone.

## UI, persistence and integration

The Schedule Planning page adds a local, reference-aware timetable import preview with filters by route/section, direction, service ID, trainset ID and service date. It shows only row-level structurally valid service stops, source status and cross-route sequence validation. It does not save the imported files or alter the active planning snapshot.

The existing authenticated Firestore lifecycle remains for simulated induction plans only. Schedule/timetable records, imported CSVs and generated timetable proposals are not persisted because no matching collection/rules contract was established. No Firestore rules or schemas changed. No schedule import automatically enters the allocator, CP-SAT allocator, MAPPO, dispatch or approval flow.

## Provenance and limitations

- The local source available for the 2021 historical extraction is `data/raw/station_master/mmts_timetable_2021.pdf`; the similarly named `.txt` file was absent.
- Historical route/station evidence is not current service evidence. Station spelling/code conflicts are listed in the station-master validation report.
- No genuine MMTS service-stop CSV, operating-day calendar, trainset roster/fitness snapshot, route-running/dwell observations, actual arrival/departure data, explicit operational headway or turnaround requirements, or infrastructure occupancy/capacity data were available in this task.
- The configured synthetic demo depot/fleet and passenger scenarios are not MMTS records and are not used to validate an MMTS timetable.
- There is no schedule comparison against multiple imported versions yet; version identity is represented in the model, but no source snapshots are available to compare.
- No current service can be declared operationally feasible from this module. Human review and authoritative source validation remain necessary.
