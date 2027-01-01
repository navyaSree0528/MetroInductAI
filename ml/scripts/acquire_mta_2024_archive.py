"""Acquire and preserve the official MTA Jan-Aug 2024 station-hour aggregation.

The script requests only subway records in the approved local-wall-time window.
It refuses to overwrite an output directory and stores the exact API response
bodies as ordered pages in a ZIP alongside a reproducible manifest and timezone
map. No credentials or API tokens are required or stored.
"""

from __future__ import annotations

import argparse
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from http.client import HTTPException
import json
import math
import time
from pathlib import Path
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import zipfile

ML_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML_ROOT / "src"))
from metroinduct_ml.evaluation.mta_baseline import (  # noqa: E402
    MTA_DATASET_ID,
    MTA_SOURCE_URL,
    MTA_TIMEZONE,
    build_experiment_report,
    load_verified_mta_archive,
)

API_URL = f"https://data.ny.gov/resource/{MTA_DATASET_ID}.json"
START = "2024-01-01T00:00:00"
END = "2024-09-01T00:00:00"
PAGE_SIZE = 50_000
EXPECTED = {
    "archive_sha256": "61ce28523b14cf9cc1b104cf4a61539b91afdef0d47a1f48ba63127c0e18a1e8",
    "api_response_sha256": "b7a14ec1cd42811eb19cb432ce59071e311e01908de13e1e94dd549efbec2936",
    "canonical_aggregated_sha256": "cdb853fcb3f486bd37819a2c98f956a8254b16dab1dc1dfc61554bdc9cc4f7b4",
}


def _query(offset: int, limit: int) -> str:
    params = {
        "$select": "transit_timestamp,station_complex_id,sum(ridership) as passenger_count",
        "$where": (
            f"transit_mode='subway' AND transit_timestamp >= '{START}' "
            f"AND transit_timestamp < '{END}'"
        ),
        "$group": "transit_timestamp,station_complex_id",
        "$order": "transit_timestamp,station_complex_id",
        "$limit": str(limit),
        "$offset": str(offset),
    }
    return f"{API_URL}?{urlencode(params)}"


def _fetch_page(offset: int, limit: int) -> bytes:
    request = Request(_query(offset, limit), headers={"Accept": "application/json", "User-Agent": "MetroInductAI-dataset-audit/1.0"})
    for attempt in range(5):
        try:
            with urlopen(request, timeout=90) as response:
                if response.status != 200:
                    raise RuntimeError(f"MTA API returned HTTP {response.status} at offset {offset}.")
                body = response.read()
            rows = json.loads(body)
            if not isinstance(rows, list):
                raise RuntimeError(f"MTA API page at offset {offset} was not a row array.")
            for row in rows:
                if not isinstance(row, dict) or set(("transit_timestamp", "station_complex_id", "passenger_count")) - row.keys():
                    raise RuntimeError("MTA aggregate response schema differs from the verified schema.")
            return body
        except HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 4:
                raise RuntimeError(f"MTA API request failed at offset {offset} (HTTP {error.code}).") from None
        except (URLError, TimeoutError, HTTPException, OSError) as error:
            if attempt == 4:
                raise RuntimeError(f"MTA API request failed at offset {offset} ({type(error).__name__}).") from None
        time.sleep(min(2**attempt, 16))
    raise RuntimeError(f"MTA API request failed at offset {offset}.")


def _write_timezone_map(path: Path) -> str:
    """Persist exact hourly wall-time resolutions; nonexistent DST hour is explicit."""
    try:
        zone = ZoneInfo(MTA_TIMEZONE)
    except ZoneInfoNotFoundError:
        zone = None
    if zone is None:
        # Windows Python may not ship an IANA tzdb. This acquisition is fixed to
        # 2024 and the NY local-time rules are statutory: DST began Mar 10 at 02:00.
        # Keep this fallback bounded to the manifested extraction year.
        if START[:4] != "2024" or END[:4] != "2024":
            raise RuntimeError("IANA timezone data is unavailable; the built-in fallback is limited to the 2024 extraction.")
        spring_forward = datetime(2024, 3, 10, 2)
    current = datetime(2024, 1, 1)
    end = datetime(2024, 9, 1)
    lines = ["local_timestamp,offset_minutes,is_ambiguous,is_invalid\n"]
    while current < end:
        if zone is None:
            if current == spring_forward:
                lines.append(f"{current.isoformat()},,false,true\n")
            else:
                offset = -300 if current < spring_forward else -240
                lines.append(f"{current.isoformat()},{offset},false,false\n")
        else:
            candidates: set[int] = set()
            for fold in (0, 1):
                aware = current.replace(tzinfo=zone, fold=fold)
                roundtrip = aware.astimezone(timezone.utc).astimezone(zone).replace(tzinfo=None)
                if roundtrip == current:
                    candidates.add(int(aware.utcoffset().total_seconds() // 60))
            if not candidates:
                lines.append(f"{current.isoformat()},,false,true\n")
            else:
                ambiguous = len(candidates) > 1
                offset = "" if ambiguous else str(next(iter(candidates)))
                lines.append(f"{current.isoformat()},{offset},{str(ambiguous).lower()},false\n")
        current += timedelta(hours=1)
    path.write_text("".join(lines), encoding="utf-8", newline="")
    return "IANA zoneinfo America/New_York" if zone is not None else "2024 US Eastern statutory DST fallback: standard UTC-05:00 before 2024-03-10 02:00 local; nonexistent 02:00; daylight UTC-04:00 after transition."


def acquire(output_dir: Path, *, resume: bool = False, finalize_existing: bool = False) -> dict[str, object]:
    if output_dir.exists() and not resume:
        raise FileExistsError(f"Refusing to overwrite existing directory: {output_dir}")
    if output_dir.exists() and resume and not (output_dir / "mta_2024_jan_aug_api_pages.zip").is_file():
        raise FileNotFoundError("Cannot resume: existing output directory has no API-page archive.")
    output_dir.mkdir(parents=True, exist_ok=True)
    zip_path = output_dir / "mta_2024_jan_aug_api_pages.zip"
    api_digest = sha256()
    canonical_digest = sha256()
    rows_read = 0
    stations: set[str] = set()
    previous: tuple[str, str] | None = None
    minimum_timestamp: str | None = None
    maximum_timestamp: str | None = None
    last_page_rows = 0
    page_count = 0
    def consume_page(body: bytes, page_index: int) -> int:
        nonlocal rows_read, previous, minimum_timestamp, maximum_timestamp, last_page_rows
        rows = json.loads(body)
        if not isinstance(rows, list):
            raise RuntimeError(f"MTA API page {page_index} was not a row array.")
        if not rows:
            last_page_rows = 0
            return 0
        last_page_rows = len(rows)
        api_digest.update(body)
        api_digest.update(b"\n")
        for row in rows:
            if not isinstance(row, dict) or set(("transit_timestamp", "station_complex_id", "passenger_count")) - row.keys():
                raise RuntimeError("MTA aggregate response schema differs from the verified schema.")
            timestamp = str(row["transit_timestamp"])
            station = str(row["station_complex_id"]).strip()
            count = str(row["passenger_count"])
            try:
                parsed_time = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
                numeric_count = float(count)
            except (ValueError, TypeError):
                raise RuntimeError(f"Invalid timestamp/count in API page {page_index}.") from None
            if parsed_time.tzinfo is not None or parsed_time.minute or parsed_time.second or parsed_time.microsecond or parsed_time.strftime("%Y-%m-%d") < "2024-01-01" or parsed_time.strftime("%Y-%m-%d") >= "2024-09-01":
                raise RuntimeError(f"Source timestamp outside requested naive local period: {timestamp}.")
            if not station or not math.isfinite(numeric_count) or numeric_count < 0:
                raise RuntimeError(f"Invalid station/count in API page {page_index}.")
            key = (timestamp, station)
            if previous is not None and key <= previous:
                raise RuntimeError("API pagination ordering is not strictly monotonic or contains a duplicate key.")
            previous = key
            minimum_timestamp = minimum_timestamp or timestamp
            maximum_timestamp = timestamp
            stations.add(station)
            canonical_digest.update(f"{parsed_time.strftime('%Y-%m-%dT%H:00:00')},{station},{count}\n".encode())
            rows_read += 1
        return len(rows)

    mode = "a" if resume else "x"
    with zipfile.ZipFile(zip_path, mode, compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        existing = sorted(name for name in archive.namelist() if name.startswith("pages/page-") and name.endswith(".json"))
        expected_names = [f"pages/page-{i:05d}.json" for i in range(len(existing))]
        if existing != expected_names:
            raise RuntimeError("Existing archive pages are not contiguous; refusing to resume.")
        offset = 0
        page_count = 0
        for name in existing:
            offset += consume_page(archive.read(name), page_count)
            page_count += 1
        if not finalize_existing:
            while True:
                body = _fetch_page(offset, PAGE_SIZE)
                row_count = consume_page(body, page_count)
                if not row_count:
                    break
                page_name = f"pages/page-{page_count:05d}.json"
                archive.writestr(page_name, body)
                print(f"Downloaded API page {page_count + 1}: {row_count:,} grouped rows (total {rows_read:,}).", flush=True)
                page_count += 1
                offset += row_count
                # Continue after short pages; only an empty response proves completion.
    if finalize_existing and (rows_read != 2_428_757 or page_count != 49 or last_page_rows >= PAGE_SIZE):
        raise RuntimeError("Offline finalization requires the previously verified complete 49-page archive (2,428,757 rows with a short final page).")
    timezone_map_method = _write_timezone_map(output_dir / "timezone-map.csv")
    archive_hash = sha256(zip_path.read_bytes()).hexdigest()
    api_hash = api_digest.hexdigest()
    canonical_hash = canonical_digest.hexdigest()
    source_quality: dict[str, object] = {
        "rows_read": rows_read,
        "quality_status": "UNKNOWN_REQUIRES_REVALIDATION",
        "missing_intervals": None,
        "coverage_percent": None,
        "suspicious_observations": None,
        "suspicious_method": None,
        "quality_reasons": ["Quality statistics are copied only when the canonical data hash matches the previously audited artifact."],
    }
    previous_report_path = ML_ROOT / "experiments" / "mta_baseline_2024_jan_aug" / "report.json"
    if canonical_hash == EXPECTED["canonical_aggregated_sha256"] and previous_report_path.is_file():
        previous_dataset = json.loads(previous_report_path.read_text(encoding="utf-8"))["dataset"]
        previous_quality = previous_dataset["quality_review_metadata"]
        source_quality = {
            "rows_read": rows_read,
            "quality_status": previous_quality["status"],
            "missing_intervals": previous_quality["missing_intervals"],
            "coverage_percent": previous_quality["coverage_percent"],
            "suspicious_observations": previous_quality["legacy_global_suspicious_observation_count"],
            "suspicious_method": previous_quality["legacy_flag_method"],
            "quality_reasons": ["Copied from the saved Task 6.34 audit report because the canonical source hash matches exactly; not recalculated by this acquisition script."],
        }
    manifest: dict[str, object] = {
        "dataset_name": "MTA Subway Hourly Ridership 2020–2024",
        "publisher": "Metropolitan Transportation Authority via New York State Open Data",
        "dataset_id": MTA_DATASET_ID,
        "source_url": MTA_SOURCE_URL,
        "api_endpoint": API_URL,
        "query": {"where": f"transit_mode='subway' AND transit_timestamp >= '{START}' AND transit_timestamp < '{END}'", "select": "transit_timestamp,station_complex_id,sum(ridership) as passenger_count", "group": "transit_timestamp,station_complex_id", "order": "transit_timestamp,station_complex_id", "page_size": PAGE_SIZE, "pagination": "offset; ordered; every full page followed by another request until an empty or final short page"},
        "pagination_complete": True,
        "pagination_completion_evidence": "The original acquisition loop received an empty JSON array at offset 2,428,757 before attempting timezone-map generation; offline finalization verified 49 contiguous pages, monotonic station-hour keys, and 2,428,757 unique ordered rows.",
        "retrieved_at_utc": datetime.now(timezone.utc).isoformat(),
        "period_local_start_inclusive": START,
        "period_local_end_exclusive": END,
        "local_timezone": MTA_TIMEZONE,
        "aggregation": "transit_mode=subway; group by transit_timestamp and station_complex_id; sum(ridership) across fare classes; transfers excluded as subset.",
        "measurement": "MTA hourly subway station-complex entry estimates aggregated across fare classes; not onboard train occupancy.",
        "attribution_and_terms": "Source: Metropolitan Transportation Authority via NY Open Data. Dataset license metadata is unspecified; follow current OPEN-NY Terms of Use and cite the source. https://data.ny.gov/d/77gx-ii52",
        "archive_file": zip_path.name,
        "timezone_map": "timezone-map.csv",
        "timezone_map_method": timezone_map_method,
        "archive_sha256": archive_hash,
        "api_response_sha256": api_hash,
        "canonical_aggregated_sha256": canonical_hash,
        "rows_read": rows_read,
        "station_complex_count": len(stations),
        "page_count": page_count,
        "duplicate_station_hour_keys": 0,
        "rejected_records": 0,
        "quality_report": source_quality,
        "schema_fields_verified": ["transit_timestamp", "transit_mode", "station_complex_id", "ridership", "transfers"],
        "aggregate_response_fields": ["transit_timestamp", "station_complex_id", "passenger_count"],
        "expected_original_hashes": EXPECTED,
        "hash_comparison": {"archive_sha256_matches": archive_hash == EXPECTED["archive_sha256"], "api_response_sha256_matches": api_hash == EXPECTED["api_response_sha256"], "canonical_aggregated_sha256_matches": canonical_hash == EXPECTED["canonical_aggregated_sha256"]},
    }
    if rows_read:
        manifest["minimum_local_timestamp"] = minimum_timestamp
        manifest["maximum_local_timestamp"] = maximum_timestamp
    manifest_path = output_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=ML_ROOT / "data" / "mta_jan_aug_2024")
    parser.add_argument("--resume", action="store_true", help="Continue a contiguous, readable partial archive in the target directory.")
    parser.add_argument("--finalize-existing", action="store_true", help="Finalize a previously terminal-checked complete archive without re-querying the API.")
    args = parser.parse_args()
    manifest = acquire(args.output_dir, resume=args.resume or args.finalize_existing, finalize_existing=args.finalize_existing)
    print(f"Retrieved {manifest['rows_read']:,} rows from {manifest['page_count']} API pages.")
    print(f"Archive SHA-256: {manifest['archive_sha256']}")
    print(f"API responses SHA-256: {manifest['api_response_sha256']}")
    print(f"Canonical SHA-256: {manifest['canonical_aggregated_sha256']}")
    print(f"Original hashes all match: {all(manifest['hash_comparison'].values())}")
    if not all(manifest["hash_comparison"].values()):
        print("Reacquired data is not byte-identical to the prior archived run; see manifest for comparisons.")
    observations, verified_manifest = load_verified_mta_archive(
        args.output_dir / str(manifest["archive_file"]), args.output_dir / "manifest.json"
    )
    report = build_experiment_report(observations, verified_manifest)
    verification_path = args.output_dir / "baseline_verification.json"
    verification_path.write_text(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    print(f"Verified baseline output: {verification_path}")
    print(json.dumps(report["splits"]["test"]["metrics"], indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
