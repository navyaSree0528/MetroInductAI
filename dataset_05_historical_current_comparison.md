# Dataset 05 — Historical 2021 versus newer MMTS evidence

**Research date:** 2026-12-31 UTC
**Comparison baseline:** SCR *MMTS TRAIN TIMINGS as on 22.10.2021*, independently checked against the local PDF.
**Purpose:** record only comparisons supported by accessible, appropriately usable evidence. No historical CSV was changed and no current timetable rows were generated.

## Evidence boundary

The 2021 Dataset 05 extraction contains 56 historical service columns and 1,014 stop-time records. Independent source review verified 45 service records / 1,003 stop rows; 11 services and their Hitech City stop rows remain unresolved because the PDF prints `HCTY` where Dataset 01 standardizes `HTCY`. The 2021 source itself states that the service snapshot is historical; current validity is `CURRENT_STATUS_UNVERIFIED`.

Newer sources reviewed do not supply a public full train-by-train list with station calls and times:

- A PIB release dated 05-03-2024 confirms an inaugural Ghatkesar–Lingampalli MMTS service via Moula Ali–Sanathnagar.
- A secondary report dated 01-01-2025 says a revised timetable came into effect, reports 88 operational services, references extended suburban sections, and points users to NTES/station enquiry for train details.
- The 2026 general timetable press-release copy says no suburban services were newly introduced in the relevant section, but it does not enumerate existing MMTS trains or timings.
- A 2026 division working timetable seen on a third-party upload is expressly marked for railway officials only and not to be shown to the public. Its train tables are not used here.

## Comparison results

| Question | Evidence-based result | What cannot be concluded |
|---|---|---|
| Do any of the 56 2021 train numbers continue currently? | Not determinable from the public sources reviewed. | No specific 2021 train number can be labeled continuing. |
| Did a particular 2021 service’s timings change? | No service-by-service current station-time table was obtained. | No individual timing change can be stated or quantified. |
| Were new services added after 2021? | At a high level, PIB records an inaugural Ghatkesar–Lingampalli MMTS service on 05-03-2024. The 2025 secondary report describes 88 services and extended sections. | These facts do not identify all new train numbers or establish current operation for every train. Do not compare the reported 88 count directly with the 56 columns: the sources may differ in date, scope and definition. |
| Were services discontinued or suspended? | No reliable current cancellation/discontinuation list was obtained. | No specific 2021 train can be called discontinued based on absence from these sources. |
| Were routes extended or stations added? | The 2024 public release supports the Ghatkesar–Lingampalli service via Moula Ali–Sanathnagar at inauguration. The 2025 secondary report references Secunderabad–Medchal and Falaknuma–Umdanagar as extended sections. | The sources do not provide current verified stop sequences or effective service-level details sufficient to update Dataset 02 or Dataset 05. |
| Did operating days change? | No complete newer operating-days matrix was obtained. | No specific weekly-calendar change can be established. |
| Does the 2026 general timetable mean MMTS stopped? | No. The “Sub-urban service: Nil” entry is under newly introduced services, not an assertion that no suburban service operates. | It cannot establish either continuation or cessation of existing MMTS services. |
| Are all 2021 stations still used in current MMTS service? | Not determinable from the reviewed public complete sources. | No station addition/removal list was found. |
| Is `HCTY` officially an alias for `HTCY`? | Unresolved. Dataset 01 and the 2021 source preserve the discrepancy; this research did not find an authoritative public crosswalk. | Do not auto-map, rewrite source values, or assign the 11 blank station IDs. |

## Comparison conclusion

**Only broad, dated network-level evidence can be compared.** The 2024 Ghatkesar–Lingampalli inauguration and the 2025 secondary report of a revised 88-service timetable indicate that post-2021 MMTS information exists and that the system’s coverage/timetable context changed. They do not support a reconciliation of the 56 2021 service identities to a current timetable.

Accordingly:

- Do not label any 2021 service as continued, retimed, added, cancelled, suspended, or current based on this audit.
- Do not replace or extend historical station sequences with the 2024 route description alone.
- Do not use the 2026 officials-only Working Time Table copy as a public source or reproduce its contents.
- Keep all 2021 records historical and retain `CURRENT_STATUS_UNVERIFIED`.
- Resolve HCTY/HTCY only through an authorized official station-code mapping or written SCR confirmation with effective date and source reference.

## Evidence references

- [SCR MMTS page](https://scr.indianrailways.gov.in/offerings/schemes-and-services/preview/1114) (indexed listing links to the 2021 timetable; direct retrieval unavailable in this audit).
- [SCR 2021 MMTS timetable](https://scr.indianrailways.gov.in/scr-view/HQ/Head%20Quarter/1634899585234-mmts-2021.pdf); local verification artifacts: `data/processed/timetable/dataset_05_independent_verification_report.md` and `dataset_05_manual_review_manifest.csv`.
- [PIB, Ghatkesar–Lingampalli MMTS inauguration, 05-03-2024](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2011518&lang=2&reg=48).
- [Telangana Today, revised MMTS timetable report, 01-01-2025](https://telanganatoday.com/new-mmts-time-table-comes-into-effect-from-january-1-in-hyderabad) (secondary source).
- [SCR PR No. 767 2026 timetable copy hosted by Deccan Chronicle](https://www.deccanchronicle.com/pdf_upload/1993959-scrprno.767-newtimetable-20262.pdf) (secondary-hosted copy; general salient-features document, not MMTS station timings).
- [Hyderabad Division WTT No. 80 Scribd upload](https://www.scribd.com/document/982427014/Hyd-Division-Fullbook) (third-party upload marked for railway officials only; no timetable rows used or reproduced).
