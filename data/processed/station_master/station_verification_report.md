# Hyderabad MMTS station identity and coordinate verification

## Scope

This is a research record for the 26 local station IDs in `mmts_station_master.csv`. The original station master and route mapping were not edited. Each match was checked by railway station code as well as the station label; name-only proximity matching was not used. No HMRL metro station data was used.

## Sources and evidence levels

### Official identity source

- Indian Railways, **Station Name** directory: <https://indianrailways.gov.in/station_name.pdf>. The directory lists the official station name and station code. The listed names/codes were matched to the 26 historical MMTS entries.
- South Central Railway, **Station Index**: <https://scr.indianrailways.gov.in/cris/uploads/files/1372939938373-Station_index.pdf>. This independently supports SCR station-code identities including Hitech City (HTCY), Hafeezpet (HFZ), Huppuguda (HPG), James Street (JET), and other entries.
- South Central Railway, historical **MMTS Train Timings (as on 22-10-2021)**: <https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1634899585234-mmts-2021.pdf>. This is the source behind the local inventory; it is historical and does not establish today's service or identity presentation.

The official directory is authoritative for the name/code identity recorded there, but it does not provide coordinates. It contains some name variants relative to the 2021 timetable.

### Coordinate sources

- 25 code-keyed coordinate values are from the corresponding station pages on IndianRailways.info, for example <https://indianrailways.info/all_trains/HTCY/>. The page heading/details show the station name and code alongside latitude and longitude. This is a **secondary, non-government directory**, not an official Indian Railways geospatial register.
- Hafizpeta coordinates are from the GeoNames railroad-station record <https://www.geonames.org/11860742/hafizpeta.html>; its name is Hafizpeta and its `abbr` is HFZ.

The coordinate CSV records these as `SECONDARY_SOURCE_ONLY`. Coordinates are source-reported station locations, not surveyed rail asset coordinates. They should not be promoted to verified operational GIS values without an official GIS/engineering source or independent geospatial confirmation. Source precision differs; values are preserved at the precision provided by the source.

## Counts

- Station records assessed: **26**.
- Official name/code identity matches: **26** (code match, with some display-name variations recorded below).
- Coordinate values located from code/name-matched secondary records: **26**.
- Coordinates verified by an official railway geospatial source: **0**. No such source was located in this research.
- Flagged identities matched by official code: **5 of 5** (NCHS, FNB, HTCY, HFZ and LPI).
- Unresolved station identity among these 26: **0**. Source spellings remain recorded rather than normalized in the original station master.

## Flagged-entry findings

| Local entry | Official directory identity | Findings | Resolution |
|---|---|---|---|
| NCHS | NATURE CURE HOSPITAL — NCHS | The 2021 timetable uses `N.C. Hospital`, `N. C. Hospital`, and `Nature Cure Hospital`. The official directory uses the expanded name and the same code. | Identity matched by code; preserve all historical variants in provenance. |
| FNB | FATEHNAGAR BRIDGE — FNB | The timetable uses `Fatehnagar` / `FATEH NAGAR`; the official directory includes `Bridge`. Secondary station page is `Fatehnagar (FNB)`. | Code identifies the same railway station; keep the source wording and official directory wording as separate values. |
| HTCY / HCTY | HITECH CITY — HTCY | The 2021 PDF has `HTCY` on the outbound and other return entries, but prints `HCTY` once for HITECH CITY in the return table. The official directory and SCR station index list `HTCY`. | The identity is resolved as HITECH CITY / HTCY by name, route position, repeated code and official directories. Preserve the one literal `HCTY` printing as a source typo/variant; do not rewrite the historical source. |
| HFZ | HAFIZPETA — HFZ | The timetable has `Hafizpeta` and `HAFEEZPET`; code remains `HFZ`. GeoNames' station record has name Hafizpeta and abbreviation HFZ. | Identity matched by code; historical name spelling variation retained. |
| LPI | LINGAMPALLI — LPI | The timetable has `Lingampalli`, `LINGAMPALLI`, and `LINGAM PALLI`; code remains `LPI`. | Identity matched by code; spacing/case variants retained. |

Other official display-name differences are recorded row by row in `station_identity_verification.csv`, including Vidya Nagar/VAR, Sitaphalmandi/STPD, Sanjivaih Park/SJVP, Begampet/BMT, and Hyderabad Deccan/HYB.

## Unresolved and cautions

1. **Coordinates are not officially verified.** All 26 values are secondary-source candidates. No source located provides an official South Central Railway coordinate register for these 26 station assets.
2. **HCTY occurrence:** the official PDF text confirms one HCTY printing for HITECH CITY, while all other matching entries and the official directory/index use HTCY. This is resolved as a source-level code variant for identity matching; retain the original occurrence as evidence.
3. **Station name variants:** official display labels may differ from the historical 2021 labels. The CSVs preserve both instead of changing the original station master.
4. **Historical scope:** identity matching does not establish that the 2021 timetable is current, nor does a coordinate record establish current service, operating status, platform, route assignment, or operational availability.
5. **Reuse:** the secondary coordinate pages' reuse terms were not established here. Attribution is included in the CSV source URLs; obtain permission or use a source with explicit reuse terms before redistribution where required.

## Files created

- `station_identity_verification.csv`
- `station_coordinate_research.csv`
- `station_verification_report.md`

No application code, original station master, or route-mapping file was changed.
