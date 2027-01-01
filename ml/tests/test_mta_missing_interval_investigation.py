from datetime import datetime, timedelta, timezone

from metroinduct_ml.evaluation.mta_baseline import MtaObservation, MtaTimezoneMap
from scripts.investigate_mta_missing_intervals import (
    reconstruct_missingness,
    select_representative_runs,
)


UTC = timezone.utc


def _observation(station: str, local: datetime, offset_minutes: int = -300) -> MtaObservation:
    instant = (local - timedelta(minutes=offset_minutes)).replace(tzinfo=UTC)
    return MtaObservation(station, local.isoformat(), local, instant, 10.0)


def test_reconstructs_only_internal_gaps_and_preserves_unknown_slots() -> None:
    # Local 00:00, 03:00, 04:00: only 01:00 and 02:00 are missing.
    locals_by_hour = [datetime(2024, 1, 8, hour) for hour in (0, 1, 2, 3, 4)]
    offsets = {local: -300 for local in locals_by_hour}
    observations = [
        _observation("101", locals_by_hour[0]),
        _observation("101", locals_by_hour[3]),
        _observation("101", locals_by_hour[4]),
    ]
    timezone_map = MtaTimezoneMap(offsets, frozenset(), frozenset())

    report = reconstruct_missingness(observations, timezone_map)

    assert report["expected_slots_within_station_spans"] == 5
    assert report["observed_slots"] == 3
    assert report["missing_intervals"] == 2
    assert report["consecutive_gap_runs"] == 1
    assert report["gap_length_distribution_hours"] == {"2": 1}
    assert report["weekday_weekend_missing_interval_distribution"] == {"WEEKDAY": 2}


def test_spring_forward_missingness_uses_utc_instants_without_inventing_local_0200() -> None:
    local_0100 = datetime(2024, 3, 10, 1)
    local_0300 = datetime(2024, 3, 10, 3)
    utc_0600 = local_0100.replace(tzinfo=UTC) + timedelta(hours=5)
    utc_0700 = local_0300.replace(tzinfo=UTC) + timedelta(hours=4)
    timezone_map = MtaTimezoneMap(
        {local_0100: -300, local_0300: -240},
        frozenset(),
        frozenset({datetime(2024, 3, 10, 2)}),
    )
    observations = [
        MtaObservation("101", local_0100.isoformat(), local_0100, utc_0600, 1.0),
        MtaObservation("101", local_0300.isoformat(), local_0300, utc_0700, 1.0),
    ]

    report = reconstruct_missingness(observations, timezone_map)

    assert report["expected_slots_within_station_spans"] == 2
    assert report["missing_intervals"] == 0
    assert report["consecutive_gap_runs"] == 0


def test_representative_samples_keep_unresolved_status_and_source_interval() -> None:
    runs = [
        {
            "station_complex_id": "101",
            "start_utc": "2024-01-08T06:00:00+00:00",
            "end_utc": "2024-01-08T07:00:00+00:00",
            "start_local": "2024-01-08T01:00:00",
            "end_local": "2024-01-08T02:00:00",
            "length_hours": 2,
            "weekday_weekend": "WEEKDAY",
            "time_of_day": "OVERNIGHT",
            "length_class": "SHORT_1_2_HOURS",
        }
    ]

    samples = select_representative_runs(runs)

    assert len(samples) == 1
    assert samples[0]["station_complex_id"] == "101"
    assert samples[0]["missing_local_timestamp"] == "2024-01-08T01:00:00"
    assert samples[0]["classification"] == "MAPPING_AMBIGUOUS"
    assert samples[0]["confirmed_station_closure"] is False
