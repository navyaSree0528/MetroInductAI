# Dataset 02 — Official Hyderabad MMTS route and section research

**Research date:** 2026-11-28  
**Scope:** Official-source research for Dataset 02. Dataset 01 and application code were not changed; no Dataset 02 CSV was created.

## 1. Dataset 01 baseline reviewed

Reviewed:

- `data/processed/route_sections/route_section_source_audit.md`
- `data/processed/station_master/mmts_station_master_final.csv`
- `data/processed/station_master/mmts_station_route_mapping_final.csv`

Dataset 01 has 26 station records and 70 mapping rows in four project-keyed, direction-labelled sequences transcribed from SCR's 22 October 2021 timetable. The `MMTS-2021-...` keys are project identifiers. They are not evidenced as official route IDs. The 2021 PDF has station codes, stop order, train numbers and timings, but no KM column or engineering section register.

The 2019 and 2024 official publications reviewed below show that service patterns and geographic coverage have changed beyond what is represented in the 26-station mapping. The existing 2021 mapping must therefore remain a dated snapshot, not a complete current-network inventory.

## 2. Source-by-source research

| Official source | Title and date | Exact route / section information supported | Limits and classification |
|---|---|---|---|
| [SCR MMTS Train Timings PDF](https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1634899585234-mmts-2021.pdf) | “MMTS TRAIN TIMINGS as on 22.10.2021”; official SCR PDF, 4 pages. SCR's [MMTS Train Timings page](https://scr.indianrailways.gov.in/offerings/schemes-and-services/preview/1114) was marked last reviewed 29-05-2026 and still linked this 2021 PDF when checked. | Historical timetable headings include Falaknuma–Secunderabad–Lingampalli, Lingampalli–Hyderabad and Hyderabad–Lingampalli. Tables show train numbers, station codes, station order and scheduled times. The notice says 56 services had been restored at that point and remaining services would be notified later. | Official, MMTS-specific, but dated and explicitly a partial restoration snapshot. The page's review date does not update the PDF's effective date. No official route-ID field, KM column, section IDs, or current complete service coverage established. |
| [SCR MMTS Train Timings, updated 01-07-2019](https://scr.indianrailways.gov.in/uploads/files/1562405018637-MMTS.TT-2019.pdf) | “UPDATED AS ON 01.07.2019 — MMTS TRAIN TIMINGS”; official SCR PDF. | Historical route headings include Umdanagar–Falaknuma–Lingampalli, Falaknuma–Secunderabad–Hyderabad, Hyderabad–Lingampalli and reverse direction headings. It lists train numbers and ordered station rows. On the Hyderabad–Lingampalli tables, a `KMs` column is printed alongside the station rows; the source extraction presents values for Lakdi Ka Pul through Lingampalli (for example, 3, 2, 2, 5, 2, 2, 3, 2, 4, 4, 5, 4) with Hyderabad blank. | Official MMTS-specific historical timetable and the strongest source found for candidate station-distance values. The table does not, in its text, define whether each row's `KMs` is distance from the immediately preceding stop, another reference, or a timetable-specific convention. Preserve the values as source-reported until the original page layout/legend or SCR confirms semantics. It does not provide the same KM column for every Dataset 01 sequence, nor current coverage. |
| [SCR Hyderabad Division Map, as on 31-03-2022](https://rb.indianrailways.gov.in/uploads/directorate/civil_engg/pdf/2022/SCR%20HYB%20Division%20Map%202022.pdf) | “SOUTH CENTRAL RAILWAY — HYDERABAD DIVISION — AS ON 31-03-2022”; official railway network diagram. | General Hyderabad Division rail lines, junctions, station labels/codes and chainage-like kilometre annotations. The southern inset lists Secunderabad-side stations through Kacheguda and Falaknuma, including annotated values for Secunderabad (0.00 for GTL), Sitafalmandi 2.37, Arts College 3.36, Jamai Osmania 4.12, Vidyanagar 5.48, Kacheguda 7.36, Malakpet 8.87, Dabirpura 10.04, Yakutpura 10.93, Huppuguda 13.28 and Falaknuma 14.54. | Official general network evidence, not an MMTS route map. The listed chainages can be investigated for differences only after confirming units, common origin, exact track/alignment and station correspondence. A map's nearby line/station does not prove an MMTS service uses it. Does not cover all Dataset 01 route pairs with a verified MMTS-specific section register. |
| [SCR System Map 2026 page](https://scr.indianrailways.gov.in/connect/custom/%20System%20Map%202026/preview/1133), linked [SCR system map marked as on 01-06-2026](https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1783077913380-SCR%20SYSTEM%20MAP%201-6-2026%20FINAL%20-%20V2.pdf) | SCR-wide system map, marked 01-06-2026. | Official broad SCR network context; the map includes a Hyderabad/Secunderabad inset and route-kilometre references. | Zone-wide infrastructure map, not an MMTS service catalogue. Aggregate route/running-track kilometres by division cannot be attributed to MMTS or to a station pair. No MMTS service list or complete adjacent-station distance schedule was verified here. |
| [PIB / Government of India press release, 05-03-2024](https://www.pib.gov.in/PressReleseDetailm.aspx?PRID=2011518&lang=2&reg=48), “PM lays foundation stone and dedicates to nation multiple development projects…” | Posted 5 March 2024 by PIB; describes an inauguration and flag-off. | Explicitly identifies the inaugural MMTS service as **Ghatkesar–Lingampalli via Moula Ali–Sanathnagar**. It reports 22 route-km of Sanathnagar–Moula Ali doubling/electrification commissioned as part of MMTS Phase II, and names six new station buildings: Ferozguda, Suchitra Centre, Bhudevi Nagar, Ammuguda, Neredmet and Moula Ali Housing Board. | Official evidence that this service was inaugurated and that the stated infrastructure project was commissioned in 2024. The 22 route-km figure is a project-corridor length, not a set of per-adjacent-station distances. The release does not provide a full stop sequence, service timetable, stable route ID, or proof that the same service remains current in 2026. |
| [PIB / Government of India press release, 08-04-2023](https://www.pib.gov.in/PressReleseDetailm.aspx?PRID=1914846&lang=2&reg=48) | Posted 8 April 2023; PM programme in Hyderabad. | States that 13 new MMTS services were flagged off in the Hyderabad–Secunderabad suburban region. | Establishes a service addition at that date, but the release text inspected does not identify all route/station sequences. Not sufficient to build section records. |
| [SCR Invitation for Qualification PDF](https://scr.indianrailways.gov.in/scr/stn_redevelop_file/1486534302266_SC%20Invitation%20Document.pdf) | SCR project document; the relevant passage describes MMTS Phase II plans and proposal-era corridor lengths (document passage accessed at PDF page 147). | Gives historical project context: Phase I described as 43 km/27 stations and Phase II as a proposed 107 km across six segments, including Secunderabad–Bollarum–Medchal, Falaknuma–Umdanagar–Shamshabad Airport, Secunderabad–Moulali–Ghatkesar, Moulali–Sanathnagar chord, Kacheguda–Sitaphalmandi–Malkajgiri–Moulali chord, and Patancheru–Telapur–Lingampally. | Proposal/planning text, not evidence that every proposed segment was built or has MMTS service. Do not import proposal lengths as current route or section distances. |

### Documents not found or not verified

- No current (2026) MMTS timetable with full station sequences was found in the repository. The SCR MMTS page reviewed in this research still linked the 2021 timetable. The 2024 government release proves a service inauguration in 2024, but not today's full service list.
- No Hyderabad Division working timetable, sectional appendix, engineering section register, official pairwise distance sheet, or block-section list was located in the repository or verified online during this research.
- No publication establishing a stable official MMTS corridor/route ID namespace was found. Published timetable train numbers identify individual services; table/page annotations such as `A 16 (HYB)` are timetable references, not demonstrated route IDs.

## 3. Findings

### Official route identifiers

The sources inspected provide descriptive corridor headings and individual train numbers. They do not expose a distinct, stable route-ID field or explain a route-ID namespace. Dataset 01's generated `MMTS-2021-FM-LPI`, `MMTS-2021-LPI-HYB` and related values should remain explicitly identified as project keys. Do not relabel train numbers or timetable table references as route IDs.

### Which stations/sections have MMTS evidence

- The 2019 and 2021 SCR timetable tables establish dated MMTS service itineraries for the stations appearing in each table. The 2019 timetable includes additional stations and patterns beyond Dataset 01, including Umdanagar, Budvel, NPA Shivrampalli, Ramchandrapuram, BHEL and Telapur in selected services. These are not all included in the 26-station final master.
- The 5 March 2024 PIB release establishes an inaugurated MMTS service from Ghatkesar to Lingampalli via Moula Ali and Sanathnagar. It also associates six named new station buildings with the 22 route-km Sanathnagar–Moula Ali infrastructure work. It does not furnish a stop-by-stop route sequence. These stations/route details need a source-backed extension to Dataset 01 before they can be represented.
- The Hyderabad Division map establishes general railway infrastructure and station chainages but does not identify all lines as MMTS-served. HMRL GTFS remains a separate metro system and is not evidence for any MMTS route.

### Distances and chainages

The 2019 SCR timetable is a significant discovery: the Hyderabad–Lingampalli timetable has an explicit `KMs` column with per-row values associated with station rows. This is stronger than the 2021 timetable and offers a potential source for a historical distance field. However, the text extraction does not state the column's reference convention. The values are not cumulative, so they must not be treated as cumulative chainages. Before mapping a value to a `from_station`/`to_station` pair, confirm from the original PDF layout or SCR that the number is the distance from the preceding listed station (and confirm any skipped/non-stopping stations and rounding convention).

The 2022 map provides chainage-like labels along part of the Secunderabad–Falaknuma-side route. Differences can be mathematically computed only for locations confirmed to share the same chainage origin and continuous alignment. Such derived values would be **chainage-difference estimates**, not official printed pairwise section distances, unless SCR confirms the interpretation. The map does not close the distance gap for the Hyderabad–Lingampalli corridor and all route pairs. No figures were computed or inserted in this task.

### Current route coverage

Official evidence shows that MMTS coverage had expanded by the 2024 Ghatkesar–Lingampalli inauguration, while the SCR page checked in 2026 points to a 2021 timetable. The evidence does **not** provide a complete current route coverage snapshot as of this research date. Current operation of each 2019/2021/2024 itinerary and the full set of active stops remain unverified.

## 4. Recommended next steps

1. Ask SCR/Hyderabad Division for the latest effective MMTS timetable or a current service list, including train number, origin, destination, all stops, direction, service days, and effective date. Treat this as the authority for current service coverage.
2. Request the original 2019 timetable source layout or written confirmation of the `KMs` column's meaning and units. If confirmed as inter-station distance, preserve the source's exact row values and source page; do not silently harmonize spelling/codes or round beyond the publication.
3. Request an official current route/section or sectional-appendix extract showing section IDs, station endpoints, shared-track/junction membership, chainage origin, units, and effective dates. Reconcile any route-map chainage with the engineering record.
4. Keep historic (2019, 2021), commissioned/project evidence (2024) and current operational timetable evidence in separate dated source snapshots. Add route/service/station rows only when source scope and identities are explicit.
5. Do not treat 22 route km for the 2024 Sanathnagar–Moula Ali infrastructure project, division-wide track kilometres, or distances inferred from coordinates as per-stop MMTS section distances.

## 5. Research conclusion

There **are official MMTS timetable sources with route headings and station sequences**, including a 2019 timetable that prints a `KMs` column for the Hyderabad–Lingampalli route. There is also official 2024 evidence of the Ghatkesar–Lingampalli service via Moula Ali–Sanathnagar and the commissioned Phase II rail project. Therefore, the prior audit's broad statement that no official MMTS-specific source has station distance values should be narrowed: **2019 source-reported KM values exist**, but their exact semantics and completeness need confirmation before they are treated as validated section distances.

No verified official stable route-ID namespace, complete station-pair engineering section register, or complete current (2026) MMTS route coverage was found. A defensible Dataset 02 can use source-attributed historical route sequences now, but should leave official route IDs, unconfirmed section identities, ambiguous distances and current validity unresolved until SCR provides the missing evidence. No final Dataset 02 CSV was created.

## Source and scope cautions

- SCR timetable sources above are official publisher documents, but no reuse licence was verified in this research. Preserve attribution and check terms before redistribution.
- PIB releases are official government announcements and support only the statements and date they report; a launch announcement does not establish ongoing current operation.
- SCR division/system maps are railway-network sources, not MMTS route maps.
- HMRL Hyderabad Metro materials are excluded entirely from MMTS evidence.
