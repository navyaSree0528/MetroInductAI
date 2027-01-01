"""Conservative dataset quality gate; passing it is not operational readiness."""

from __future__ import annotations

from datetime import date
from math import isfinite
from typing import Literal, TypedDict

from metroinduct_ml.data.contracts import DatasetValidationReport

QualityGateStatus = Literal["BLOCKED", "NEEDS_REVIEW", "QUALITY_CHECKS_PASSED"]
MINIMUM_DATASET_COVERAGE_PERCENT = 80.0  # Existing project baseline-coverage assumption, not a railway standard.
MINIMUM_PROTOTYPE_COVERAGE_PERCENT = 90.0  # Existing project assumption, not a railway standard.
MINIMUM_ACCEPTED_ROWS = 1_000
MINIMUM_PROTOTYPE_SPAN_DAYS = 56
MAXIMUM_INVALID_ROW_PERCENT = 5.0


class DatasetQualityGate(TypedDict):
    status: QualityGateStatus
    minimum_coverage_percent: float
    reasons: list[str]
    operational_use_eligible: Literal[False]
    exploratory_analysis_eligible: bool
    baseline_forecast_eligible: bool
    prototype_training_eligible: bool


def evaluate_dataset_quality_gate(
    report: DatasetValidationReport | None,
    *,
    minimum_coverage_percent: float = MINIMUM_DATASET_COVERAGE_PERCENT,
) -> DatasetQualityGate:
    """Return a distinct quality/readiness result while leaving validation facts intact."""
    if not isfinite(minimum_coverage_percent) or not 0 <= minimum_coverage_percent <= 100:
        raise ValueError("minimum_coverage_percent must be between 0 and 100.")

    reasons: list[str] = []
    exploratory = bool(report is not None and report.accepted_rows > 0)
    baseline = False
    prototype = False
    if report is None:
        reasons.append("Validation metadata is unavailable; dataset readiness cannot be established.")
        status: QualityGateStatus = "NEEDS_REVIEW"
    elif report.accepted_rows <= 0:
        reasons.append("No accepted observations are available.")
        status = "BLOCKED"
    else:
        if report.total_rows_read <= 0 or report.total_rows_read != report.accepted_rows + report.rejected_rows:
            reasons.append("Validation row-count metadata is missing or inconsistent.")
        if report.validation_status != "VALID":
            reasons.append(f"Validation status is {report.validation_status}; unresolved validation findings remain.")
        if report.rejected_rows:
            reasons.append(f"{report.rejected_rows} rejected row(s) remain unresolved.")
        if report.duplicate_count:
            reasons.append(f"{report.duplicate_count} duplicate row(s) remain unresolved.")
        if report.suspicious_count:
            reasons.append(f"{report.suspicious_count} station-aware observation(s) are flagged for review; they remain in the dataset.")
        if report.missing_hourly_intervals:
            reasons.append(f"{report.missing_hourly_intervals} expected time interval(s) are missing.")
        coverage = report.observed_hourly_coverage_percent
        if not isfinite(coverage):
            reasons.append("Observed-span coverage metadata is invalid.")
        elif coverage < minimum_coverage_percent:
            reasons.append(
                f"Observed-span coverage {coverage:.1f}% is below the configured "
                f"{minimum_coverage_percent:.1f}% project threshold."
            )
        if report.expected_periods <= 0:
            reasons.append("Expected-period metadata is unavailable; coverage cannot be established.")
        invalid_percent = report.rejected_rows / report.total_rows_read * 100 if report.total_rows_read else float("inf")
        rows_ok = report.accepted_rows >= MINIMUM_ACCEPTED_ROWS
        invalid_ok = invalid_percent <= MAXIMUM_INVALID_ROW_PERCENT
        baseline = bool(
            rows_ok and invalid_ok and report.expected_periods > 0 and isfinite(coverage)
            and coverage >= minimum_coverage_percent
        )
        if not rows_ok:
            reasons.append(f"Baseline/prototype analysis requires at least {MINIMUM_ACCEPTED_ROWS} accepted rows (project assumption).")
        if not invalid_ok:
            reasons.append(f"Rejected-row rate {invalid_percent:.2f}% exceeds the {MAXIMUM_INVALID_ROW_PERCENT:.1f}% project threshold.")
        start = date.fromisoformat(report.date_range_start) if report.date_range_start else None
        end = date.fromisoformat(report.date_range_end) if report.date_range_end else None
        span_days = (end - start).days + 1 if start and end else 0
        prototype = bool(
            baseline and coverage >= MINIMUM_PROTOTYPE_COVERAGE_PERCENT
            and span_days >= MINIMUM_PROTOTYPE_SPAN_DAYS
            and report.stations_with_eight_weeks_of_observations >= report.station_count > 0
            and report.missing_hourly_intervals == 0
            and report.insufficient_station_history_count == 0
            and report.station_aware_suspicious_count == 0
        )
        if not prototype:
            reasons.append(
                "Prototype training remains blocked unless coverage is at least 90%, the span covers eight weeks, "
                "every station has at least eight weeks of observations, there are no unresolved missing intervals, "
                "station thresholds have sufficient evidence, and no station-aware flags remain for review."
            )
        status = "NEEDS_REVIEW" if reasons else "QUALITY_CHECKS_PASSED"

    return {
        "status": status,
        "minimum_coverage_percent": minimum_coverage_percent,
        "reasons": reasons,
        "operational_use_eligible": False,
        "exploratory_analysis_eligible": exploratory,
        "baseline_forecast_eligible": baseline,
        "prototype_training_eligible": prototype,
    }
