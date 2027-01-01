# Dataset 05 — Hyderabad MMTS Train Timetable Source Audit

**Audit scope:** repository-local timetable and schedule evidence, source identity, data shape, and fit with Datasets 01–02. This is a source audit only; no timetable dataset or application code was changed.

## Executive finding

The repository contains one raw, MMTS-specific train timetable: `data/raw/station_master/mmts_timetable_2021.pdf`, a four-page South Central Railway (SCR) publication headed **“MMTS TRAIN TIMINGS as on 22.10.2021.”** It is historical. Its tables print train numbers, station rows/codes, scheduled times and limited Sunday notes. The document says 56 MMTS services had been restored at that point and that remaining services would be notified later. This wording makes it a dated, partial-restoration snapshot, not a current or complete service catalogue.

The PDF has not been normalized in the repository to one service-stop row per train and station. The Dataset 01 mapping captures four historical ordered station sequences (70 route-stop mappings); it is not a timetable transcription and does not retain each train’s time at each stop. No current complete MMTS service timetable, effective-date range, trainset assignment, or observed/actual running-time record was found.

## Repository inventory and source identity

| Source / location | System and coverage | Date / nature | Authenticity and limits | Audit classification |
|---|---|---|---|---|
| `data/raw/station_master/mmts_timetable_2021.pdf` | Hyderabad MMTS; tables headed Falaknuma–Secunderabad–Lingampalli, Lingampalli–Hyderabad, Hyderabad–Lingampalli, and Lingampalli–Falaknuma | SCR document says “as on 22.10.2021”; four-page historical timetable | Local PDF title/header and metadata are consistent with the SCR timetable referenced in Dataset 01/02 documentation and the official SCR publication URL. A local cryptographic signature or preserved acquisition hash was not found, so byte-level publisher authenticity is not independently proven by this audit. | Official-source-attributed, historical MMTS evidence |
| `data/processed/station_master/mmts_station_route_mapping_final.csv` | Dataset 01 station references/order derived from the 2021 MMTS publication | 70 rows, four project-assigned direction sequences | Contains station IDs and order, not train-by-train times, service days, or service IDs. It cannot stand in for a train timetable. | Historical source-derived mapping |
| `data/processed/route_sections/mmts_routes_final.csv` and `mmts_route_sections_final.csv` | Dataset 02 route keys and adjacent pairs from the four 2021 sequences | Four routes and 66 pairs | IDs are project-assigned; pairs are consecutive timetable stops, not official train services or engineering block sections. Distance fields are blank/unverified. | Historical sequence evidence |
| `data/templates/mmts/services_timetable.csv` | Project import template | Header only; zero timetable records | Defines a future long-form service-stop CSV shape. It contains no source data. | Empty template |
| `data/raw/hmrl_gtfs/2026-12-01/` (`agency.txt`, `feed_info.txt`, `routes.txt`, `trips.txt`, `stop_times.txt`, `calendar.txt`, and related files) | Hyderabad Metro Rail (HMRL), not MMTS | GTFS snapshot directory dated 2026-12-01; `feed_info.txt` declares 2026-11-03 through 2030-01-01 | Agency row names Hyderabad Metro Rail and `agency_id=HMRL`; feed publisher is Open Data Telangana. It contains structured scheduled trips, stop times, routes and service calendars for HMRL. It is not MMTS evidence and does not prove actual operations. | Separate HMRL scheduled-service data; excluded from Dataset 05 MMTS evidence |
| `data/processed/route_sections/mmts_2019_source_km_values.csv` | Station-associated `KMs` values referenced from an SCR 2019 MMTS timetable | 26 repeated source-row occurrences across two timetable blocks | Supporting historical KM tokens only; timetable PDF is not stored locally and KM semantics were not established. It has no per-train timetable rows. | Historical support only, not Dataset 05 service timetable |

The repository-wide file-name inventory found no additional MMTS timetable CSV, Excel, JSON or raw schedule PDF. The other schedule-adjacent source is the HMRL GTFS snapshot above. No train schedule data was identified in application-generated files as an independent MMTS source.

## What the 2021 MMTS PDF establishes

The four tables are organized by corridor/direction and show station rows with printed station codes and a column for each printed train number. The extracted PDF text contains **56 distinct five-digit `47xxx` number tokens** across pages 2–4, consistent in count with the page-1 “56 MMTS services are restored” notice. This is a text-layout inventory, not a certified transcription of every train column: page layout, column alignment, superscript/`@` marks, and the association of every time cell to a train header require a visual, row-by-row transcription before producing service records.

The tables contain station-level scheduled time values and arrival/departure markers (`a`/`d`). The printed formats vary (`06:30`, `06.00`, `06 30`, etc.); retain raw strings during transcription and record any normalization rule. A time at a stop is schedule evidence, not an actual arrival/departure observation. The source includes `@` markers and a “No service on Sundays” note for marked services. It does not establish a complete weekday calendar for every service, nor a service validity end date.

The timetable date “as on 22.10.2021” is a publication/snapshot date. It is not sufficient evidence for a `valid_to` date or for current operation. No trainset/rake assignment is established in the extracted tables.

## Dataset 01 compatibility check

Compared code-like tokens extracted from the local PDF against `data/processed/station_master/mmts_station_master_final.csv`:

- 26 unique standardized Dataset 01 station codes are represented in the PDF token inventory and match Dataset 01 station IDs.
- One additional PDF code token, **`HCTY`**, has no exact standardized-code match. Dataset 01 uses **`HTCY`** for Hitech City and records `HCTY` as a historical code variation. The PDF itself contains both spellings in different timetable tables. This is a confirmed source inconsistency; it must remain visible and must not be silently normalized in source evidence.
- Dataset 01 contains 26 station records. Its four mapped sequences contain 70 station rows. This audit did not find another unknown station code in the 2021 PDF token inventory, but it did not certify every station/time cell through a manual full transcription.
- The station-code match does not validate every service’s route sequence. Service-level route/order validation requires extracting each individual train column into ordered stop records and checking those records against Dataset 02. Dataset 02’s four routes are historical sequence references, not an exhaustive current route catalogue.

No train identifier is duplicated among the 56 extracted five-digit number tokens. This is a lexical token check only; the table’s service identity scope and any service-number reuse across dates/directions require authoritative interpretation before creating a uniqueness constraint. No individual train-to-trainset assignment is present.

## Current timetable implementation found

- `src/types/mmtsRailwayData.ts` defines `MmtsScheduledStop` with service ID, service date, route/direction, stop sequence, station ID, planned local arrival/departure, timezone, optional trainset ID, and provenance. `data/templates/mmts/services_timetable.csv` mirrors this long-form structure. It has no effective-from/effective-to columns, no train number field, no operating-day field, and no raw printed-time field.
- `src/services/mmtsRailwayDataImport.ts` parses and validates CSV previews, records provenance as unverified, and checks structure/references. It does not make a preview a persistent timetable.
- `src/components/ScheduleTimetableImportPanel.tsx` loads station, route and service CSVs in order, previews and cross-validates them locally, and labels the workflow “LOCAL PREVIEW · NOT PERSISTED.” It has no persistence callback.
- `src/types/railwaySchedule.ts` provides a more general schedule contract with train number, service date, timezone, operating days, effective range, provenance and status. Its scheduled/actual stop fields are distinct. `src/services/railwaySchedule.ts` validates references and timings; the result contract explicitly declares `canUseForOperationalPlanning: false`. A supported type or validator is not evidence that verified MMTS timetable rows exist.

## Classification and conclusion

| Finding | Classification |
|---|---|
| Printed train numbers, station order/codes, and scheduled times in the SCR 2021 PDF | Supported by a historical MMTS timetable |
| Four Dataset 01/02 route sequences and 70 stop mappings | Historical source-derived evidence; not current-complete |
| HCTY/HTCY code inconsistency | Confirmed ambiguity within the historical source; requires explicit crosswalk review |
| HMRL GTFS trips/calendars/stop times | Structured HMRL scheduled service only; not MMTS and not actual operation |
| Current complete MMTS service list, dates, stop times, calendars and trainset assignments | Not available in the repository / requires current SCR evidence |
| Local normalized MMTS service-stop records | Not found; template is empty |

**Conclusion:** Genuine MMTS timetable evidence is available only as a historical 2021 SCR PDF. It is useful for a provenance-preserving historical transcription after careful table interpretation. It is not verified as current. Obtain a current effective MMTS timetable/service list from SCR/Hyderabad Division before treating any records as a current schedule or integrating them into operational planning.
