# Dataset 02 — Hyderabad MMTS routes and sections

## Dataset scope

Dataset 02 contains four historical MMTS timetable route sequences transcribed in Dataset 01 from the South Central Railway (SCR) timetable marked “MMTS TRAIN TIMINGS as on 22.10.2021”. It is a dated project dataset, not a current service catalogue or engineering section register. The sequences produce 66 route-specific consecutive timetable-stop pairs from 70 route-stop mappings.

## Files

- `mmts_routes_final.csv` — one route register row for each of the four 2021 timetable sequences.
- `mmts_route_sections_final.csv` — one row per consecutive pair of timetable stations in each route sequence. The first and last station rows in each route do not produce an extra section beyond adjacent pairs.
- `mmts_2019_source_km_values.csv` — verbatim station-associated KM figures from the 2019 SCR Hyderabad–Lingampalli timetable blocks, with source name/code, row order, block number, and Dataset 01 identity-match status. These values are supporting historical evidence only and are not copied into `section_distance_km`.

## Column definitions

### Route register

| Column | Meaning |
|---|---|
| `route_id` | Existing project-assigned 2021 route key. It is not an SCR-issued route ID. |
| `route_name` | Route heading copied from the Dataset 01 timetable mapping. |
| `source_station_id`, `destination_station_id` | Dataset 01 station IDs at the first and last positions of that ordered sequence. |
| `direction` | Explicit origin-to-destination direction derived from the sequence endpoints. It is not an official UP/DN or signalling direction. |
| `station_count` | Number of station rows in the route sequence. |
| `source_reference` | Historical SCR timetable date/page and Dataset 01 mapping provenance. |
| `source_year` | Timetable year (2021). |
| `evidence_status` | Identifies the sequence as historically timetable-supported and not a claim of current operation. |

### Section register

| Column | Meaning |
|---|---|
| `section_id` | Deterministic project-assigned key using route ID and within-route sequence number (`RSEC-{route_id}-{sequence}`); not an official block-section or asset ID. |
| `route_id`, `sequence_number` | Parent project route key and one-based order of the consecutive pair within that route. |
| `from_station_id`, `to_station_id` | Dataset 01 station IDs for adjacent timetable stops, preserving original mapping order. |
| `from_station_code`, `to_station_code` | Codes in the final Dataset 01 station master. These are station identities, not section IDs. |
| `from_station_name`, `to_station_name` | Standardized Dataset 01 names, with original timetable variations kept in Dataset 01. |
| `section_distance_km` | Blank for every row because no verified pairwise distance is available for these 2021 sequence pairs. |
| `distance_status` | `UNVERIFIED` for every row. The 2019 source KM convention is unresolved and not converted. |
| `source_reference`, `source_year` | SCR 2021 timetable and the mapping page from which this pair's order was derived. |
| `evidence_status` | `HISTORICAL_TIMETABLE_SEQUENCE_ONLY_NOT_ENGINEERING_SECTION`: adjacency means consecutive listed stops, not a verified block section or unique track segment. |

### 2019 source-KM support

`source_km_value_as_printed` preserves the numeric token exactly as printed (or an empty value where the table is blank). `source_km_semantics` states that the meaning is unresolved. `timetable_block_number` distinguishes the two Hyderabad-to-Lingampalli blocks that repeat the same 13 values. `dataset01_match_status` exposes the HCTY/HTCY code discrepancy rather than normalizing it.

## Provenance and date distinctions

1. **2021 route sequences:** The four project route IDs and their ordered station mappings come from the SCR PDF dated 22 October 2021. Dataset 01's 70 mappings are preserved in order. They do not define the full or current MMTS network.
2. **2019 KM support:** SCR's timetable marked “UPDATED AS ON 01.07.2019” prints a `KMs` column for the Hyderabad-to-Lingampalli station rows. The values and station associations are retained separately in `mmts_2019_source_km_values.csv`. The PDF does not define whether these are cumulative or pairwise distances, and they are not used in the section register.
3. **2024 additional route evidence:** The PIB release dated 05-03-2024 reports the inaugural MMTS service Ghatkesar–Lingampalli via Moula Ali–Sanathnagar and a 22 route-km Sanathnagar–Moula Ali infrastructure project. That announcement is documented in `route_section_official_research.md`; it is not inserted into the four 2021 sequences because a full 2024 stop sequence and current schedule were not established here.
4. **Maps and other modes:** SCR division/system maps provide broad rail network context, not proof that each mapped section is MMTS-served. HMRL GTFS is Hyderabad Metro Rail data and is excluded from all MMTS records.

## Limitations and assumptions

- Route IDs and section IDs are local project keys. No official MMTS route-ID or railway engineering section-ID namespace was verified.
- A section row here means an ordered pair of adjacent stops in a historical timetable sequence. It does not assert that the physical railway has a single block section between the pair, that no non-stopping stations lie between them, or that the pair is a unique track segment. Shared infrastructure across opposite routes is represented as route-specific rows.
- All 66 `section_distance_km` values are blank and `distance_status` is `UNVERIFIED`. No distance was inferred from coordinates, map scale, route kilometres, or the 2019 KMs column.
- The 2019 KMs values are historical station-row data with unresolved semantics. Hitech City is printed with code HCTY in 2019 while Dataset 01 standardizes HTCY and records HCTY as a historical variant.
- The official 2019 PDF download endpoint returned an SCR “Site Under Construction” page during this build. The source URL and extracted values are recorded; the original PDF bytes were not preserved locally by this task. No HTML response was saved as a PDF.
- The 2019 and 2021 sources are historical. Current route coverage requires a current SCR timetable/service list with effective dates and stop sequences.

## Source references

- SCR, *MMTS TRAIN TIMINGS as on 22.10.2021*: https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1634899585234-mmts-2021.pdf
- SCR, *MMTS TRAIN TIMINGS, UPDATED AS ON 01.07.2019*: https://scr.indianrailways.gov.in/uploads/files/1562405018637-MMTS.TT-2019.pdf
- PIB, 05-03-2024 MMTS Ghatkesar–Lingampalli inauguration announcement: https://www.pib.gov.in/PressReleseDetailm.aspx?PRID=2011518&lang=2&reg=48
- Dataset 01 station master and route mapping are the local project sources used for IDs and 2021 sequences.
