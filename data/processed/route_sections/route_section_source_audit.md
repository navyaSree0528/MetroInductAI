# Dataset 02 — MMTS route and section source audit

**Audit date:** 2026-11-28  
**Scope:** Source inspection only. No Dataset 01 file, application code, or Dataset 02 CSV was modified or created.

## 1. Files inspected

### Dataset 01 outputs

- `data/processed/station_master/mmts_station_master_final.csv`
- `data/processed/station_master/mmts_station_route_mapping_final.csv`
- `data/processed/station_master/final_station_master_validation_report.md`

### Relevant repository materials

- `data/raw/station_master/mmts_timetable_2021.pdf` — the only MMTS-specific raw document found.
- `data/templates/mmts/routes_sections.csv` — header-only template, not a source dataset.
- `data/templates/mmts/SOURCE_INVENTORY.md` and `data/templates/mmts/README.md` — source inventory and data-handling notes.
- `data/raw/hmrl_gtfs/2026-12-01/` — HMRL GTFS files. These describe Hyderabad Metro Rail, not MMTS, and were excluded from MMTS route evidence.

No South Central Railway network map, MMTS route map, current MMTS timetable, sectional appendix, working timetable, or route-distance document is stored under `data/raw` in this repository. The official maps described below were located online, not in the local project files.

The existing `SOURCE_INVENTORY.md` says its references were checked on **2026-12-30**, which is later than this audit date. That pre-existing inventory date was not treated as evidence of a check performed for this report; the source statements above are limited to files and links inspected here.

## 2. Route information already represented in Dataset 01

The final mapping contains **70 route-stop rows** across four direction-labelled sequences. The station master contains **26 unique station records**. These counts and route labels describe the project's transcription of the dated timetable; they do not establish current MMTS service.

| Project route key | Timetable route label | Ordered rows | First → last station code | Evidence class |
|---|---|---:|---|---|
| `MMTS-2021-FM-LPI` | FALAKNUMA - SECUNDERABAD - LINGAMPALLI | 22 | FM → LPI | Historical MMTS timetable |
| `MMTS-2021-LPI-FM` | LINGAMPALLI- FALAKNUMA | 22 | LPI → FM | Historical MMTS timetable |
| `MMTS-2021-LPI-HYB` | LINGAMPALLI - HYDERABAD | 13 | LPI → HYB | Historical MMTS timetable |
| `MMTS-2021-HYB-LPI` | HYDERABAD - LINGAMPALLI | 13 | HYB → LPI | Historical MMTS timetable |

The route keys are project-assigned identifiers (`MMTS-2021-...`), not official Railway route IDs. Sequence numbers preserve the ordering transcribed from the corresponding timetable pages. The timetable's station order and start/end labels support historical itinerary endpoints and direction of those listed services. They do not define a permanent route catalogue, track topology, or present-day operating pattern. The sequence can contain intermediate stops, but a timetable stop sequence is not by itself an authoritative engineering section register.

The source PDF is titled **“MMTS TRAIN TIMINGS as on 22.10.2021”** and its notice states that 56 MMTS services had been restored at that time, with remaining services to be notified later. Therefore it is a dated, incomplete historical service snapshot, not evidence of today's complete timetable. It shows station codes and scheduled times but no consecutive-station section IDs or section distances. The code discrepancy HTCY/HCTY is retained in Dataset 01's audit trail; the timetable itself contains repeated HTCY and one HCTY variant. No new code resolution is made here.

Source: [South Central Railway, MMTS Train Timings, 22 October 2021 (PDF)](https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1634899585234-mmts-2021.pdf).

## 3. Railway network map and other source evidence

| Source | Date / scope | What it can establish | What it cannot establish for Dataset 02 | Classification |
|---|---|---|---|---|
| [SCR Hyderabad Division Map](https://rb.indianrailways.gov.in/uploads/directorate/civil_engg/pdf/2022/SCR%20HYB%20Division%20Map%202022.pdf) | Map is marked “as on 31-03-2022”; Hyderabad Division general railway network | Official division-level station/network context, junctions, line depiction, some station codes and chainage annotations. Its inset explicitly labels a Medchal–Secunderabad–Umdanagar network and includes several stations also seen in the 2021 MMTS timetable. | It is a general division network map, not an MMTS service map. A railway line or station on it does not prove that an MMTS service uses it. It does not supply an MMTS-specific route ID or complete MMTS section register. The presence of chainages does not authorize deriving a distance unless the chainage reference and consecutive points are confirmed on the same applicable line. | Officially documented for Hyderabad Division network context; MMTS membership requires separate confirmation. |
| [SCR System Map 2026 page](https://scr.indianrailways.gov.in/connect/custom/%20System%20Map%202026/preview/1133) and its linked [map marked as on 01-06-2026](https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1783077913380-SCR%20SYSTEM%20MAP%201-6-2026%20FINAL%20-%20V2.pdf) | SCR-wide system map, marked 1 June 2026 | Current-era broad SCR network context and an official source to inspect for railway geography. | SCR-wide coverage is not an MMTS route/service definition. No MMTS-specific section-distance extract was identified from the repository, and the linked map is not stored locally. | Officially published map; MMTS-specific details not established by this audit. |
| `data/raw/station_master/mmts_timetable_2021.pdf` | MMTS timetable snapshot dated 22-10-2021 | Four listed historical itinerary directions, their timetable station ordering, station codes as printed, and scheduled times. | No section identifiers, chainage, or distance between consecutive stops; no claim of current completeness. | Supported by historical MMTS timetable. |
| `data/templates/mmts/routes_sections.csv` | Project template | Defines intended columns such as `route_id`, `section_id`, endpoints, sequence, direction and `distance_km`. | Header only; contains no route or section records and no supporting evidence. | Not a source; data not available. |
| HMRL GTFS snapshot under `data/raw/hmrl_gtfs/2026-12-01/` | Hyderabad Metro Rail feed | HMRL route/stop/schedule structure for the separate metro system, per local source inventory. | Cannot establish MMTS routes, station sequences, railway sections, or distances. | Excluded as a different system. |

The SCR 2022 division map does include chainage labels on portions of the network, including the Secunderabad–Falaknuma-side inset. Those are general railway-map references, not already validated Dataset 02 section distances. Converting chainage differences to `distance_km` requires confirming that the two station marks use the same chainage origin and continuous route, and that the intended section corresponds to an MMTS-used track. This report does not calculate or enter such distances.

The project source inventory also lists an SCR 2019 MMTS timetable URL, but that PDF is not present in the repository and was not used to amend Dataset 01. It is an additional historical timetable reference only: [SCR MMTS timetable PDF, 2019](https://scr.indianrailways.gov.in/uploads/files/1562224521300-MMTS-TT.2019.pdf).

## 4. Findings by requested field

| Dataset 02 information | Finding | Evidence class / limitation |
|---|---|---|
| Route names | Four route labels are present in the 2021 timetable-derived mapping. | Historical timetable-supported; do not treat labels as stable official route names. |
| Route IDs | No Railway-issued IDs found. Existing IDs are project-created historical keys. | Not available / requires verification from SCR if official route identifiers are needed. |
| Start and destination | First and last stations can be read for the four dated timetable sequences shown above. | Historical timetable-supported only; no current service assertion. |
| Intermediate stations and sequence | Ordered station records are present: 22, 22, 13 and 13 rows respectively (70 total). | Historical timetable-supported; mapping is a transcription, not independent infrastructure verification. |
| Consecutive-station railway sections | The historical sequences identify consecutive *timetable stops*. A separate official section/block-section identity for each pair is not present. | Not available as a section register. Do not assume each adjacent stop pair is a distinct block section or single track segment. |
| Section distances | No distance between consecutive stations is included in Dataset 01 or the local timetable PDF. The official division map has some chainage annotations, but they are not a complete, MMTS-labelled pairwise distance table. | Not available for a complete Dataset 02; requires authoritative route/engineering chainage evidence and validated mapping. |
| Direction | Opposite ordered station sequences and timetable headings support the direction of the listed 2021 services. | Historical timetable-supported; does not define track direction, signalling direction, or current operating rules. |
| Service calendar / operating pattern | Timetable notes include service-specific Sunday markers; not all services are identical. | Historical timetable only; not a current calendar. |

## 5. Recommended sources for missing information

Request or locate the following from South Central Railway / Hyderabad Division, with effective date and document provenance retained:

1. A current MMTS route/service catalogue or approved timetable that assigns stable route/service identifiers and confirms current origins, destinations, stops, direction, service days and effective dates.
2. An official Hyderabad Division sectional appendix, working timetable, station-to-station chainage schedule, or engineering route/section register covering the exact MMTS-used tracks. It should identify the section/track endpoints, route/line identity, chainage reference/origin and distance units.
3. Confirmation of shared-track and junction routing where timetable paths traverse common infrastructure, so duplicate route sections and route-specific section membership are represented correctly.
4. If operational direction is required, an authoritative definition of direction per line/section rather than inferring it solely from the timetable's station order.

The official division/system maps are useful for network context and cross-checking, but they must be paired with MMTS-specific service evidence. Secondary route websites or coordinate-derived distances should not substitute for railway section documentation.

## 6. Conclusion

**Dataset 02 can be prepared only in a constrained historical form from current repository evidence.** The existing records support four 2021 timetable-labelled, directed stop sequences with 70 station-route rows. They do not support a complete authoritative Dataset 02 containing official route IDs, engineering section IDs, or verified distance for every consecutive station pair.

Before producing a complete route-and-section dataset, obtain current MMTS timetable/service evidence and an authoritative section/chainage source. Until then, any section-distance or official route-ID fields should remain unavailable, not inferred. Keep the Hyderabad Division maps as general network context and keep HMRL GTFS excluded from MMTS records.

### Exact information still required

- Official/stable MMTS route identifiers and their effective dates.
- Confirmation that each of the four 2021 itinerary labels and sequences remains valid or a newer approved sequence.
- Authoritative railway section/track identifier for each relevant consecutive station pair, including treatment of shared track, junctions and branches.
- Chainage origin/reference and documented distance for each section (or a source that supports unambiguous calculation), with units and effective date.
- Operational direction definitions where they differ from simple origin-to-destination timetable order.
- Current service calendar/effective period if Dataset 02 is intended to represent present operations.

## Reproducibility notes

The repository inventory reported that the SCR 2021 PDF is an official publisher document and that no explicit reuse licence was found in the checked page/PDF metadata. Preserve the source URL and historical date; check applicable terms before redistributing source content. This audit did not download or modify external documents, calculate distances, or change any existing station master or mapping record.
