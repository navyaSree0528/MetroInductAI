# Dataset 05 — Current MMTS timetable data acquisition plan

## Decision

**Current public evidence is insufficient to create a complete, current MMTS timetable dataset.** Do not create current service or stop-time rows from the 2021 historical CSVs, the 2024 route inauguration announcement, a secondary 2025 article, or a third-party upload of an officials-only working timetable.

The next step is to request an authorized, dated public-use dataset or obtain an SCR-confirmed public release. The request should be directed to South Central Railway’s Hyderabad Division / passenger transportation and timetable authority through its official public contact or records channel. Do not request, copy, or redistribute restricted internal timetable material for a public project without written authorization.

## Exact information to request

Request the following as of a clearly specified “valid on” date and state that the intended use is an academic/public software project:

1. **Current MMTS service master**
   - Complete list of passenger-facing MMTS services active on the requested date.
   - Official train/service number and any direction-specific identifiers.
   - Origin, destination and route/corridor designation.
   - Confirmation of whether a listed service is an MMTS/suburban service.
2. **Complete stop-time schedule for each service**
   - Every passenger stop in travel order.
   - Station name and official station code at every stop.
   - Arrival and departure times, with explicit representation of pass-through/skip/public-departure events where applicable.
   - Explicitly distinguish a blank/not-applicable time from an omitted station call.
3. **Operating calendar**
   - Days of operation and exceptions (including Sunday/holiday rules) for each service.
   - Effective-from and effective-to dates, or confirmation that the schedule remains in force until superseded.
4. **Change history since the 2021 snapshot**
   - Services introduced, withdrawn, temporarily suspended, restored or renumbered, with effective dates.
   - Timing revisions and affected station calls, with effective dates.
   - Route extensions, station additions/removals, and changed stopping patterns.
   - Identification of which entries supersede the 2021 timetable.
5. **Station-code mapping**
   - Current official MMTS station master with canonical station name and code.
   - Written confirmation whether `HCTY` and `HTCY` refer to the same station, are a correction, or identify different records.
   - Alias/correction effective date and a citation or document reference that can be retained with the dataset.
6. **Provenance and reuse terms**
   - Document title/number, issuing office, publication date, effective date, revision/version, and official URL or signed response reference.
   - Confirmation that the material is intended for public/passenger use and may be transcribed into an academic dataset, or the applicable reuse/attribution conditions.
   - Preferred machine-readable file (CSV/XLSX/GTFS or equivalent); if only PDF is available, obtain the complete public PDF and its appendices.

## Acceptable evidence and handling

- Prefer a current SCR-hosted public MMTS timetable/service notice or a signed/official written response with the complete schedule and effective date.
- A press announcement that reports service totals or route openings is supplementary evidence only; it is not enough to populate service-level rows.
- NTES or station enquiry can support a specific train/date check. If used, retain each query’s date, train number, requested travel date, returned stop/time content and an immutable response reference. Do not present a handful of queries as a complete system timetable.
- Do not use a third-party repost as the sole authority for a current schedule. If SCR confirms that a third-party-hosted document is an authorized public release, retain that confirmation.
- Do not extract or circulate detailed rows from Working Time Table No. 80 or another document marked for railway officials only unless SCR provides explicit authorization and a public-use copy.
- Preserve the 2021 CSVs byte-for-byte. Store any eventual current source separately with retrieval timestamp, source URL, document date, effective date, and SHA-256.

## Readiness gates before creating current rows

Create current Dataset 05 records only after all of the following are satisfied:

- A complete service master and station-wise timings are obtained for an explicit validity date.
- Every station code maps to an authoritative station identity or remains explicitly unresolved and excluded from normalized identifiers.
- Route direction, service identity, operating days and effective dates are represented by the source rather than inferred.
- A reviewer can trace each service and stop-time value to a source page/table or machine-readable record.
- Public-use/reuse status is documented.
- Validation passes for duplicate service IDs, stop ordering, valid times, route/station references and source coverage; all discrepancies remain visible.
- Current records are kept separate from historical 2021 records, and no claim of actual operation is made beyond the source’s stated validity.

## Proposed next implementation task

**Task 5E — Obtain and validate an authorized current MMTS timetable source.** First complete the SCR acquisition request and source authorization check. If a complete public-use timetable is supplied, preserve the original source, record provenance and hashes, then create a separate versioned current service/stop-time dataset with a row-level extraction manifest. If SCR cannot provide one, keep Dataset 05 historical-only and document the acquisition response; do not manufacture a current schedule from incomplete evidence.

## Unresolved HCTY/HTCY requirement

Do not normalize the 11 historical `HCTY` entries to Dataset 01’s `HTCY` code by heuristic. A usable alias crosswalk requires an official station master, correction circular, or written SCR confirmation identifying the canonical station, alias/code, applicable date range and source authority. Until then, retain the source token and unresolved status in historical records.
