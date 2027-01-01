# Dataset 04 — Hyderabad MMTS OD Data Source Audit

**Audit type:** repository inspection and read-only data validation
**Dataset target:** Origin-Destination Passenger Demand for Hyderabad MMTS
**Conclusion:** Dataset 04 genuine passenger-journey observations are not present in the inspected repository. Dataset 03's OD table is synthetic and must remain a separate dataset.

## Scope and files inspected

### Dataset 01 — station master

- `data/processed/station_master/mmts_station_master_final.csv`
- `data/processed/station_master/mmts_station_route_mapping_final.csv`
- `data/processed/station_master/final_station_master_validation_report.md`
- `data/processed/station_master/station_identity_verification.csv`
- `data/processed/station_master/station_coordinate_research.csv`

### Dataset 02 — historical route and section references

- `data/processed/route_sections/mmts_routes_final.csv`
- `data/processed/route_sections/mmts_route_sections_final.csv`
- `data/processed/route_sections/mmts_2019_source_km_values.csv`
- `data/processed/route_sections/final_dataset_02_validation_report.md`
- `data/processed/route_sections/dataset_02_documentation.md`
- `data/processed/route_sections/mmts_2019_kilometer_verification.md`
- `data/raw/station_master/mmts_timetable_2021.pdf`

### Dataset 03 — synthetic demand

- `data/processed/passenger_demand/synthetic/synthetic_od_demand.csv`
- `data/processed/passenger_demand/synthetic/synthetic_station_demand.csv`
- `data/processed/passenger_demand/synthetic/synthetic_section_loads.csv`
- `data/processed/passenger_demand/synthetic/simulation_parameters.json`
- `data/processed/passenger_demand/synthetic/dataset_03_summary.json`
- `data/processed/passenger_demand/synthetic/dataset_03_documentation.md`
- `data/processed/passenger_demand/synthetic/dataset_03_validation_report.md`
- `ml/src/metroinduct_ml/mmts_synthetic/dataset.py` (`_choose_od_pairs`, OD writer, generated-output validation)

### Other OD ingestion and source references

- `data/templates/mmts/passenger_observations.csv` (header-only template)
- `data/templates/mmts/SOURCE_INVENTORY.md`
- `src/types/hyderabadDemand.ts`
- `src/types/mmtsRailwayData.ts`
- `src/services/hyderabadDemandIngestion.ts`
- `src/services/hyderabadOdDemandProcessing.ts`
- `src/components/HyderabadDemandIngestionWorkspace.tsx`
- `src/components/RouteAnalysisPage.tsx`
- `ml/docs/hyderabad-demand-planning-integration.md`
- `ml/docs/mmts-platform-scope-and-readiness.md`

The repository search covered data files and names/content associated with OD, origin/destination, journeys, surveys, boardings/alightings, UTS and PRS. Search results in source code and tests include schemas, examples and synthetic generation logic; these are not source evidence of actual passenger journeys.

## Existing OD-shaped data inventory

| File/source | Provenance and meaning | Reusable purpose | Not suitable for |
|---|---|---|---|
| `data/processed/passenger_demand/synthetic/synthetic_od_demand.csv` | Dataset ID `DATASET_03`, version `MMTS_SYNTHETIC_DEMAND_V1`, all rows marked `SYNTHETIC`. Counts are independently simulated, not observed tickets or journeys. | Pipeline development, deterministic tests, synthetic UI demonstrations, and synthetic route-order analysis with the qualification retained. | Genuine passenger-demand claims, calibrated forecasting, operational planning, or Dataset 04 observed records. It must not be relabelled as real OD. |
| `data/templates/mmts/passenger_observations.csv` | Empty schema template; contains a header and no observations. | A starting point for structured imports after provenance and field semantics are agreed. | Evidence of availability or a completed Dataset 04. |
| `data/raw/station_master/mmts_timetable_2021.pdf` | SCR historical timetable dated 22-10-2021; provides scheduled station sequences/times in its historical snapshot. | Historical stop-order reference only. | Passenger journey counts, actual passenger movements, current service, or OD demand. |
| `data/raw/hmrl_gtfs/2026-12-01/*` | HMRL Hyderabad Metro GTFS snapshot: stops, routes, trips, calendars, stop times, shapes and related files. | Separate Hyderabad Metro network/schedule analysis. | MMTS passenger counts, MMTS OD, or MMTS station identity. GTFS is not a passenger-journey dataset. |
| `ml/data/mta_jan_aug_2024*` | MTA New York subway station-hour ridership archives/manifests and verification material. | Separate external-geography station-entry/ridership analysis. | Hyderabad or MMTS OD journeys; it does not establish origin-destination pairs. |

No genuine MMTS UTS/PRS extract, passenger survey, OD matrix, station-pair count table, boarding/alighting observation table, or other row-level MMTS passenger-journey source was found in project data. This is a repository finding, not a claim that no such data exists outside the project.

## Dataset 03 synthetic OD schema and generation

The existing synthetic file has these columns:

```text
timestamp_local, timezone, route_id, direction,
origin_station_id, destination_station_id,
passenger_journeys_simulated, measurement_type, data_provenance,
dataset_id, simulation_version, random_seed, relationship_status
```

The period is 2023-01-01 00:00 through 2025-12-31 23:00 inclusive, one local hour at a time in `Asia/Kolkata`. Dataset 03 records 26,304 timestamps and 315,648 OD rows (12 rows at every hour), with SHA-256 `e68b9b6218664d0e760a832ee81cbc2a7f16b4216217f32c36e87679e8919f26`. The count values range from 0 to 203; 2,789 generated rows contain an explicit simulated zero. A zero here is only a generated value and is not evidence that no passengers travelled.

`_choose_od_pairs` groups Dataset 01 mapping rows by Dataset 02 project route ID, orders station IDs by historical sequence, creates all forward ordered pairs (`i < j`), excludes `MMTS-ST-019`, and deterministically selects three spread-out pairs per route. For each of four historical route IDs, those same three pairs are emitted at each of the 26,304 hours. Passenger counts are independently generated with the seeded truncated-normal approximation to a Poisson count. They are not derived from simulated station `passengers_in`/`passengers_out`. The `direction` field is copied from the project route register; it means the direction of that historical listed sequence, not observed journey direction or verified current service direction. `relationship_status` explicitly says the pair is historical-sequence-compatible, not current-service evidence.

## Read-only compatibility checks

The file was streamed and checked against the final Dataset 01 and Dataset 02 CSVs. No dataset bytes were changed.

| Check | Result |
|---|---:|
| OD records | 315,648 |
| Distinct local hourly timestamps | 26,304 |
| Distinct route IDs | 4 (project-assigned 2021 IDs) |
| Pair definitions | 12; 3 for each route |
| Rows per pair definition | 26,304 for each |
| Unknown origin station IDs | 0 rows |
| Unknown destination station IDs | 0 rows |
| Unknown route IDs | 0 rows |
| Route direction mismatches | 0 rows |
| Pair sequence/order mismatches | 0 rows |
| Same-station origin/destination rows | 0 |
| Negative or invalid count rows | 0 |
| Rows containing station codes | 0; only project station IDs are stored |
| Rows containing a distance | 0 |
| Provenance/measure | All `SYNTHETIC` / `OD_JOURNEYS_SIMULATED` |

These checks establish internal consistency with the historical project sequence and schema, not real-world plausibility, current MMTS service, route usage, or empirical journey volumes.

### HTCY / HCTY

Dataset 01 standardizes station `MMTS-ST-019` as HITECH CITY / `HTCY` based on the cited official station-name directory. Its audit fields preserve one historical 2021 timetable `HCTY` spelling as a source-code variation; other entries in that historical timetable use `HTCY`. Dataset 03 lists `MMTS-ST-019` in `ambiguous_station_ids_excluded_from_od`, and the synthetic OD file contains no records referring to that station. No `origin_station_code` or `destination_station_code` is present in the synthetic schema.

For Dataset 04 ingestion, preserve a source's literal code (`HCTY` or `HTCY`) and retain the canonical station ID separately. Do not silently accept the tokens as interchangeable. Apply a documented/reviewed source crosswalk only when the source's station identity and intended code semantics are established.

## Application reuse boundary

`src/services/hyderabadOdDemandProcessing.ts` aggregates accepted records only when the imported dataset measure is `OD_JOURNEYS`; it requires canonical origin and destination station IDs and explicit Asia/Kolkata timestamp semantics. It keeps a sparse matrix: an absent pair is unknown/unobserved, not zero. `RouteAnalysisPage.tsx` consumes a demand import held in the browser session and displays OD rows only for an OD import; it does not automatically load Dataset 03 as genuine demand. This architecture can be reused for appropriately labelled synthetic development or a future validated import, but the current Route Analysis path does not turn timetable pairs or station-entry data into journeys.

## Audit conclusion

Dataset 03 offers structurally route-order-compatible synthetic OD scenarios for development only. Dataset 01 and Dataset 02 provide historical identities and sequence relationships, not passenger journeys. The inspected repository contains no verified genuine MMTS OD records. Dataset 04 must remain unavailable/unpopulated until a legitimate source, permissions, definitions and identity mappings are established. No synthetic rows were copied or relabelled as Dataset 04.
