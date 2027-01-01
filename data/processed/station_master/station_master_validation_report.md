# Hyderabad MMTS station master extraction and validation

## Source and provenance

- Source file present in the workspace: `data/raw/station_master/mmts_timetable_2021.pdf` (4 pages).
- The requested `data/raw/station_master/mmts_timetable_2021.txt` was not present. The station inventory was transcribed from the PDF, including visual review of the station tables on pages 2–4. The PDF extraction utility reported missing font mappings for `Symbol` and `ArialUnicode`; visual review was used to check names, codes and order.
- The PDF identifies itself as **MMTS TRAIN TIMINGS**, dated/as-on **22.10.2021**. Its notice says 56 services were restored at that time and remaining services would be notified later. This is historical timetable information, not proof of current services or actual operation.
- Publisher/page reference recorded in the project source inventory: South Central Railway, [MMTS Train Timings](https://scr.indianrailways.gov.in/offerings/schemes-and-services/preview/1114), linked [2021 timetable PDF](https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1634899585234-mmts-2021.pdf).
- No explicit reuse license was found in the checked source inventory. Attribution and the historical date are retained; reuse permission should be confirmed before redistribution beyond this project.
- Local `MMTS-ST-###` values are stable project row keys created for this extraction. They are not railway-issued station identifiers. Station codes are copied from the timetable. Latitude, longitude and railway division are blank because the source does not provide them.

## Extracted route sections

Route IDs below are local identifiers assigned for this snapshot. Route names preserve the timetable headings. Each direction is a distinct ordered section so station sequence remains faithful to the source.

| Local route ID | Timetable route heading | Source page | Mappings |
|---|---|---:|---:|
| `MMTS-2021-FM-LPI` | `FALAKNUMA - SECUNDERABAD - LINGAMPALLI` | 2 | 22 |
| `MMTS-2021-LPI-HYB` | `LINGAMPALLI - HYDERABAD` | 3 | 13 |
| `MMTS-2021-HYB-LPI` | `HYDERABAD - LINGAMPALLI` | 3 | 13 |
| `MMTS-2021-LPI-FM` | `LINGAMPALLI- FALAKNUMA` | 4 | 22 |

The page 2 heading appears over two timetable column groups; it is represented once as one ordered section, not duplicated. The mapping file contains 70 station-to-route sequence rows.

## Validation results

- Unique station master rows: **26**.
- Route sections: **4**.
- Station-to-route mappings: **70**.
- Duplicate station IDs: **0**.
- Missing station codes: **0**. The Hitech City code conflict below is retained as a manual-review issue rather than silently selecting a corrected value.
- Duplicate `(route_id, station_sequence)` keys: **0**.
- Duplicate station occurrence within the same route section: **0**.
- References from route mappings to station master IDs that are missing: **0**.
- Source rows with blank station names or codes: **0** in the reviewed route sequences.
- No coordinates, railway division, operational status, currentness or service availability were inferred.

## Manual verification required

The master uses the first clearly legible page-2 spelling/code as its displayed value where available. These values are not reconciled against an independent station authority. The `MANUAL_VERIFICATION` status is intentional.

| Station code / local ID | Source variants observed | Issue |
|---|---|---|
| `NCHS` / `MMTS-ST-015` | `N.C. Hospital`, `N. C. Hospital`, `Nature Cure Hospital` | Name punctuation and expanded-name variant across pages 2–4. The code is consistently `NCHS`. |
| `FNB` / `MMTS-ST-016` | `Fatehnagar`, `FATEH NAGAR` | Spacing/name rendering differs across pages 2–4. |
| `HTCY` / `MMTS-ST-019` | `Hitech city` / `HITECH CITY`; codes `HTCY` and `HCTY` | Page 3 return table prints `HCTY`; other occurrences show `HTCY`. Master retains the first page-2 code `HTCY`; the source conflict remains unresolved. |
| `HFZ` / `MMTS-ST-020` | `Hafizpeta`, `HAFEEZPET` | Spelling differs across pages 2–4. The source code is consistently `HFZ`. |
| `LPI` / `MMTS-ST-022` | `Lingampalli`, `LINGAMPALLI`, `LINGAM PALLI` | Spacing/case differs across pages 2–4. The source code is consistently `LPI`. |

Case-only differences (for example title case versus uppercase) were not treated as separate stations. No names or codes were silently corrected. The route mapping refers to the local master key; all source variants and the unresolved Hitech City code are documented here.

## Interpretation and limitations

The timetable supports transcription of historical station labels, station codes, ordered route sections and schedule direction. It does not establish a current MMTS station register, route availability today, current timetable, service operation, station coordinates, division, passenger counts, OD flows, train capacity or station operational status. This extraction does not use HMRL metro or Bengaluru Metro data.
