# Dataset 05 — Historical MMTS Timetable Validation Report

**Validation scope:** structural, reference, timetable-order and provenance checks plus an independent comparison against the original 2021 PDF table grid. This validates historical transcription only; it does not establish current operations or independent publisher-byte authenticity.

## Summary

| Check | Expected / rule | Actual | Result |
|---|---|---:|---|
| Service rows | 17 + 11 + 11 + 17 train columns from the four PDF tables | 56 | PASS |
| Stop-time rows | One extracted station call per service within its first/last printed-time span | 1,014 | PASS |
| Rows with a printed time | At least one parseable source event per emitted row | 1,014 | PASS |
| Distinct train-number tokens | Unique within this one PDF snapshot | 56 of 56 | PASS |
| Duplicate project service IDs | 0 | 0 | PASS |
| Duplicate `(service_id, stop_sequence)` keys | 0 | 0 | PASS |
| Dataset 02 route references | Existing project route IDs only | 4 referenced | PASS |
| Route positions | Increasing and unique within each service | 56 services | PASS |
| Exact Dataset 01 station-code matches | Every source code equal to standardized code | 1,003 rows | PASS WITH EXCEPTION |
| HCTY/HTCY source discrepancy | Preserve and flag; do not force station ID | 11 rows flagged, blank station IDs | REVIEW REQUIRED |
| Independent source-grid comparison | Every service header and extracted stop/time cell checked against original PDF | 56 services / 1,014 stop rows; 0 transcription mismatches | PASS WITH EXCEPTION |
| Independent verification manifest | One row per extracted stop record | 1,003 `VERIFIED`, 11 `SOURCE_AMBIGUOUS` | PASS |
| Unparseable times | 0 | 0 | PASS |
| Chronology decreases in extracted event order | 0 | 0 | PASS |
| Required provenance values | Historical source, 2021-10-22, current status unverified | All service and stop rows | PASS |
| Current schedule validity | Must not be asserted from a 2021 snapshot | `CURRENT_STATUS_UNVERIFIED` throughout | PASS |

## Route and reference checks

The service rows reference the existing Dataset 02 route keys as follows:

| Project route key | Services | Stop rows | PDF page |
|---|---:|---:|---:|
| `MMTS-2021-FM-LPI` | 17 | 364 | 2 |
| `MMTS-2021-LPI-HYB` | 11 | 143 | 3 |
| `MMTS-2021-HYB-LPI` | 11 | 143 | 3 |
| `MMTS-2021-LPI-FM` | 17 | 364 | 4 |
| **Total** | **56** | **1,014** | |

For every service, `dataset02_route_sequence` is unique and strictly increasing. Origin and destination are the first and last timed source rows, so partial-route services can begin or end at an intermediate station. This does not create a new route or claim that all services traverse the entire Dataset 02 route.

The source codes match Dataset 01 for 1,003 stop rows. The remaining 11 rows are the Hyderabad–Lingampalli table’s Hitech City entries printed as `HCTY`; Dataset 01 standardizes that station as `HTCY`. These rows preserve `source_station_code=HCTY`, have blank `station_id`, and are marked `MANUAL_REVIEW_REQUIRED`. No other unmatched code was found in the extracted service-stop records. Source spelling variations such as `HAFEEZPET` versus Dataset 01’s `Hafizpeta`, and `Nature Cure Hospital`, are retained as source station names; codes are used for the exact match check.

## Timing and service checks

- Normalized wall times are in `HH:MM`; raw tokens remain alongside them.
- All 1,014 extracted stop rows have at least one source time. The CSV contains 120 arrival values and 958 departure values. Some table rows print both arrival and departure markers; a blank side remains `UNKNOWN` rather than being inferred.
- All time values parsed successfully. No decreasing event-time sequence was detected within a service’s extracted stop order. This is a consistency check on the printed local clock values, not proof of a real-world run or date-specific operation.
- Eight services have an `@` marker and are labeled `SUNDAY_EXCLUDED_MARKED`, consistent with the PDF note. The other 48 services are labeled `OPERATING_DAYS_NOT_SPECIFIED`; no full calendar is inferred.
- Two `MB-1`/`MB-2` table annotations are retained without interpretation.
- The source table has partial-route blank cells before/after first/last printed times. These are not turned into zero times or emitted as stops. No blank cell was found inside the emitted first-to-last span.

## Review status and unresolved cases

| Review item | Count | Handling |
|---|---:|---|
| Service rows with specific manual-review issue | 11 | All are train numbers 47101, 47105, 47107, 47108, 47109, 47111, 47112, 47114, 47116, 47118 and 47120 in the HYB-to-LPI table. Their Hitech City code is HCTY; station ID is blank. |
| Stop rows with specific manual-review issue | 11 | The corresponding Hitech City rows, one per service above. |
| Other service rows independently compared with source | 45 | No header, route, endpoint, annotation, stop-order or time mismatch. |
| Other stop rows independently compared with source | 1,003 | Marked `VERIFIED` in the separate verification manifest. |
| Unparseable or missing times within extracted span | 0 | No values were invented. Blank arrival/departure side at a marked a/d station remains unknown where not printed for that service. |

The independent ruled-table comparison is documented in `dataset_05_independent_verification_report.md`; the row-level result is in `dataset_05_manual_review_manifest.csv`. The first-pass CSV `review_status` fields were not rewritten. The manifest marks 1,003 stop records `VERIFIED` and 11 `SOURCE_AMBIGUOUS`. The corresponding 45 service records have no source discrepancy; 11 service records remain unresolved because of their HCTY station row. `HIGH_LAYOUT` extraction confidence is not itself verification. The 11 HCTY rows cannot be normalized until an explicit, approved source-code crosswalk is documented. The meaning of `MB-1` and `MB-2` remains unknown.

## Provenance and scope validation

- The archived PDF and the pre-existing local source have identical SHA-256: `6be4a59ddb526d7d60e2ca066efe6b92c4bda0b2740201f5b154f888f1c2bf94`.
- Source retrieval date is unavailable because the local PDF pre-existed this task; the archive copy date is 2026-12-31 UTC.
- Every service and stop row carries `OFFICIAL_HISTORICAL_SOURCE`, `2021-10-22`, `CURRENT_STATUS_UNVERIFIED`, source page, URL and source hash.
- Dataset 01 and Dataset 02 files were read for validation and were not changed. No HMRL GTFS data was used.
- No record was sent to the planner or persisted to Firebase.

## Final status

**Historical extraction: PASS WITH 11 identity-review items.** Independent comparison of the original PDF’s ruled table grid found zero confirmed transcription errors across 56 service columns and 1,014 stop rows. Forty-five service records and 1,003 stop rows are verified against the source; 11 services and their 11 HCTY stop rows remain ambiguous until an explicit alias crosswalk is approved. This remains historical evidence only, not a current MMTS timetable or operational planning input.
