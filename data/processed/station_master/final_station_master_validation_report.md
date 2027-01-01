# Final Hyderabad MMTS station master validation report

## Source files and integration

- Historical station master: `mmts_station_master.csv` (2021 timetable transcription; retained unchanged).
- Historical route mapping: `mmts_station_route_mapping.csv` (retained unchanged and copied byte-for-byte to the final mapping file).
- Identity evidence: `station_identity_verification.csv` matched against the Indian Railways station-name directory: <https://indianrailways.gov.in/station_name.pdf>.
- Coordinate evidence: `station_coordinate_research.csv`; source URL and source type are carried into every final station row.
- Historical timetable: South Central Railway MMTS timetable dated 22-10-2021: <https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1634899585234-mmts-2021.pdf>.

## Validation results

- Final station rows: **26**.
- Unique station IDs: **26**.
- Final route mapping rows: **70** (all original rows accounted for; exact byte copy).
- Duplicate route/sequence keys: **0**.
- Missing station references from route mappings: **0**.
- Missing coordinate values: **0**.
- Coordinates parsed as numeric and within latitude/longitude ranges: **26 of 26**.
- Coordinate source and status present for each row: **26 of 26**.
- Coordinate statuses claiming official verification: **0**.
- Railway division and operational status: blank; no values were inferred.

## Identity, naming and code decisions

Standardized names and station codes use the official directory values; historical timetable names remain in `historical_timetable_name`. The reported HTCY/HCTY discrepancy is retained in `historical_code_variations`; the standardized station code is **HTCY**, supported by the official directory and the repeated HTCY entries in the historical timetable. The isolated HCTY printing is treated as a historical source variant and is not removed from audit evidence.

Other spelling/spacing differences (including NCHS, FNB, HFZ, LPI and directory display variants) remain traceable in the identity variation columns. No original source label was silently overwritten.

## Coordinate limitation

All 26 coordinates are researched secondary-source values, not official railway geospatial verification. `coordinate_verification_status` is `SECONDARY_SOURCE_ONLY` for each station. Coordinates should not be treated as surveyed asset locations or operational GIS authority. No HMRL coordinates were used.

## Output files

- `mmts_station_master_final.csv`
- `mmts_station_route_mapping_final.csv`
- `final_station_master_validation_report.md`
