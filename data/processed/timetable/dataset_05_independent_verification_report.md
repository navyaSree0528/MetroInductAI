# Dataset 05 — Independent Verification of the 2021 MMTS Timetable

**Source reviewed:** South Central Railway (SCR), *MMTS TRAIN TIMINGS as on 22.10.2021*, local archive `data/raw/timetable/mmts_timetable_2021.pdf`.

## Method

Verification was performed against the original PDF source, not by checking CSV structure alone. The ruled timetable tables on PDF pages 2–4 were independently read using PyMuPDF’s table-grid extraction (`find_tables`) and compared cell by cell with the extracted service and stop-time CSVs. The rendered page images were also inspected to confirm table groupings, train-column headings, paired arrival/departure rows, and notes. This second table-grid read is separate from the initial positioned-word extraction.

For each service column, the comparison covered the printed train number, direction/table, route reference, first and last timed station, station order, source station code/name, arrival/departure marker and values, and annotations. Parsed local times were compared in `HH:MM` form while the source-token strings remain in the CSV. Source cells outside the first/last printed-time span were not interpreted as stops. All table annotations were checked against the extracted notes.

## Results

| Measure | Result |
|---|---:|
| PDF train columns independently compared | 56 |
| Service rows verified without a station-identity ambiguity | 45 |
| Service rows needing manual identity review | 11 |
| Stop-time rows independently compared | 1,014 |
| Stop-time rows verified | 1,003 |
| Stop-time rows marked `SOURCE_AMBIGUOUS` | 11 |
| Confirmed transcription errors | 0 |
| Missing or extra service columns | 0 |
| Duplicate train-number tokens in this snapshot | 0 |
| Time-value mismatches | 0 |
| Direction, stop-order, origin/destination mismatches | 0 |
| Sunday `@` markers | 8, all matched |
| `MB-1` / `MB-2` notes | 2, both retained; semantics not stated |

The CSVs’ first-pass `review_status` fields remain unchanged. The independent verification outcome is recorded in `dataset_05_manual_review_manifest.csv`; no extracted timing or source-code value was silently rewritten.

## HCTY / HTCY

The PDF’s Hyderabad–Lingampalli table on page 3 prints `HCTY` for Hitech City in 11 service columns: **47101, 47105, 47107, 47108, 47109, 47111, 47112, 47114, 47116, 47118 and 47120**. Dataset 01 standardizes the station code as `HTCY` and retains `HCTY` as a historical variation. Other 2021 table directions print `HTCY`.

The 11 printed HCTY rows and their times match the original table, but the source station identity is not normalized automatically. Those records retain `source_station_code=HCTY`, have blank `station_id`, and are marked `SOURCE_AMBIGUOUS`. A formally documented and approved alias crosswalk is required before a station ID can be assigned. No correction was made.

## Operating-day and other annotations

Eight train columns carry `@`, and the timetable footnote says “No service on Sundays.” The independent table read matched all eight markers. Unmarked trains remain `OPERATING_DAYS_NOT_SPECIFIED`; the source does not establish a complete weekly calendar for them. `MB-1` and `MB-2` are printed table annotations without an explanation in the PDF, so both are preserved without assigning meaning. No other operating-day restriction was identified in the inspected tables.

The page-1 statement that 56 services had been restored and remaining services would be notified later is retained as source context. It describes the historical publication, not a present-day service count.

## Review manifest

`data/processed/timetable/dataset_05_manual_review_manifest.csv` has one row per extracted service-stop record (1,014 rows) and includes service/train identity, direction, route key, stop sequence, Dataset 02 route position, station code, extracted times, source page/column, verification status, discrepancy, and reviewer action.

- `VERIFIED`: 1,003 stop rows, with no difference found in the independent PDF table-grid comparison.
- `SOURCE_AMBIGUOUS`: 11 HCTY rows, with the code discrepancy and required alias-crosswalk action stated.
- The corresponding 45 service records have all stops independently compared. Eleven service records remain in manual review because each contains the HCTY identity ambiguity.

## Scope and limitations

This verification concerns transcription of a historical schedule. It does not establish current service, actual train running, operational authorization, trainset assignment, or a complete MMTS network. The local source retrieval date was not recorded before this task; its preserved archive copy and SHA-256 are recorded in the extraction report. No HMRL GTFS data was used, and no timetable records were connected to operational planning.

**Outcome:** no confirmed transcription correction was supported by the source. Keep the extracted values as-is; resolve the 11 station-code cases only through an approved explicit crosswalk.
