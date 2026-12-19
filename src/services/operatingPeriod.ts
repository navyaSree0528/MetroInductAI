import type { OperatingPeriod } from '../types';

/** Central synthetic calendar assumptions for the demo service day. */
export const DEMO_OPERATING_DATE = '2026-12-01';
export const DEMO_TIME_ZONE = 'Asia/Kolkata';
export const DEMO_UTC_OFFSET_MINUTES = 330;

export interface OperatingCalendarConfig {
  timeZone: string;
  /** Fixed offset is used for the current demo zone. IANA DST zones need a zone-aware adapter. */
  utcOffsetMinutes: number;
}

export const DEFAULT_OPERATING_CALENDAR: OperatingCalendarConfig = {
  timeZone: DEMO_TIME_ZONE,
  utcOffsetMinutes: DEMO_UTC_OFFSET_MINUTES,
};

/**
 * Builds an hour-long local operating period and stores it as UTC instants.
 * Period boundaries are [start, end): the first instant is included and the
 * next period's first instant is excluded from this one.
 */
export function createHourlyOperatingPeriod(
  hour: number,
  operatingDate = DEMO_OPERATING_DATE,
  calendar: OperatingCalendarConfig = DEFAULT_OPERATING_CALENDAR
): OperatingPeriod {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new RangeError('Operating hour must be an integer from 0 through 23.');
  }

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(operatingDate);
  if (!dateMatch) throw new RangeError('Operating date must use YYYY-MM-DD format.');
  const [, yearText, monthText, dayText] = dateMatch;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const localDateCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    localDateCheck.getUTCFullYear() !== year ||
    localDateCheck.getUTCMonth() !== month - 1 ||
    localDateCheck.getUTCDate() !== day
  ) {
    throw new RangeError('Operating date is not a valid calendar date.');
  }
  if (!Number.isInteger(calendar.utcOffsetMinutes) || Math.abs(calendar.utcOffsetMinutes) > 14 * 60) {
    throw new RangeError('UTC offset must be a whole number within ±14 hours.');
  }

  const localStartAsUtc = Date.UTC(year, month - 1, day, hour);
  const start = new Date(localStartAsUtc - calendar.utcOffsetMinutes * 60_000);
  const end = new Date(start.getTime() + 60 * 60_000);
  return {
    operatingDate,
    hour,
    timeZone: calendar.timeZone,
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

/** Kept as a named wrapper for the existing demo allocator and tests. */
export function getDemoOperatingPeriod(hour: number, operatingDate = DEMO_OPERATING_DATE): OperatingPeriod {
  return createHourlyOperatingPeriod(hour, operatingDate);
}

export function addOperatingDays(operatingDate: string, days: number): string {
  if (!Number.isInteger(days)) throw new RangeError('Operating day increment must be an integer.');
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(operatingDate);
  if (!match) throw new RangeError('Operating date must use YYYY-MM-DD format.');
  const [, yearText, monthText, dayText] = match;
  const date = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
  if (
    date.getUTCFullYear() !== Number(yearText) ||
    date.getUTCMonth() !== Number(monthText) - 1 ||
    date.getUTCDate() !== Number(dayText)
  ) throw new RangeError('Operating date is not a valid calendar date.');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
