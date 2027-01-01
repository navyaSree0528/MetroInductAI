"""Strictly-past exact-time lag and rolling-window calculations."""

from datetime import datetime, timedelta
from typing import Mapping

from metroinduct_ml.data.contracts import CanonicalDemandRecord

LAG_HOURS = (1, 24, 168)
ROLLING_WINDOW_HOURS = {"rolling_mean_3": 3, "rolling_mean_24": 24}
SeriesKey = tuple[str | None, str | None]


def series_key(record: CanonicalDemandRecord) -> SeriesKey:
    """Match the TS identity: station plus route, with missing values kept distinct as None."""
    return record.station_id, record.route_id


def exact_prior_value(
    history: Mapping[tuple[SeriesKey, datetime], float],
    series: SeriesKey,
    target_instant: datetime,
    hours_before: int,
) -> float | None:
    """Read a value only from the exact requested earlier hourly instant."""
    return history.get((series, target_instant - timedelta(hours=hours_before)))


def lag_and_rolling_features(
    record: CanonicalDemandRecord,
    target_instant: datetime,
    history: Mapping[tuple[SeriesKey, datetime], float],
) -> tuple[float | None, float | None, float | None, float | None, float | None]:
    """Compute exact-time lags and partial means from earlier, same-series records."""
    series = series_key(record)
    lag_1, lag_24, lag_168 = (
        exact_prior_value(history, series, target_instant, hours) for hours in LAG_HOURS
    )

    def rolling_mean(window_hours: int) -> float | None:
        values = [
            value
            for hours in range(1, window_hours + 1)
            if (value := exact_prior_value(history, series, target_instant, hours)) is not None
        ]
        return sum(values) / len(values) if values else None

    return lag_1, lag_24, lag_168, rolling_mean(3), rolling_mean(24)
