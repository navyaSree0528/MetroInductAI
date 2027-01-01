# MMTS 2019 Timetable Kilometer Verification

**Verification date:** 2026-11-28  
**Scope:** Verify the Hyderabad–Lingampalli `KMs` column against the official SCR 2019 timetable and Dataset 01. Dataset 01 and application code were not modified. No Dataset 02 CSV was created.

## 1. Original source and local preservation status

- **Publisher:** South Central Railway (SCR), Indian Railways.
- **Document title:** *MMTS TRAIN TIMINGS*, marked **UPDATED AS ON 01.07.2019**.
- **Official source URL:** [SCR 2019 MMTS timetable PDF](https://scr.indianrailways.gov.in/uploads/files/1562405018637-MMTS.TT-2019.pdf).
- **Relevant source location:** PDF page 10, two Hyderabad-to-Lingampalli timetable blocks. Both blocks have a `STATIONS | KMs | ... | Stn. Code` header and print the same station-associated KM values.
- **Requested local destination:** `data/raw/route_sections/1562405018637-MMTS.TT-2019.pdf`.
- **Local status:** The file was **not downloaded**. A direct download attempt from the official URL in the local PowerShell environment returned SCR's “Site Under Construction” HTML page rather than a PDF; an alternate SCR 2019 PDF URL returned the same page. No HTML response was saved or renamed as a PDF, and no local PDF hash is available. The official source remains accessible to the web research tool as extracted document text, but that does not preserve the original PDF bytes locally. Re-run the download when SCR serves the PDF or provide an authorized copy to complete local preservation and byte-level verification.

## 2. Complete extracted station-wise `KMs` rows

The table below transcribes all 13 station rows shown in each of the two Hyderabad-to-Lingampalli timetable blocks on PDF page 10. Both blocks print the same station list, codes and `KMs` values; one is not the reverse-direction table. The separately headed Lingampalli-to-Hyderabad blocks do not show a `KMs` column in the searchable source text. Blank is preserved as printed.

| Sequence | Station name as printed | Station code as printed | `KMs` value as printed | Dataset 01 standardized station | Dataset 01 code | Identity comparison |
|---:|---|---|---:|---|---|---|
| 1 | HYDERABAD | HYB | — | HYDERABAD DECCAN | HYB | Code matches; terminal-name variant is recorded in Dataset 01. |
| 2 | LAKDI KA PUL | LKPL | 3 | LAKDI KA PUL | LKPL | Name and code match (case/format normalized). |
| 3 | KHAIRATABAD | KQD | 2 | KHAIRATABAD | KQD | Name and code match (case normalized). |
| 4 | NECKLACE ROAD | NLRD | 2 | NECKLACE ROAD | NLRD | Name and code match (case normalized). |
| 5 | BEGUMPET | BMT | 5 | BEGAMPET | BMT | Code matches; spelling variant is retained in Dataset 01's identity history. |
| 6 | N. C. HOSPITAL | NCHS | 2 | NATURE CURE HOSPITAL | NCHS | Code matches; name is abbreviated in the timetable. |
| 7 | FATEH NAGAR | FNB | 2 | FATEHNAGAR BRIDGE | FNB | Code matches; name variant is retained in Dataset 01. |
| 8 | BHARATNAGAR | BTNR | 3 | BHARATNAGAR | BTNR | Code matches; spacing/case variation only. |
| 9 | BORABANDA | BRBD | 2 | BORABANDA | BRBD | Name and code match (case normalized). |
| 10 | HITECH CITY | HCTY | 4 | HITECH CITY | HTCY | **Name matches; code conflicts.** Dataset 01 records HTCY as standardized and HCTY as a historical printed variant. Do not silently rewrite either source. |
| 11 | HAFEEZPET | HFZ | 4 | HAFIZPETA | HFZ | Code matches; name spelling variant is recorded in Dataset 01. |
| 12 | CHANDANAGAR | CDNR | 5 | CHANDANAGAR | CDNR | Name and code match (case normalized). |
| 13 | LINGAM PALLI | LPI | 4 | LINGAMPALLI | LPI | Code matches; spacing variant only. |

**Match summary:** The 13 source station codes all match a Dataset 01 station identity, with one code conflict at Hitech City: the 2019 timetable prints **HCTY**, while Dataset 01 uses **HTCY** and retains HCTY as a historical variant. The terminal HYB code is an identity match despite the standardized name `HYDERABAD DECCAN`. Other name differences are spelling, spacing, or abbreviation variants already represented in the Dataset 01 identity history. No source identity was changed in this task.

## 3. What the `KMs` column establishes

The official PDF establishes that SCR printed a column headed `KMs` in the Hyderabad–Lingampalli timetable and associated the values above with the listed station rows. It establishes the exact printed figures for this **2019 timetable snapshot**. It does not establish current operating service.

The PDF's searchable text extracted through the official source contains no definition or legend stating whether the row value is:

- the distance from the immediately preceding listed station;
- cumulative distance from Hyderabad or another origin;
- distance from a different railway reference point; or
- a timetable-specific rounded value with some other convention.

The printed sequence after Hyderabad is **3, 2, 2, 5, 2, 2, 3, 2, 4, 4, 5, 4**. These values are non-monotonic, so they do **not** behave like cumulative distances increasing from Hyderabad in the listed order. That observation does not prove the values are pairwise distances; it only rules out a straightforward increasing cumulative-distance interpretation for this displayed sequence. A different reference, nonstandard convention, or transcription/layout issue is not resolved by the document.

The same values appear in both Hyderabad-to-Lingampalli timetable blocks. That is consistent with a station/segment distance column, but consistency alone does not define whether each value belongs to the segment arriving at or departing from that station. The report therefore preserves the source values as **station-row KM values, meaning unresolved**. It does not convert them into `from_station`/`to_station` section distances or sum them into a route length.

## 4. Can pairwise section distances be safely calculated?

**No—not from this timetable alone.** The values are relevant official evidence and may prove useful after the convention is confirmed, but it is not safe to assign them to specific consecutive station pairs yet. The document does not explicitly state that a row's value measures the interval from the previous stop. It also does not identify engineering block sections, track/alignment, chainage origin, measurement precision, or how to treat intermediate non-stopping stations.

Do not interpret `KMs` as cumulative values and difference them. The sequence is not cumulative as printed. Do not use the coordinate fields in Dataset 01 to infer distance. Do not treat the values as exact section lengths solely because they sit beside station rows.

## 5. Evidence needed to resolve the convention

Obtain one of the following from SCR / Hyderabad Division:

1. The original source PDF in a readable/downloadable form with an explanatory legend or associated instructions defining the `KMs` column and its reference station; or
2. Written confirmation from the responsible railway timetable/engineering office that the 2019 row values are inter-station distances and whether each belongs to the incoming or outgoing interval; and
3. An engineering chainage/section record confirming the applicable track, section endpoints, common chainage origin, units and effective date. This is necessary if Dataset 02 requires engineering section lengths rather than timetable-row distances.

The 2022 Hyderabad Division map's chainage annotations may serve as a cross-check on a different, partly overlapping route segment only after alignment, unit and origin are confirmed. It cannot by itself define this timetable's `KMs` convention or supply all Hyderabad–Lingampalli pairwise section records.

## 6. Audit conclusion

The 2019 timetable provides **official, exact, source-reported station-row kilometer values** for the Hyderabad–Lingampalli tables, but it does **not provide verified section-distance semantics**. The values are not established as cumulative, pairwise, or measured from another reference. Therefore, they are **not yet usable as verified `distance_km` values for Dataset 02**.

The table is complete as a transcription of the PDF's 13 station rows from the Hyderabad-to-Lingampalli timetable blocks. The source PDF could not be preserved at the requested local path during this task because SCR returned a maintenance page. Dataset 01 remains unchanged. The HCTY/HTCY discrepancy is documented, not resolved here. No current-service or HMRL-derived claims are made.
