# Final Dataset 02 Validation and Integrity Audit

**Audit date:** 2026-11-28  
**Scope:** Read-only validation of Dataset 02 against Dataset 01. No source CSV or application code was modified.

## Files audited

Dataset 02:

- `data/processed/route_sections/mmts_routes_final.csv`
- `data/processed/route_sections/mmts_route_sections_final.csv`
- `data/processed/route_sections/mmts_2019_source_km_values.csv`
- `data/processed/route_sections/dataset_02_documentation.md`

Dataset 01 references:

- `data/processed/station_master/mmts_station_master_final.csv`
- `data/processed/station_master/mmts_station_route_mapping_final.csv`

## Validation summary

| Check | Expected | Actual | Result |
|---|---:|---:|---|
| Historical route records | 4 | 4 | PASS |
| Dataset 01 route-stop mappings | 70 | 70 | PASS |
| Consecutive sections (`sum(station_count - 1)`) | 66 | 66 | PASS |
| Unique route IDs | 4 | 4 | PASS |
| Unique section IDs | 66 | 66 | PASS |
| Section sequence numbers continuous within each route | 1 through route stop count minus 1 | Yes, all 4 routes | PASS |
| Section endpoints in Dataset 01 station master | 132 endpoint references valid | 132 | PASS |
| Section pairs equal consecutive Dataset 01 mapping stops | 66 | 66 exact ordered pairs | PASS |
| Populated numeric section distances | 0 expected pending verification | 0 | PASS |
| Sections with `distance_status=UNVERIFIED` | 66 | 66 | PASS |
| 2019 source-KM records | 26 (13 in each repeated source block) | 26 | PASS |
| 2019 source block contents | Same 13 source rows in each block | Identical | PASS |
| Route/section source years and references | Non-empty, 2021 | Complete | PASS |
| Route/section evidence status | Non-empty for every row | Complete | PASS |
| HMRL records used as MMTS route data | None | None found in route/section CSVs | PASS |
| 2024 Ghatkesar–Lingampalli route inserted into 2021 sequences | No | No; separately documented | PASS |

## Detailed checks

### 1. Route and mapping integrity

The route IDs are unique and preserve the original Dataset 01 group order:

| Route ID | Dataset 01 station rows | Expected sections | Actual sections | Pair-order check |
|---|---:|---:|---:|---|
| `MMTS-2021-FM-LPI` | 22 | 21 | 21 | PASS |
| `MMTS-2021-LPI-HYB` | 13 | 12 | 12 | PASS |
| `MMTS-2021-HYB-LPI` | 13 | 12 | 12 | PASS |
| `MMTS-2021-LPI-FM` | 22 | 21 | 21 | PASS |
| **Total** | **70** | **66** | **66** | **PASS** |

For each route, `sequence_number` is continuous and each section's `(from_station_id, to_station_id)` equals the pair at positions `n` and `n+1` in the original Dataset 01 mapping after sorting by its existing station sequence. No mapping row was added, removed, or reordered in the source files.

### 2. IDs and references

- Duplicate route IDs: **0**.
- Duplicate section IDs: **0**.
- Duplicate `(route_id, sequence_number)` keys: **0**.
- Missing `from_station_id` references: **0**.
- Missing `to_station_id` references: **0**.
- Route source station and destination IDs match the first and last station IDs in their respective Dataset 01 sequences: **4 of 4**.

All route and section rows have non-empty source references, source year `2021`, and evidence-status values. Route and section IDs are project-assigned; they are not presented as official SCR route or engineering section IDs.

### 3. Distance handling

All **66** `section_distance_km` fields are empty, and all **66** corresponding `distance_status` values are `UNVERIFIED`. No unverified or inferred numeric distance is populated.

The separate 2019 support file retains the source's station-row `KMs` tokens. It labels their semantics `UNRESOLVED_STATION_ROW_VALUE_NOT_CONVERTED_TO_PAIRWISE_DISTANCE`. No source KM value has been transferred into the section register or differenced to create a distance.

### 4. 2019 source-KM support file

- Total records: **26**.
- Source-table occurrences: **2**, with 13 rows each.
- Source station order and printed KM tokens are identical in the two occurrences.
- `source_year=2019`, source URL, page 10, printed direction, source names/codes, and source reference are populated for all records.
- The first station's KM field is blank as printed; this is preserved as an empty CSV field, not converted to zero.
- Numeric KM tokens are preserved as printed text (`3`, `2`, `2`, `5`, `2`, `2`, `3`, `2`, `4`, `4`, `5`, `4`). They remain source row values, not confirmed pairwise distances.

### 5. Provenance and scope

- The four route sequences cite the SCR timetable dated **22-10-2021** and retain the page references from Dataset 01.
- The 2019 timetable is separated into a supporting source file and is not used to alter the 2021 routes.
- The 2024 Ghatkesar–Lingampalli via Moula Ali–Sanathnagar announcement is mentioned separately in `dataset_02_documentation.md`; it is not inserted into the four 2021 sequence records.
- The route/section CSVs contain no HMRL or GTFS-sourced route records. Documentation explicitly excludes HMRL data from MMTS evidence.
- Documentation correctly describes the sequences as historical, not a complete or current MMTS service inventory.

### 6. CSV format checks

- Each CSV parses as UTF-8 without a BOM using Python's CSV reader.
- Each file has one consistent header and every row has the expected field count.
- Files use LF line endings; no CRLF inconsistency was found.
- Integer fields (`station_count`, sequence values, source year, source page and source-table occurrence) parse as integers.
- Empty values are preserved for unverified `section_distance_km`, the first 2019 source-KM entry, and the unresolved HCTY station crosswalk described below. These are not encoded as `0`, `NaN`, or invented values.

## Issues and limitations requiring attention

1. **HCTY/HTCY source crosswalk remains unresolved in the 2019 support file.** The two Hitech City records (one in each source-table occurrence; source code `HCTY`) have blank `dataset01_match_station_id` and `dataset01_match_status=NO_UNIQUE_CODE_MATCH`, because the final Dataset 01 station master uses `HTCY`. Dataset 01 records `HTCY / HCTY` as a historical code variation, and the source station name matches Hitech City. This is an explicit conservative result rather than data loss, but a reviewer should approve a documented alias crosswalk if a normalized station ID is required. No Dataset 01 files or Dataset 02 source data files were changed during this audit.
2. **The source PDF is not present locally.** Task 2C documented that the official SCR URL returned an “Site Under Construction” HTML page in the local environment, so the original PDF bytes and a local SHA-256 are unavailable. The online source URL and extracted values remain recorded. Reacquire the original PDF when SCR serves it, or preserve a user-provided authorized original, before claiming local archive integrity.
3. **Distance values remain unavailable for integration.** The 2019 `KMs` convention is not established. All 66 pairwise distance fields correctly remain blank and unverified.
4. **Current operations are not established.** Dataset 02 represents four 2021 timetable sequences only. It cannot be used as a current complete MMTS route coverage reference without a current SCR timetable/service list and validated section data.

The support KM CSV does not have a separate `evidence_status` column; it carries `source_km_semantics` on every row to explicitly mark the values unresolved and not converted. Route and section registers do have complete `evidence_status` columns. This is a schema distinction, not a missing source value.

## Final completion status

**Structural and sequence integrity: PASS.** All four routes, 70 source mapping rows, and 66 ordered consecutive-stop pairs are represented consistently. IDs and references validate, and no unverified distance is populated.

**Dataset 02 integration readiness: PASS WITH LIMITATIONS — historical sequence-only use.** Dataset 02 is suitable for a RailSync integration that treats it strictly as a historical 2021 timetable stop-sequence reference. It is **not** ready for distance-aware planning, engineering/block-section interpretation, current operational service planning, or a fully normalized 2019 station crosswalk until the issues above are resolved.

## Verification commands and results

- Inline Python CSV validation compared every generated section pair with the original Dataset 01 route-stop sequence and checked row counts, uniqueness, references, empty distances, and repeated KM blocks: **passed**.
- `git diff --check`: **no whitespace errors**. Git emitted pre-existing LF-to-CRLF working-copy notices for unrelated files.
- No application tests were run; this task validates data artifacts only.
