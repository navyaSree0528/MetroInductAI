# Dataset 05 — Historical MMTS Timetable Extraction Report

**Scope:** first-pass extraction of the historical Hyderabad MMTS timetable. The records are not connected to the current planner.

## Source preservation and provenance

- Publisher/source: South Central Railway (SCR), *MMTS TRAIN TIMINGS as on 22.10.2021*.
- Official source URL: [SCR 2021 MMTS timetable](https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1634899585234-mmts-2021.pdf).
- Pre-existing local source: `data/raw/station_master/mmts_timetable_2021.pdf`.
- Preserved archive copy: `data/raw/timetable/mmts_timetable_2021.pdf` (byte-for-byte copy of the pre-existing PDF).
- Document date: `2021-10-22`.
- Original source retrieval date: **not recorded**; the PDF was already local. The archive copy was created on **2026-12-31 UTC**.
- SHA-256 of both local copies: `6be4a59ddb526d7d60e2ca066efe6b92c4bda0b2740201f5b154f888f1c2bf94`.
- Source pages containing timetable tables: PDF pages 2, 3 and 4. Page 1 contains the date and the notice that 56 services were restored at that point and remaining services would be notified later.

## Extraction method

The PDF’s text and positioned words were extracted with PyMuPDF and the rendered table layouts were inspected. Each train-number column was treated as one historical service record. Printed route headings were linked to the corresponding Dataset 02 project route key; these are not official SCR route IDs. Service origin/destination are the first/last station rows with a printed time in that service column. The row order is retained in each stop record and checked against the Dataset 02 sequence.

Raw source time tokens are preserved in `arrival_time_as_printed` and `departure_time_as_printed`. Parseable values are also normalized as local `HH:MM` strings. A `d` marker populates the scheduled departure field; an `a` marker populates scheduled arrival. Where the table prints separate `a` and `d` rows at a station, they are combined into one station record. No actual times or pass-through events are inferred.

An empty table cell outside a service’s first/last timed station is not emitted as a stop. There were no blank cells inside the extracted first-to-last spans. No unparseable time token or chronology decrease was detected. All source-level decisions still require the review status shown in the CSVs.

## Extracted records

| Measure | Extracted |
|---|---:|
| Train columns / service rows | 56 |
| Distinct printed train-number tokens | 56 |
| Falaknuma–Lingampalli table, PDF page 2 | 17 |
| Lingampalli–Hyderabad table, PDF page 3 | 11 |
| Hyderabad–Lingampalli table, PDF page 3 | 11 |
| Lingampalli–Falaknuma table, PDF page 4 | 17 |
| Stop-time station rows within service spans | 1,014 |
| Rows with at least one source time | 1,014 |
| Parsed scheduled arrival fields | 120 |
| Parsed scheduled departure fields | 958 |
| Services with printed `@` Sunday-exclusion marker | 8 |
| Source `MB-1` / `MB-2` annotations retained without interpretation | 2 |
| Services requiring specific manual review | 11 |
| Stop rows requiring specific manual review | 11 |

At extraction time, all records were pending independent double-check. Task 5C subsequently compared the original PDF table grid against every extracted header and stop-time row: 45 service records and 1,003 stop rows matched, while 11 services and their 11 Hitech City stop rows remain `SOURCE_AMBIGUOUS` because the PDF prints `HCTY` and Dataset 01 standardizes `HTCY`. Their normalized `station_id` remains intentionally blank. See `dataset_05_independent_verification_report.md` and `dataset_05_manual_review_manifest.csv`. `extraction_confidence=HIGH_LAYOUT` describes layout legibility, not current validity.

## Operating-day interpretation

The source footnote states “No service on Sundays” for services marked `@`. Eight printed train columns carry that marker. These are recorded as `SUNDAY_EXCLUDED_MARKED`. The 48 unmarked columns are `OPERATING_DAYS_NOT_SPECIFIED`; they are not assumed to run every day. `MB-1` and `MB-2` are preserved as source annotations with no meaning assigned.

## Output files

- `data/processed/timetable/mmts_2021_train_services.csv` — one row per printed train-number column.
- `data/processed/timetable/mmts_2021_stop_times.csv` — one row per extracted service/station call in source order.

Both CSVs label every row `data_provenance=OFFICIAL_HISTORICAL_SOURCE`, `source_document_date=2021-10-22`, and `operational_validity=CURRENT_STATUS_UNVERIFIED`. Each record includes the source page, URL reference and source PDF SHA-256. The classification refers to the source’s identity and date; it does not assert that the service is currently operated or that the timetable was independently authenticated at byte level.

## Interpretation limitations

- The PDF is a historical timetable snapshot. It is not evidence of current service.
- A blank cell is not a fabricated time. No interior blanks were found within the emitted service spans; partial route starts/ends are represented by first/last printed times.
- The PDF does not provide a complete explicit operating calendar, trainset assignment, actual train movements, or an effective-to date.
- The source includes both `HCTY` and `HTCY` for Hitech City in different table directions. The extraction retains the raw code and does not silently assign the 11 `HCTY` rows to Dataset 01’s station ID.
- `source_retrieval_date` cannot be recovered from the pre-existing file metadata. The archive copy date is recorded separately above.
- Historical records are not imported into Firebase or connected to the operational planner.
