# Dataset 05 — Train Timetable Data Availability Report

**Scope:** availability of source-backed Hyderabad MMTS timetable data in the current repository and requirements for a defensible Dataset 05. No timetable rows were created or changed.

## Availability summary

| Question | Finding |
|---|---|
| Is genuine MMTS timetable source material present? | Yes. One local four-page SCR-attributed MMTS timetable PDF, dated “as on 22.10.2021.” |
| Is it historical or current? | Historical. It explicitly reports a restoration snapshot and does not establish current service validity. |
| Are train numbers available? | Yes, printed in service columns. Text extraction finds 56 distinct five-digit `47xxx` tokens. Exact table-column association requires reviewed transcription. |
| Are station sequences and times available? | Yes, by table/direction in the PDF, with station rows/codes and scheduled times. These have not been normalized to one row per service-stop. |
| Are operating days available? | Partially. `@` markers and a “No service on Sundays” note are present. Full service-day calendars and effective dates are not established for every service. |
| Are actual train movements available? | No. The PDF is a published timetable, not actual arrival/departure evidence. |
| Are trainset assignments available? | Not established in the local PDF tables or normalized source data. |
| Is a current complete MMTS timetable available? | Not found in the repository. Current source evidence must be requested/verified with SCR/Hyderabad Division. |
| Does HMRL GTFS fill the gap? | No. The local GTFS feed identifies HMRL / Hyderabad Metro Rail and is for a different rail system. |
| Is a normalized MMTS timetable dataset already present? | No. The MMTS timetable CSV is a header-only project template. Existing Dataset 01 has station order only; Dataset 02 has historical route sequences and adjacent stop pairs, not train-level timings. |

## Source and compatibility details

The available MMTS source is `data/raw/station_master/mmts_timetable_2021.pdf`. The document header states “MMTS TRAIN TIMINGS as on 22.10.2021”; page 1 says 56 services were restored at the time and remaining services would be notified later. The PDF’s tables contain four historical directions. Scheduled time tokens use inconsistent typography and include arrival/departure markers; a source-preserving transcription and visual check are required.

The local PDF’s extracted code tokens include all 26 standardized Dataset 01 codes plus `HCTY`. Dataset 01 standardizes Hitech City as `HTCY` and retains `HCTY` as a historical variation. Both `HTCY` and `HCTY` appear in different 2021 table sections. Keep the discrepancy in source text and require an explicit reviewable crosswalk for normalized use.

Dataset 02 contributes four project-keyed 2021 stop sequences and 70 route-stop mappings. Those mappings cannot validate a train-specific sequence until each service column is transcribed. They are not official Railway route IDs, and do not represent a complete current MMTS network. Dataset 02’s 66 adjacent-stop rows have no verified pairwise distances; Dataset 05 must not derive running times or distances from them.

The HMRL snapshot under `data/raw/hmrl_gtfs/2026-12-01/` includes routes, trips, stop times, calendars, stops and shapes. Its `agency.txt` identifies `HMRL / Hyderabad Metro Rail`; `feed_info.txt` names Open Data Telangana and declares 2026-11-03 through 2030-01-01. It demonstrates that structured scheduled-service data exists for HMRL, not that those routes or trips are MMTS. No HMRL rows should be imported into Dataset 05.

## Missing information and risks

1. **Current service source:** a current SCR/Hyderabad Division timetable or service list with publication date, effective-from/effective-to, all active services, complete stops and times is absent.
2. **Service identity and calendar:** the 2021 document prints train numbers and some Sunday exclusions, but does not provide a stable route/service ID namespace or a complete machine-readable operating-day calendar. Establish how service numbers map to the desired Dataset 05 service key and how special-day exceptions are represented.
3. **Timetable transcription:** table columns are visually arranged and PDF text extraction can obscure column association. Review the original PDF page layout for every train number × station time cell, arrival/departure marker, blank, and `@` annotation. Keep raw tokens and page/table coordinates for auditability.
4. **Station crosswalk:** preserve HCTY/HTCY as a source-code ambiguity; do not resolve by code substitution alone. Use station name plus code and retain the original token.
5. **Route coverage:** the 2024 government announcement documented a Ghatkesar–Lingampalli MMTS service via Moula Ali–Sanathnagar, but it is not a complete current timetable or full stop sequence in this repository. The 2021 four-route Dataset 02 cannot stand for current coverage.
6. **Trainset and actual operation:** no trainset allocation, actual arrival/departure, cancellation, or run-level evidence is available from these timetable sources.
7. **Rights and authenticity:** preserve the SCR source URL, retrieval/archive details, file hash, and attribution. Existing notes report no explicit reuse license verified; confirm applicable reuse terms before redistributing the source PDF or derived full timetable.

## Recommended next steps

1. Obtain the latest effective MMTS timetable/service list directly from SCR or Hyderabad Division, ideally as an official PDF/Excel/GTFS-like export, and record the source URL, retrieval timestamp, publication/effective dates, and SHA-256.
2. Ask SCR to clarify whether the 2021 PDF is the complete published timetable for that date, the service-number scope, the Sunday `@` semantics, the HCTY/HTCY source variation, and the exact validity interval.
3. Create a reviewed, source-preserving transcription of the 2021 PDF as a **historical** snapshot only. Keep raw printed service IDs, station names/codes, times and annotations alongside normalized values and reviewer status.
4. Validate each service’s ordered stops against Dataset 01/02 without forcing mismatches into the four project route keys. Record unknown/new stations as unresolved until Dataset 01 is separately extended through an approved source-backed task.
5. Only after source acquisition and schema review, build an import/validation test suite for Dataset 05. Keep scheduled, actual and synthetic records separate; do not connect unverified historical schedules to operational planning.

## Conclusion and next implementation task

**Genuine MMTS timetable data available:** a historical SCR-attributed 2021 PDF with train-number tokens, station rows/codes, scheduled times and limited Sunday annotations. **Verified current MMTS timetable:** none found. The source can support a carefully reviewed historical transcription, but not a claim of current service or an operational schedule.

The next task should be **Dataset 05B — Acquire and transcribe an authoritative MMTS timetable snapshot**: first obtain the current SCR source (or explicitly scope the work to the 2021 historical snapshot), preserve it and its hash, then manually/visually transcribe each service and stop with raw values, explicit exceptions, provenance, and an HCTY/HTCY review flag. Do not generate timetable rows from the HMRL GTFS feed or from synthetic assumptions.
