"""Separate integrity gate for synthetic pipeline-development experiments.

This is not prototype or operational approval. It does not change the genuine
data gate and deliberately preserves station-aware flags as diagnostics.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
import math
from typing import Any

from metroinduct_ml.data.contracts import CanonicalDemandRecord, DatasetValidationReport


@dataclass(frozen=True)
class SyntheticPipelineGateResult:
    status: str
    synthetic_pipeline_training_eligible: bool
    prototype_training_eligible: bool
    reasons: tuple[str, ...]
    station_aware_flags_retained: int
    scope: str = "SYNTHETIC_PIPELINE_DEVELOPMENT_ONLY"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def evaluate_synthetic_pipeline_gate(
    report: DatasetValidationReport,
    records: list[CanonicalDemandRecord],
    manifest: dict[str, Any],
    *,
    source_sha256: str,
    expected_sha256: str,
    generated_tables_hash_verified: bool,
) -> SyntheticPipelineGateResult:
    """Allow only intact, complete, explicitly synthetic rows into pipeline tests.

    Statistical station-aware flags are retained and surfaced, but are not an
    integrity failure here: the generated distribution has documented random
    tails and seasonal variation, and this policy makes no empirical claim.
    """
    reasons: list[str] = []
    if manifest.get("dataset_id") != "DATASET_03" or manifest.get("data_provenance") != "SYNTHETIC":
        reasons.append("Manifest does not identify Dataset 03 as synthetic.")
    if manifest.get("measurement_type") != "STATION_PASSENGER_ACTIVITY_SIMULATED":
        reasons.append("Synthetic station-activity target identity is missing or incompatible.")
    if not source_sha256 or source_sha256 != expected_sha256:
        reasons.append("Station CSV SHA-256 does not match the generated manifest.")
    if generated_tables_hash_verified is not True:
        reasons.append("One or more generated Dataset 03 table hashes do not match the manifest.")
    station_map = manifest.get("summary_statistics", {}).get("station_mean_activity", {})
    station_ids = set(station_map) if isinstance(station_map, dict) else set()
    expected_rows = manifest.get("station_hour_records")
    expected_stations = manifest.get("station_count")
    if not isinstance(expected_rows, int) or expected_rows <= 0 or report.total_rows_read != expected_rows or report.accepted_rows != expected_rows:
        reasons.append("CSV row count does not match the manifest or all rows were not accepted.")
    if report.validation_status != "VALID" or report.rejected_rows or report.duplicate_count:
        reasons.append("CSV validation found invalid or duplicate records.")
    if report.missing_hourly_intervals or report.observed_hourly_coverage_percent != 100:
        reasons.append("The station-hour timeline is incomplete.")
    if not isinstance(expected_stations, int) or report.station_count != expected_stations or len(station_ids) != expected_stations:
        reasons.append("Observed station IDs do not match the manifest station registry size.")
    if report.date_range_start != str(manifest.get("period_start_local", ""))[:10] or report.date_range_end != str(manifest.get("period_end_local", ""))[:10]:
        reasons.append("Observed local date bounds do not match the manifest.")
    if not records or any(
        not math.isfinite(record.passenger_count)
        or record.passenger_count < 0
        or not record.passenger_count.is_integer()
        or record.station_id not in station_ids
        or record.data_source != "SYNTHETIC"
        for record in records
    ):
        reasons.append("Accepted values must be non-negative integers from manifest stations and explicitly labelled SYNTHETIC.")
    eligible = not reasons
    return SyntheticPipelineGateResult(
        status="SYNTHETIC_PIPELINE_CHECKS_PASSED" if eligible else "BLOCKED",
        synthetic_pipeline_training_eligible=eligible,
        prototype_training_eligible=False,
        reasons=tuple(reasons),
        station_aware_flags_retained=report.station_aware_suspicious_count,
    )

