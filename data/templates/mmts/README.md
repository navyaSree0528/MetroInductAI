# Hyderabad MMTS CSV templates

These files contain headers only. They contain no MMTS railway records and must not be used as evidence that an MMTS source is available. See [DATA_DICTIONARY.md](DATA_DICTIONARY.md) for field semantics and [SOURCE_INVENTORY.md](SOURCE_INVENTORY.md) for checked source references and gaps.

- `stations.csv`: source-defined station identifiers and effective dates.
- `routes_sections.csv`: source-defined route/section keys, endpoints and ordered station identifiers.
- `depots.csv`: source-defined depot identity and sourced stabling/facility data.
- `services_timetable.csv`: source-defined service, station sequence, direction and local planned timestamps. Actual running data must be stored separately from the timetable.
- `trainsets.csv`: source-defined rake identity and coach/capacity fields. Capacity measure and source reference are required; do not infer passenger capacity from coach count.
- `passenger_observations.csv`: requires explicit measurement semantics. `STATION_ENTRIES`, `STATION_EXITS`, `OD_JOURNEY`, `SEGMENT_LOAD`, and `TRAIN_ONBOARD_LOAD` are distinct measures. Empty/missing values are not zero. Local timestamp boundaries and timezone must be explicit.
- `maintenance_events.csv`: recorded, due and completed dates are distinct. A due date/inspection reminder must not be recorded as completed maintenance.

Before populating these templates, verify the source system, publisher, reuse terms, snapshot/date range, timezone, ID mappings, units, and null/zero semantics. Preserve raw source files and row identity; record hashes and import/validation reports separately. The browser preview under Depot Management validates a selected CSV but does not persist it. It leaves source declarations unverified and never imports HMRL metro, BMRCL, MTA, synthetic, or test data as genuine MMTS records.
