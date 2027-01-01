import pytest

from metroinduct_ml.api.schemas import DatasetColumnMapping
from metroinduct_ml.data.contracts import CsvDocument, CsvInputError, CsvRowLimitError
from metroinduct_ml.data.loader import load_csv_text
from metroinduct_ml.data.quality_gate import evaluate_dataset_quality_gate
from metroinduct_ml.data.validation import fit_station_aware_thresholds, validate_dataset


def mapped(*, route: bool = False, station_level: bool = True) -> DatasetColumnMapping:
    return DatasetColumnMapping(
        date="Date", hour="Hour", passenger_count="Ridership", station_id="Station",
        route_id="Route" if route else None, station_level=station_level,
    )


def validate(csv_text: str, mapping: DatasetColumnMapping | None = None, **kwargs):
    doc = load_csv_text(csv_text, max_rows=100)
    return validate_dataset(doc, mapping or mapped(), **kwargs)


def test_valid_bmrcl_style_dataset_zero_and_positive_are_accepted_with_raw_values() -> None:
    report, accepted, rejected = validate(
        "Date,Hour,Station,Ridership\n2025-08-01,0, Attiguppe ,0\n2025-08-01,1,Attiguppe,65\n"
    )

    assert report.validation_status == "VALID"
    assert report.accepted_rows == 2 and report.rejected_rows == 0
    assert accepted[0].timestamp_utc == "2025-07-31T18:30:00.000Z"
    assert accepted[0].passenger_count == 0
    assert accepted[0].station_id == "Attiguppe"


def test_validation_success_is_distinct_from_readiness_and_training_eligibility() -> None:
    csv_text = "Date,Hour,Station,Ridership\n" + "".join(
        f"2025-08-01,{hour},Attiguppe,10\n" for hour in range(24)
    )
    report, _, _ = validate(csv_text)
    gate = evaluate_dataset_quality_gate(report)
    assert report.validation_status == "VALID"
    assert report.observed_hourly_coverage_percent == 100
    assert gate["status"] == "NEEDS_REVIEW"
    assert gate["exploratory_analysis_eligible"] is True
    assert gate["baseline_forecast_eligible"] is False  # under the configured minimum row count
    assert gate["prototype_training_eligible"] is False
    assert gate["operational_use_eligible"] is False


def test_quality_gate_rejects_low_coverage_and_unresolved_quality_findings() -> None:
    sparse, _, _ = validate(
        "Date,Hour,Station,Ridership\n2025-08-01,0,A,10\n2025-08-01,3,A,10\n"
    )
    sparse_gate = evaluate_dataset_quality_gate(sparse)
    assert sparse.observed_hourly_coverage_percent == 50
    assert sparse_gate["status"] == "NEEDS_REVIEW"
    assert any("below the configured" in reason for reason in sparse_gate["reasons"])

    invalid, _, _ = validate("Date,Hour,Station,Ridership\n2025-08-01,0,A,not-a-number\n")
    assert evaluate_dataset_quality_gate(invalid)["status"] == "BLOCKED"


def test_quality_gate_treats_missing_metadata_conservatively() -> None:
    gate = evaluate_dataset_quality_gate(None)
    assert gate["status"] == "NEEDS_REVIEW"
    assert gate["operational_use_eligible"] is False
    assert gate["reasons"]


def test_baseline_eligibility_is_separate_from_prototype_training_readiness() -> None:
    from datetime import datetime, timedelta

    start = datetime(2025, 1, 1)
    csv_text = "Date,Hour,Station,Ridership\n" + "".join(
        f"{(stamp := start + timedelta(hours=index)).date().isoformat()},{stamp.hour},A,10\n"
        for index in range(1_001)
    )
    document = load_csv_text(csv_text, max_rows=1_010)
    report, _, _ = validate_dataset(document, mapped())
    gate = evaluate_dataset_quality_gate(report)
    assert gate["exploratory_analysis_eligible"] is True
    assert gate["baseline_forecast_eligible"] is True
    assert gate["prototype_training_eligible"] is False  # < 8 weeks and < 8 weekly bucket samples
    assert gate["operational_use_eligible"] is False


def test_excel_day_first_date_format_and_hour_23_cross_local_date_correctly() -> None:
    report, accepted, _ = validate(
        "Date,Hour,Station,Ridership\n01-08-2025,0,Station A,1\n01-08-2025,23,Station A,2\n"
    )

    assert [row.timestamp_utc for row in accepted] == ["2025-07-31T18:30:00.000Z", "2025-08-01T17:30:00.000Z"]
    assert report.date_range_start == "2025-08-01"
    assert report.date_range_end == "2025-08-01"
    assert accepted[0].raw_date == "01-08-2025"
    assert report.expected_periods == 24
    assert report.missing_hourly_intervals == 22


def test_naive_timestamp_uses_local_offset_and_explicit_timezone_keeps_its_instant() -> None:
    timestamp_mapping = DatasetColumnMapping(
        timestamp="Timestamp", passenger_count="Count", station_id="Station"
    )
    _, local, _ = validate(
        "Timestamp,Station,Count\n2025-08-01T00:00:00,Station A,1\n", timestamp_mapping
    )
    _, aware, _ = validate(
        "Timestamp,Station,Count\n2025-08-01T00:00:00+05:30,Station A,1\n", timestamp_mapping
    )
    _, utc, _ = validate(
        "Timestamp,Station,Count\n2025-07-31T18:30:00Z,Station A,1\n", timestamp_mapping
    )

    assert local[0].timestamp_utc == aware[0].timestamp_utc == utc[0].timestamp_utc == "2025-07-31T18:30:00.000Z"


def test_configured_timezone_and_optional_source_metadata_are_applied() -> None:
    mapping = DatasetColumnMapping(
        date="Date", hour="Hour", passenger_count="Count", station_id="Station", data_source="Source"
    )
    _, records, _ = validate(
        "Date,Hour,Station,Count,Source\n2025-08-01,0,A,1,Gate counter\n",
        mapping,
        timezone_offset_minutes=0,
    )
    assert records[0].timestamp_utc == "2025-08-01T00:00:00.000Z"
    assert records[0].data_source == "Gate counter"
    assert records[0].raw_values["Source"] == "Gate counter"


def test_non_station_level_dataset_can_omit_station_identifier() -> None:
    mapping = DatasetColumnMapping(
        date="Date", hour="Hour", passenger_count="Count", station_level=False
    )
    report, records, rejected = validate("Date,Hour,Count\n2025-08-01,0,12\n", mapping)
    assert report.validation_status == "VALID"
    assert report.station_count == 0
    assert records[0].station_id is None
    assert not rejected


def test_midnight_and_calendar_date_boundary_are_normalized_once() -> None:
    timestamp_mapping = DatasetColumnMapping(timestamp="Timestamp", passenger_count="Count", station_id="Station")
    _, records, _ = validate(
        "Timestamp,Station,Count\n2025-08-01T00:00:00+05:30,Station A,1\n2025-08-01T01:00:00+05:30,Station A,2\n",
        timestamp_mapping,
    )
    assert records[0].timestamp_utc == "2025-07-31T18:30:00.000Z"
    assert records[1].timestamp_utc == "2025-07-31T19:30:00.000Z"


def test_invalid_timestamp_date_and_hour_are_reported() -> None:
    report, accepted, rejected = validate(
        "Date,Hour,Station,Ridership\n31-02-2025,0,A,2\n2025-08-01,24,A,4\n2025-08-01,0,A,6\n",
        timezone_offset_minutes=330,
    )
    assert report.invalid_timestamps == 2
    assert report.accepted_rows == 1
    assert [row.reasons for row in rejected] == [("INVALID_TIMESTAMP",), ("INVALID_TIMESTAMP",)]
    assert len(accepted) == 1


def test_unexpected_sample_interval_is_reported_separately_from_bad_timestamps() -> None:
    mapping = DatasetColumnMapping(timestamp="Timestamp", passenger_count="Count", station_id="Station")
    report, accepted, rejected = validate(
        "Timestamp,Station,Count\n2025-08-01T00:30:00+05:30,A,1\n", mapping
    )
    assert report.unexpected_interval_rows == 1
    assert report.invalid_timestamps == 0
    assert report.rejected_rows == 1
    assert not accepted
    assert rejected[0].reasons == ("UNEXPECTED_INTERVAL",)


def test_invalid_and_missing_passenger_values_and_missing_station_are_rejected() -> None:
    report, accepted, rejected = validate(
        "Date,Hour,Station,Ridership\n2025-08-01,0,A,\n2025-08-01,1,A,abc\n2025-08-01,2,A,-1\n2025-08-01,3, ,4\n2025-08-01,4,A,0\n"
    )
    assert report.missing_passenger_counts == 1
    assert report.invalid_passenger_counts == 2
    assert report.missing_station_identifiers == 1
    assert report.accepted_rows == 1 and accepted[0].passenger_count == 0
    assert report.rejected_rows == 4
    assert len(rejected) == 4


def test_missing_required_column_returns_structured_invalid_report() -> None:
    report, accepted, rejected = validate("Date,Hour,Station\n2025-08-01,0,A\n")
    assert report.validation_status == "INVALID"
    assert report.accepted_rows == 0
    assert report.rejected_rows == 1
    assert any("Ridership" in error for error in report.validation_errors)
    assert not accepted and rejected == []


def test_duplicates_use_station_route_and_timestamp_identity_without_cross_station_false_positive() -> None:
    report, accepted, rejected = validate(
        "Date,Hour,Station,Route,Ridership\n2025-08-01,0,A,R1,1\n2025-08-01,0,A,R1,2\n2025-08-01,0,B,R1,3\n2025-08-01,0,A,R2,4\n",
        mapped(route=True),
    )
    assert report.duplicate_count == 1
    assert report.accepted_rows == 3 and report.rejected_rows == 1
    assert {row.station_id for row in accepted} == {"A", "B"}
    assert {row.route_id for row in accepted} == {"R1", "R2"}
    assert rejected[0].reasons == ("DUPLICATE_STATION_PERIOD",)


def test_different_stations_at_same_timestamp_are_distinct_observations() -> None:
    report, accepted, _ = validate(
        "Date,Hour,Station,Ridership\n2025-08-01,0,A,1\n2025-08-01,0,B,2\n"
    )
    assert report.duplicate_count == 0
    assert report.station_count == 2
    assert report.accepted_rows == 2
    assert report.expected_periods == 2


def test_missing_hour_intervals_and_coverage_are_reported_per_series() -> None:
    report, _, _ = validate(
        "Date,Hour,Station,Ridership\n2025-08-01,0,A,1\n2025-08-01,2,A,3\n2025-08-01,0,B,4\n"
    )
    assert report.expected_periods == 4
    assert report.observed_periods == 3
    assert report.missing_hourly_intervals == 1
    assert report.observed_hourly_coverage_percent == 75
    assert report.missing_interval_samples == ["2025-07-31T19:30:00.000Z"]


def test_statistical_and_sudden_change_outliers_are_flagged_but_remain_accepted() -> None:
    rows = [f"2025-08-01,{hour},A,{10000 if hour == 8 else 100}" for hour in range(12)]
    report, accepted, rejected = validate("Date,Hour,Station,Ridership\n" + "\n".join(rows) + "\n")
    assert report.suspicious_count == 0  # too little same-station/hour-of-week evidence
    assert report.legacy_global_suspicious_count > 0
    assert report.statistical_outlier_count > 0  # legacy flags remain available
    assert report.sudden_change_count > 0
    assert report.insufficient_station_history_count > 0
    assert report.accepted_rows == 12
    assert not rejected
    assert any(record.suspicious for record in accepted)
    assert "Tukey" in report.outlier_method and "MAD" in report.outlier_method


def _ten_week_station_fixture() -> tuple[CsvDocument, DatasetColumnMapping]:
    from datetime import date, timedelta

    headers = ("Date", "Hour", "Station", "Ridership")
    start = date(2025, 1, 6)  # Monday; fixture is synthetic test data only.
    rows: list[tuple[str, ...]] = []
    for day_number in range(70):
        day = start + timedelta(days=day_number)
        for hour in range(24):
            base = 50 if day.weekday() >= 5 else 100
            for station, multiplier in (("Low", 1), ("High", 100)):
                count = base * multiplier
                if station == "Low" and day_number == 56 and day.weekday() == 0 and hour == 8:
                    count = 10_000
                rows.append((day.isoformat(), str(hour), station, str(count)))
    return CsvDocument(headers=headers, rows=tuple(rows)), mapped()


def test_station_aware_thresholds_do_not_mix_different_station_scales_or_weekend_patterns() -> None:
    document, mapping = _ten_week_station_fixture()
    report, records, _ = validate_dataset(document, mapping)
    low_peak = next(row for row in records if row.station_id == "Low" and row.passenger_count == 10_000)
    high_regular = next(row for row in records if row.station_id == "High" and row.passenger_count == 10_000)
    assert low_peak.station_statistical_outlier is True
    assert low_peak.station_mad_deviation is True
    assert high_regular.station_suspicious is False
    assert sum(row.station_suspicious for row in records) == 1  # regular weekday/weekend cycles stay unflagged
    assert report.legacy_global_suspicious_count > report.station_aware_suspicious_count
    assert report.validation_scope == "input_dataset_reference_thresholds"
    assert report.threshold_set_id and len(report.threshold_set_id) == 64
    assert report.anomaly_threshold_parameters["minimum_station_hour_of_week_samples"] == 8
    assert report.insufficient_station_history_count == 0


def test_missing_is_unknown_while_an_explicit_zero_is_an_observation() -> None:
    report, accepted, _ = validate(
        "Date,Hour,Station,Ridership\n2025-08-01,0,A,0\n2025-08-01,2,A,5\n"
    )
    assert accepted[0].passenger_count == 0
    assert report.observed_periods == 2
    assert report.missing_hourly_intervals == 1
    assert report.missingness_classification == "UNKNOWN_UNRESOLVED"


def test_fitted_thresholds_make_station_flags_consistent_across_chunks() -> None:
    document, mapping = _ten_week_station_fixture()
    _, full_records, _ = validate_dataset(document, mapping)
    thresholds = fit_station_aware_thresholds(full_records)
    chunk_results: dict[str, tuple[bool, bool, bool]] = {}
    size = len(document.rows) // 2
    for chunk_rows in (document.rows[:size], document.rows[size:]):
        _, chunk_records, _ = validate_dataset(
            CsvDocument(document.headers, chunk_rows), mapping, fitted_thresholds=thresholds
        )
        for record in chunk_records:
            chunk_results[record.timestamp_utc + record.station_id] = (
                record.station_statistical_outlier, record.station_mad_deviation, record.station_suspicious
            )
    full_results = {
        record.timestamp_utc + record.station_id: (
            record.station_statistical_outlier, record.station_mad_deviation, record.station_suspicious
        ) for record in full_records
    }
    assert chunk_results == full_results
    _, first_chunk, _ = validate_dataset(
        CsvDocument(document.headers, document.rows[:size]), mapping, fitted_thresholds=thresholds
    )
    assert first_chunk[0].anomaly_evidence == "SUFFICIENT_FOR_STATION_BUCKET"


def test_dst_repeated_local_hour_is_not_collapsed_into_a_duplicate_instant() -> None:
    mapping = DatasetColumnMapping(timestamp="Timestamp", passenger_count="Count", station_id="Station")
    report, accepted, _ = validate(
        "Timestamp,Station,Count\n2024-11-03T01:00:00-04:00,A,10\n2024-11-03T01:00:00-05:00,A,11\n",
        mapping,
        timezone_offset_minutes=-300,
    )
    assert report.duplicate_count == 0
    assert len(accepted) == 2
    assert accepted[0].timestamp_utc != accepted[1].timestamp_utc


def test_utc_z_timestamp_uses_configured_local_wall_time_for_hour_of_week() -> None:
    mapping = DatasetColumnMapping(timestamp="Timestamp", passenger_count="Count", station_id="Station")
    _, accepted, _ = validate(
        "Timestamp,Station,Count\n2025-01-06T00:30:00Z,A,10\n", mapping, timezone_offset_minutes=330
    )
    thresholds = fit_station_aware_thresholds(
        accepted, timezone_offset_minutes=330, min_station_history=1, min_bucket_samples=1
    )
    assert ("A", "", 6) in thresholds.value_buckets  # Monday 06:00 local, not Monday 00:30 UTC.


def test_loader_rejects_malformed_csv_and_row_limit() -> None:
    with pytest.raises(CsvInputError):
        load_csv_text('Date,Hour,Station,Ridership\n2025-08-01,0,"A,1\n', 10)
    with pytest.raises(CsvRowLimitError):
        load_csv_text("A\n1\n2\n", 1)
