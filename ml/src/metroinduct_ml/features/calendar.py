"""Calendar features derived from canonical UTC timestamps and a fixed offset."""

from datetime import datetime, timedelta, timezone


def local_datetime(timestamp_utc: str, timezone_offset_minutes: int) -> datetime:
    """Convert a canonical UTC ISO timestamp to the project's fixed local offset."""
    if type(timezone_offset_minutes) is not int or abs(timezone_offset_minutes) > 14 * 60:
        raise ValueError("timezone_offset_minutes must be a whole-minute UTC offset within 14 hours.")
    try:
        parsed = datetime.fromisoformat(timestamp_utc.replace("Z", "+00:00"))
    except (TypeError, ValueError) as error:
        raise ValueError(f"Invalid canonical timestamp: {timestamp_utc!r}") from error
    if parsed.utcoffset() is None or parsed.utcoffset() != timedelta(0):
        raise ValueError("timestamp_utc must represent a UTC instant (Z or +00:00 offset).")
    return parsed.astimezone(timezone(timedelta(minutes=timezone_offset_minutes)))


def calendar_features(timestamp_utc: str, timezone_offset_minutes: int) -> tuple[int, int, bool, int]:
    """Return (hour, Sunday-zero weekday, weekend flag, month) in local wall time."""
    local = local_datetime(timestamp_utc, timezone_offset_minutes)
    # Python weekday is Monday=0; the TypeScript Date.getUTCDay() convention is Sunday=0.
    day_of_week = (local.weekday() + 1) % 7
    return local.hour, day_of_week, day_of_week in (0, 6), local.month
