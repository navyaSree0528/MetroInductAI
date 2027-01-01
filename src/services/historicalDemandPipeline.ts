import type {
  ChronologicalDemandSplit,
  DemandCleaningDecision,
  DemandCleaningResult,
  DemandColumnMapping,
  DemandFeatureRecord,
  DemandIngestionIssue,
  DemandIngestionOptions,
  DemandIngestionReport,
  DemandQualityReport,
  HistoricalDemandRecord,
} from '../types';

const DEFAULT_MAPPING: DemandColumnMapping = { timestamp: 'timestamp', passengerCount: 'passenger_count' };
const DAY_MS = 24 * 60 * 60 * 1000;
/** Project assumption for source date/hour columns: Bengaluru local time (UTC+05:30). */
export const DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES = 330;

export interface CsvTable { headers: string[]; rows: string[][]; }

/** Small RFC 4180-style parser: supports quoted commas, escaped quotes and newlines. */
export function parseCsvTable(csvText: string): CsvTable {
  const text = csvText.replace(/^\uFEFF/, '');
  if (!text.trim()) return { headers: [], rows: [] };
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted) throw new Error('CSV contains an unterminated quoted field.');
  row.push(field);
  if (row.some((value) => value.length > 0)) rows.push(row);
  if (rows.length === 0) return { headers: [], rows: [] };
  return { headers: rows[0].map((header) => header.trim()), rows: rows.slice(1) };
}

/** Uses the same CSV parser as ingestion so the review UI does not reimplement CSV parsing. */
export function readDemandCsvHeaders(csvText: string): string[] {
  return parseCsvTable(csvText).headers;
}

/** Date-only mapping formats: ISO YYYY-MM-DD and explicit DD-MM-YYYY / DD/MM/YYYY. */
function normalizeMappedDate(raw: string, rejectAmbiguousDateFormats = false): string | null {
  const value = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const dayFirst = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(value);
  if (!iso && !dayFirst) return null;
  const year = Number(iso?.[1] ?? dayFirst?.[3]);
  const month = Number(iso?.[2] ?? dayFirst?.[2]);
  const day = Number(iso?.[3] ?? dayFirst?.[1]);
  if (rejectAmbiguousDateFormats && dayFirst && day <= 12 && month <= 12) return null;
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function strictTimestamp(raw: string, dateRaw?: string, hourRaw?: string, sourceOffset = DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES, rejectAmbiguousDateFormats = false): string | null {
  let value = raw.trim();
  if (!value && dateRaw !== undefined && hourRaw !== undefined) {
    const hour = Number(hourRaw.trim());
    const normalizedDate = normalizeMappedDate(dateRaw, rejectAmbiguousDateFormats);
    if (!normalizedDate || !Number.isInteger(hour) || hour < 0 || hour > 23) return null;
    const localWallClockAsUtc = Date.parse(`${normalizedDate}T${String(hour).padStart(2, '0')}:00:00Z`);
    value = new Date(localWallClockAsUtc - sourceOffset * 60_000).toISOString();
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h = '00', mi = '00', sec = '00', fractionValue = '', zoneValue] = match;
  const year = Number(y), month = Number(mo), day = Number(d), hour = Number(h), minute = Number(mi), second = Number(sec);
  const calendar = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  if (zoneValue === undefined) {
    const wallClockEpoch = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${sec}${fractionValue ? `.${fractionValue}` : ''}Z`);
    return Number.isFinite(wallClockEpoch) ? new Date(wallClockEpoch - sourceOffset * 60_000).toISOString() : null;
  }
  const zone = zoneValue;
  const normalizedZone = zone === 'Z' ? 'Z' : zone.includes(':') ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const normalizedInput = `${y}-${mo}-${d}T${h}:${mi}:${sec}${normalizedZone}`;
  const parsed = Date.parse(normalizedInput);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function isTimestampAligned(rawTimestamp: string, dateRaw: string | undefined, hourRaw: string | undefined, intervalMinutes: number): boolean {
  const normalizedDate = dateRaw === undefined ? null : normalizeMappedDate(dateRaw);
  const timestamp = rawTimestamp.trim() || (normalizedDate !== null && hourRaw !== undefined ? `${normalizedDate}T${String(Number(hourRaw.trim())).padStart(2, '0')}:00:00` : '');
  const match = /^\d{4}-\d{2}-\d{2}(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(timestamp);
  if (!match) return false;
  const hour = Number(match[1] ?? '00'), minute = Number(match[2] ?? '00'), second = Number(match[3] ?? '00');
  const fraction = match[4] ?? '';
  return second === 0 && (!fraction || /^0+$/.test(fraction)) && (hour * 60 + minute) % intervalMinutes === 0;
}

function parseOptionalBoolean(value: string | undefined): boolean | undefined | null {
  if (value === undefined || value.trim() === '') return undefined;
  const normalized = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n'].includes(normalized)) return false;
  return null;
}

function seriesKey(record: Pick<HistoricalDemandRecord, 'stationId' | 'routeId'>): string {
  return `${record.stationId ?? ''}\u0000${record.routeId ?? ''}`;
}

export function ingestHistoricalDemandCsv(csvText: string, options: DemandIngestionOptions = {}): DemandIngestionReport {
  let table: CsvTable;
  try {
    table = parseCsvTable(csvText);
  } catch (error) {
    const estimatedRows = Math.max(0, csvText.split(/\r\n|\n|\r/).filter((line) => line.trim()).length - 1);
    const issue: DemandIngestionIssue = { row: null, code: 'MALFORMED_ROW', message: error instanceof Error ? error.message : 'CSV could not be parsed.' };
    return { totalRowsRead: estimatedRows, validRecords: 0, invalidRecords: estimatedRows, duplicateRecords: 0, missingRequiredValues: 0, missingRequiredValuesByField: {}, acceptedRecords: [], rejectedRecords: [], duplicateDetails: [], validationErrors: [issue], warnings: ['CSV syntax prevented row-level parsing; no records were accepted.'] };
  }
  const mapping: DemandColumnMapping = { ...DEFAULT_MAPPING, ...options.columnMapping };
  const intervalMinutes = options.intervalMinutes ?? 60;
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440) throw new RangeError('intervalMinutes must be an integer from 1 through 1440.');
  const sourceTimeZoneOffsetMinutes = options.sourceTimeZoneOffsetMinutes ?? DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES;
  if (!Number.isInteger(sourceTimeZoneOffsetMinutes) || Math.abs(sourceTimeZoneOffsetMinutes) > 14 * 60) throw new RangeError('sourceTimeZoneOffsetMinutes must be whole minutes within 14 hours of UTC.');
  const validationErrors: DemandIngestionIssue[] = [];
  const rejectedRecords: DemandIngestionReport['rejectedRecords'] = [];
  const duplicateDetails: DemandIngestionReport['duplicateDetails'] = [];
  const acceptedRecords: HistoricalDemandRecord[] = [];
  const warnings: string[] = [];
  const missingRequiredValuesByField: Record<string, number> = {};
  if (table.headers.length === 0) {
    return { totalRowsRead: 0, validRecords: 0, invalidRecords: 0, duplicateRecords: 0, missingRequiredValues: 0, missingRequiredValuesByField, acceptedRecords, rejectedRecords, duplicateDetails, validationErrors, warnings: ['The CSV file is empty or contains only blank lines.'] };
  }
  if (table.rows.length === 0) warnings.push('The file contains headers but no data rows.');
  const headerIndex = new Map(table.headers.map((header, index) => [header, index]));
  const timestampAvailable = mapping.timestamp && headerIndex.has(mapping.timestamp);
  const dateHourAvailable = Boolean(mapping.date && mapping.hour && headerIndex.has(mapping.date) && headerIndex.has(mapping.hour));
  const missingColumns = [mapping.passengerCount && !headerIndex.has(mapping.passengerCount) ? mapping.passengerCount : null,
    !timestampAvailable && !dateHourAvailable ? (mapping.timestamp ?? 'timestamp or date + hour') : null,
    ...(options.duplicateIdentityColumns ?? []).filter((column) => !headerIndex.has(column))].filter((value): value is string => Boolean(value));
  if (missingColumns.length) {
    for (const field of missingColumns) validationErrors.push({ row: null, code: 'MISSING_REQUIRED_COLUMN', field, message: `Required CSV column "${field}" was not found.` });
    return { totalRowsRead: table.rows.length, validRecords: 0, invalidRecords: table.rows.length, duplicateRecords: 0, missingRequiredValues: 0, missingRequiredValuesByField, acceptedRecords, rejectedRecords: table.rows.map((values, index) => ({ row: index + 2, values: Object.fromEntries(table.headers.map((header, col) => [header, values[col] ?? ''])), issues: validationErrors })), duplicateDetails, validationErrors, warnings };
  }
  if (table.headers.some((header) => !header)) warnings.push('One or more headers are blank; those columns cannot be mapped.');
  if (new Set(table.headers).size !== table.headers.length) warnings.push('Duplicate header names exist; the first matching column is used.');
  const duplicateFirstRows = new Map<string, number>();
  let missingRequiredValues = 0;
  let invalidRecords = 0;
  const getValue = (values: string[], name?: string): string | undefined => name === undefined ? undefined : values[headerIndex.get(name) ?? -1];

  table.rows.forEach((values, index) => {
    const rowNumber = index + 2;
    const rowValues = Object.fromEntries(table.headers.map((header, col) => [header, values[col] ?? '']));
    const issues: DemandIngestionIssue[] = [];
    if (values.length !== table.headers.length) issues.push({ row: rowNumber, code: 'MALFORMED_ROW', message: `Expected ${table.headers.length} columns but found ${values.length}.` });
    const rawTimestamp = getValue(values, mapping.timestamp) ?? '';
    const timestamp = strictTimestamp(rawTimestamp, getValue(values, mapping.date), getValue(values, mapping.hour), sourceTimeZoneOffsetMinutes, options.rejectAmbiguousDateFormats);
    if (!timestamp) {
      const dateAndHourProvided = Boolean(getValue(values, mapping.date)?.trim() && getValue(values, mapping.hour)?.trim());
      const isMissing = !rawTimestamp.trim() && !dateAndHourProvided;
      issues.push({ row: rowNumber, code: isMissing ? 'MISSING_REQUIRED_VALUE' : 'INVALID_TIMESTAMP', field: mapping.timestamp ?? 'date/hour', message: isMissing ? 'A timestamp/date and hour value is required.' : 'Timestamp is invalid or uses an unsupported format.' });
    }
    else if (!isTimestampAligned(rawTimestamp, getValue(values, mapping.date), getValue(values, mapping.hour), intervalMinutes)) issues.push({ row: rowNumber, code: 'UNEXPECTED_INTERVAL', field: mapping.timestamp ?? 'date/hour', message: `Timestamp does not align to a ${intervalMinutes}-minute local interval.` });
    const rawCount = getValue(values, mapping.passengerCount) ?? '';
    const trimmedCount = rawCount.trim();
    const passengerCount = trimmedCount === '' ? NaN : Number(trimmedCount);
    if (trimmedCount === '') issues.push({ row: rowNumber, code: 'MISSING_REQUIRED_VALUE', field: mapping.passengerCount, message: 'Passenger count is required.' });
    else if (!Number.isFinite(passengerCount)) issues.push({ row: rowNumber, code: 'INVALID_PASSENGER_COUNT', field: mapping.passengerCount, message: 'Passenger count must be numeric and finite.' });
    else if (passengerCount < 0) issues.push({ row: rowNumber, code: 'NEGATIVE_PASSENGER_COUNT', field: mapping.passengerCount, message: 'Passenger count cannot be negative.' });
    const holiday = parseOptionalBoolean(getValue(values, mapping.isHoliday));
    const specialEvent = parseOptionalBoolean(getValue(values, mapping.specialEvent));
    if (holiday === null) issues.push({ row: rowNumber, code: 'INVALID_BOOLEAN', field: mapping.isHoliday, message: 'Holiday value must be true/false, yes/no, or 1/0.' });
    if (specialEvent === null) issues.push({ row: rowNumber, code: 'INVALID_BOOLEAN', field: mapping.specialEvent, message: 'Special-event value must be true/false, yes/no, or 1/0.' });
    if (issues.length) {
      invalidRecords += 1;
      const missingIssues = issues.filter((issue) => issue.code === 'MISSING_REQUIRED_VALUE');
      if (missingIssues.length) missingRequiredValues += 1;
      missingIssues.forEach((issue) => { const field = issue.field ?? 'unknown'; missingRequiredValuesByField[field] = (missingRequiredValuesByField[field] ?? 0) + 1; });
      validationErrors.push(...issues);
      rejectedRecords.push({ row: rowNumber, values: rowValues, issues });
      return;
    }
    const stationId = getValue(values, mapping.stationId)?.trim() || undefined;
    const routeId = getValue(values, mapping.routeId)?.trim() || undefined;
    const additionalIdentity = (options.duplicateIdentityColumns ?? []).map((column) => getValue(values, column)?.trim() ?? '');
    const key = JSON.stringify([seriesKey({ stationId, routeId }), timestamp, ...additionalIdentity]);
    const firstRow = duplicateFirstRows.get(key);
    if (firstRow !== undefined) {
      duplicateDetails.push({ row: rowNumber, duplicateOfRow: firstRow, key, values: rowValues });
      validationErrors.push({ row: rowNumber, code: 'DUPLICATE_RECORD', message: `This time period duplicates row ${firstRow} for the same station/route.`, values: rowValues });
      return;
    }
    duplicateFirstRows.set(key, rowNumber);
    if (!timestamp || !Number.isFinite(passengerCount)) return;
    const threshold = options.unusuallyHighDemandThreshold;
    const suspicious = threshold !== undefined && passengerCount > threshold;
    acceptedRecords.push({
      recordId: getValue(values, mapping.recordId)?.trim() || `csv-row-${rowNumber}`,
      timestamp,
      passengerCount,
      ...(stationId ? { stationId } : {}), ...(routeId ? { routeId } : {}),
      dataSource: getValue(values, mapping.dataSource)?.trim() || options.sourceName || 'UNSPECIFIED',
      dataProvenance: 'IMPORTED',
      dataQualityStatus: suspicious ? 'SUSPICIOUS' : 'VALID',
      ...(typeof holiday === 'boolean' ? { isHoliday: holiday } : {}), ...(typeof specialEvent === 'boolean' ? { specialEvent } : {}),
      sourceRow: rowNumber,
      rawValues: rowValues,
    });
  });
  if (options.unusuallyHighDemandThreshold === undefined) warnings.push('No unusually-high-demand threshold was configured; statistical outliers are assessed in the quality report instead.');
  return { totalRowsRead: table.rows.length, validRecords: acceptedRecords.length, invalidRecords, duplicateRecords: duplicateDetails.length, missingRequiredValues, missingRequiredValuesByField, acceptedRecords, rejectedRecords, duplicateDetails, validationErrors, warnings };
}

/** Apply explicit user decisions to copies; never mutates the imported/raw records. */
export function applyDemandCleaningDecisions(records: HistoricalDemandRecord[], decisions: DemandCleaningDecision[]): DemandCleaningResult {
  const byId = new Map<string, DemandCleaningDecision>();
  decisions.forEach((decision) => {
    if (byId.has(decision.recordId)) throw new Error(`More than one cleaning decision was provided for ${decision.recordId}.`);
    byId.set(decision.recordId, decision);
  });
  const knownIds = new Set(records.map((record) => record.recordId));
  for (const id of byId.keys()) if (!knownIds.has(id)) throw new Error(`Cleaning decision refers to unknown record ${id}.`);
  const output: HistoricalDemandRecord[] = [];
  const excluded: HistoricalDemandRecord[] = [];
  for (const record of records) {
    const decision = byId.get(record.recordId);
    if (!decision || decision.action === 'RETAIN') { output.push({ ...record, rawValues: { ...record.rawValues } }); continue; }
    if (decision.action === 'EXCLUDE') { excluded.push({ ...record, rawValues: { ...record.rawValues } }); continue; }
    const timestamp = decision.correctedTimestamp ? strictTimestamp(decision.correctedTimestamp) : record.timestamp;
    const count = decision.correctedPassengerCount ?? record.passengerCount;
    if (!timestamp || !Number.isFinite(count) || count < 0) throw new RangeError(`Correction for ${record.recordId} must contain a valid timestamp and non-negative passenger count.`);
    output.push({ ...record, timestamp, passengerCount: count, dataQualityStatus: 'CORRECTED', rawValues: { ...record.rawValues } });
  }
  return { records: output, excludedRecords: excluded, decisionsApplied: decisions.map((decision) => ({ ...decision })) };
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function quartile(sorted: number[], fraction: number): number {
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position), upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

export function createDemandQualityReport(
  records: HistoricalDemandRecord[],
  ingestion?: Pick<DemandIngestionReport, 'invalidRecords' | 'duplicateRecords' | 'totalRowsRead' | 'missingRequiredValuesByField'>,
  expectedIntervalMinutes = 60
): DemandQualityReport {
  if (!Number.isInteger(expectedIntervalMinutes) || expectedIntervalMinutes < 1) throw new RangeError('Expected interval must be a positive integer.');
  const sorted = [...records].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const counts = sorted.map((record) => record.passengerCount);
  const values = [...counts].sort((a, b) => a - b);
  const medianCount = median(values);
  const iqr = values.length ? quartile(values, 0.75) - quartile(values, 0.25) : 0;
  const lowFence = values.length ? quartile(values, 0.25) - 1.5 * iqr : -Infinity;
  const highFence = values.length ? quartile(values, 0.75) + 1.5 * iqr : Infinity;
  const medianAbsoluteDeviation = medianCount === null ? 0 : median(values.map((value) => Math.abs(value - medianCount))) ?? 0;
  const outlierRecordIds = sorted.filter((record) => {
    const isIqrOutlier = record.passengerCount < lowFence || record.passengerCount > highFence;
    const isRobustOutlier = medianCount !== null && medianAbsoluteDeviation > 0 && Math.abs(record.passengerCount - medianCount) / medianAbsoluteDeviation > 3.5;
    return isIqrOutlier || isRobustOutlier;
  }).map((record) => record.recordId);
  const groups = new Map<string, number[]>();
  sorted.forEach((record) => {
    const key = seriesKey(record);
    const group = groups.get(key) ?? [];
    group.push(Date.parse(record.timestamp));
    groups.set(key, group);
  });
  const missingTimePeriods: string[] = [];
  for (const group of groups.values()) {
    const instants = group.sort((a, b) => a - b);
    const observedInstants = new Set(instants);
    for (let current = instants[0] + expectedIntervalMinutes * 60_000; current < instants[instants.length - 1]; current += expectedIntervalMinutes * 60_000) {
      if (!observedInstants.has(current)) missingTimePeriods.push(new Date(current).toISOString());
      if (missingTimePeriods.length >= 5000) break;
    }
    if (missingTimePeriods.length >= 5000) break;
  }
  const warnings: string[] = [];
  if (records.length < 168) warnings.push('Fewer than 168 hourly records are available; weekly patterns and lag features will be sparse, and this is not enough to establish model quality.');
  if (records.length < 24 * 30) warnings.push('Less than 30 days of hourly history is available; model training should wait for more representative data.');
  if (missingTimePeriods.length) warnings.push(`${missingTimePeriods.length}${missingTimePeriods.length === 5000 ? '+' : ''} expected time period(s) are missing.`);
  const totalRows = ingestion?.totalRowsRead ?? records.length;
  const completenessPercent = totalRows === 0 ? 0 : Math.round((records.length / totalRows) * 10000) / 100;
  return {
    recordCount: records.length,
    dateCoverage: { start: sorted[0]?.timestamp ?? null, end: sorted.at(-1)?.timestamp ?? null },
    missingValues: ingestion?.missingRequiredValuesByField ?? {},
    duplicateRecords: ingestion?.duplicateRecords ?? 0,
    invalidRecords: ingestion?.invalidRecords ?? 0,
    missingTimePeriods,
    demandStatistics: { minimum: values[0] ?? null, maximum: values.at(-1) ?? null, mean: counts.length ? counts.reduce((sum, count) => sum + count, 0) / counts.length : null, median: medianCount },
    outlierRecordIds,
    suspiciousRecordIds: sorted.filter((record) => record.dataQualityStatus === 'SUSPICIOUS').map((record) => record.recordId),
    completenessPercent,
    warnings,
  };
}

function isoHour(record: HistoricalDemandRecord): number { return Date.parse(record.timestamp); }
function seriesTimestampKey(record: HistoricalDemandRecord, timestamp: number): string { return `${seriesKey(record)}\u0000${timestamp}`; }

/** Lag and rolling features look strictly backward; they never read the current target or future rows. */
export function prepareDemandFeatures(
  records: HistoricalDemandRecord[],
  peakHours: number[] = [7, 8, 9, 10, 17, 18, 19, 20],
  timeZoneOffsetMinutes = 330
): DemandFeatureRecord[] {
  if (peakHours.some((hour) => !Number.isInteger(hour) || hour < 0 || hour > 23)) throw new RangeError('Peak hours must be integers from 0 through 23.');
  if (!Number.isInteger(timeZoneOffsetMinutes) || Math.abs(timeZoneOffsetMinutes) > 14 * 60) throw new RangeError('Time-zone offset must be whole minutes within 14 hours of UTC.');
  const ordered = [...records].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.recordId.localeCompare(b.recordId));
  const bySeriesAndTime = new Map<string, HistoricalDemandRecord>();
  ordered.forEach((record) => bySeriesAndTime.set(seriesTimestampKey(record, isoHour(record)), record));
  return ordered.map((record) => {
    const timestamp = Date.parse(record.timestamp);
    const time = new Date(timestamp + timeZoneOffsetMinutes * 60_000);
    const prior = (hours: number) => bySeriesAndTime.get(seriesTimestampKey(record, timestamp - hours * 60 * 60 * 1000))?.passengerCount ?? null;
    const priorWindow = (hours: number) => {
      const values: number[] = [];
      for (let offset = 1; offset <= hours; offset += 1) {
        const value = prior(offset);
        if (value !== null) values.push(value);
      }
      return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    };
    return {
      ...record,
      hour: time.getUTCHours(), dayOfWeek: time.getUTCDay(), dayOfMonth: time.getUTCDate(), month: time.getUTCMonth() + 1,
      isWeekend: time.getUTCDay() === 0 || time.getUTCDay() === 6,
      isPeakPeriod: peakHours.includes(time.getUTCHours()),
      isHoliday: record.isHoliday ?? null,
      specialEvent: record.specialEvent ?? null,
      lag1Demand: prior(1), lag24Demand: prior(24), lag168Demand: prior(168),
      rollingMean3h: priorWindow(3), rollingMean24h: priorWindow(24),
    };
  });
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function exportValidatedHistoricalCsv(records: HistoricalDemandRecord[]): string {
  const columns: Array<[string, keyof HistoricalDemandRecord]> = [
    ['record_id', 'recordId'], ['timestamp', 'timestamp'], ['passenger_count', 'passengerCount'],
    ['station_id', 'stationId'], ['route_id', 'routeId'], ['data_source', 'dataSource'],
    ['data_provenance', 'dataProvenance'], ['data_quality_status', 'dataQualityStatus'],
    ['is_holiday', 'isHoliday'], ['special_event', 'specialEvent'], ['source_row', 'sourceRow'],
  ];
  const ordered = [...records].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.recordId.localeCompare(b.recordId));
  return [columns.map(([name]) => name).join(','), ...ordered.map((record) => columns.map(([, key]) => csvCell(record[key])).join(','))].join('\r\n');
}

export function exportTrainingReadyCsv(records: DemandFeatureRecord[]): string {
  const columns: (keyof DemandFeatureRecord)[] = [
    'recordId', 'timestamp', 'stationId', 'routeId', 'passengerCount', 'hour', 'dayOfWeek', 'dayOfMonth', 'month',
    'isWeekend', 'isPeakPeriod', 'isHoliday', 'specialEvent', 'lag1Demand', 'lag24Demand', 'lag168Demand',
    'rollingMean3h', 'rollingMean24h', 'dataSource', 'dataQualityStatus', 'dataProvenance',
  ];
  const ordered = [...records].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.recordId.localeCompare(b.recordId));
  return [columns.join(','), ...ordered.map((record) => columns.map((column) => csvCell(record[column])).join(','))].join('\r\n');
}

export function splitDemandChronologically<T extends { timestamp: string }>(
  records: T[], fractions: { train?: number; validation?: number; test?: number } = {}
): ChronologicalDemandSplit<T> {
  const trainFraction = fractions.train ?? 0.7, validationFraction = fractions.validation ?? 0.15, testFraction = fractions.test ?? 0.15;
  if ([trainFraction, validationFraction, testFraction].some((value) => !Number.isFinite(value) || value <= 0) || Math.abs(trainFraction + validationFraction + testFraction - 1) > 1e-9) {
    throw new RangeError('Train, validation, and test fractions must be positive and sum to 1.');
  }
  const ordered = [...records].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp) || a.timestamp.localeCompare(b.timestamp));
  if (ordered.some((record) => !Number.isFinite(Date.parse(record.timestamp)))) throw new RangeError('All split records must have valid timestamps.');
  const groups = new Map<number, T[]>();
  for (const record of ordered) {
    const instant = Date.parse(record.timestamp);
    const group = groups.get(instant) ?? [];
    group.push(record);
    groups.set(instant, group);
  }
  const periods = [...groups.entries()];
  if (periods.length < 3) throw new RangeError('At least three unique timestamps are required for chronological train/validation/test splits.');
  const trainEndIndex = Math.max(1, Math.floor(periods.length * trainFraction));
  const validationEndIndex = Math.max(trainEndIndex + 1, Math.floor(periods.length * (trainFraction + validationFraction)));
  if (validationEndIndex >= periods.length) throw new RangeError('Fractions leave no unique timestamps for validation or test.');
  const flatten = (selected: Array<[number, T[]]>): T[] => selected.flatMap(([, group]) => group);
  const trainPeriods = periods.slice(0, trainEndIndex), validationPeriods = periods.slice(trainEndIndex, validationEndIndex), testPeriods = periods.slice(validationEndIndex);
  const train = flatten(trainPeriods), validation = flatten(validationPeriods), test = flatten(testPeriods);
  const boundary = (selected: Array<[number, T[]]>): string | null => {
    const instant = selected.at(-1)?.[0];
    return instant === undefined ? null : new Date(instant).toISOString();
  };
  return { train, validation, test, boundaries: { trainEnd: boundary(trainPeriods), validationEnd: boundary(validationPeriods), testEnd: boundary(testPeriods) } };
}
