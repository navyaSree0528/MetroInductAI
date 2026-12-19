import type { DemandIngestionReport, HistoricalDemandRecord } from '../types';
import { createDemandQualityReport, DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES, prepareDemandFeatures, splitDemandChronologically } from './historicalDemandPipeline';

export interface DatasetSuitabilityCriteria {
  expectedIntervalMinutes: number;
  assumedOperatingHoursPerDay: number;
  timeZoneOffsetMinutes: number;
  minimumPeriodSlotCompletenessPercent: number;
  configuredPeakHours: number[];
  minimumCompleteWeeksForBaseline: number;
  minimumRecordsForBaseline: number;
  minimumCoveragePercentForBaseline: number;
  minimumCompleteWeeksForPrototype: number;
  minimumRecordsForPrototype: number;
  minimumCoveragePercentForPrototype: number;
  maximumInvalidRatePercentForPrototype: number;
  minimumCompleteMonthsForLongTerm: number;
  minimumCoveragePercentForLongTerm: number;
}

/** These are configurable project assessment assumptions, not railway standards. */
export const DEFAULT_DATASET_SUITABILITY_CRITERIA: DatasetSuitabilityCriteria = {
  expectedIntervalMinutes: 60,
  assumedOperatingHoursPerDay: 24,
  timeZoneOffsetMinutes: DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES,
  minimumPeriodSlotCompletenessPercent: 90,
  configuredPeakHours: [7, 8, 9, 10, 17, 18, 19, 20],
  minimumCompleteWeeksForBaseline: 2,
  minimumRecordsForBaseline: 168,
  minimumCoveragePercentForBaseline: 80,
  minimumCompleteWeeksForPrototype: 8,
  minimumRecordsForPrototype: 1000,
  minimumCoveragePercentForPrototype: 90,
  maximumInvalidRatePercentForPrototype: 5,
  minimumCompleteMonthsForLongTerm: 12,
  minimumCoveragePercentForLongTerm: 90,
};

export interface DatasetSeriesProfile {
  stationId: string | null;
  routeId: string | null;
  recordCount: number;
  uniqueTimePeriods: number;
  expectedPeriodsWithinObservedSpan: number;
  missingHours: number;
  missingDays: number;
  coveragePercent: number;
  averageDemand: number;
}

export interface DatasetBaselineEvaluation {
  status: 'EVALUATED' | 'INSUFFICIENT_HISTORY' | 'NO_MATCHING_HISTORY';
  method: 'CHRONOLOGICAL_HOUR_OF_WEEK_MEAN';
  fitRecordCount: number;
  trainRecordCount: number;
  validationRecordCount: number;
  testRecordCount: number;
  testUniqueTimestampCount: number;
  testStationCount: number;
  testSeriesCount: number;
  evaluatedRecordCount: number;
  skippedTestRecordCount: number;
  fitThrough: string | null;
  trainStart: string | null;
  trainEnd: string | null;
  validationStart: string | null;
  validationEnd: string | null;
  testStart: string | null;
  testEnd: string | null;
  mae: number | null;
  rmse: number | null;
  mapePercent: number | null;
  mapeZeroDemandExcluded: number;
  wapePercent: number | null;
  /** Exposed to support auditability and tests; these are naive-baseline results only. */
  predictions: Array<{ recordId: string; timestamp: string; actual: number; predicted: number; trainingSamplesForPattern: number }>;
}

export type DatasetQualityGateStatus = 'BLOCKED' | 'NEEDS_REVIEW' | 'QUALITY_CHECKS_PASSED';

export interface DatasetQualityGate {
  status: DatasetQualityGateStatus;
  minimumCoveragePercent: number;
  coveragePercent: number | null;
  reasons: string[];
  /** Data-quality checks do not establish operational use or train-load compatibility. */
  operationalUseEligible: false;
}

export interface DemandOutlierFinding {
  recordId: string;
  sourceRow: number;
  timestamp: string;
  passengerCount: number;
  stationId?: string;
  routeId?: string;
  reasons: string[];
}

export interface DemandDatasetAnalysis {
  qualityGate: DatasetQualityGate;
  profile: {
    totalRowsRead: number;
    acceptedRecords: number;
    includedRecords: number;
    rejectedRecords: number;
    duplicateRecords: number;
    stationCount: number;
    routeCount: number;
    dateStart: string | null;
    dateEnd: string | null;
    uniqueDates: number;
    uniqueTimePeriods: number;
    medianIntervalMinutes: number | null;
    configuredIntervalMinutes: number;
    consistentIntervalPercent: number | null;
    provenance: string[];
    sources: string[];
    observationsBySeries: DatasetSeriesProfile[];
    demand: { minimum: number | null; maximum: number | null; mean: number | null; median: number | null; standardDeviation: number | null; sumOfRecordedObservations: number | null };
  };
  completeness: {
    overallPercent: number;
    missingHours: number;
    missingDays: number;
    missingTimestampRecords: number;
    missingPassengerCountRecords: number;
    irregularIntervalCount: number;
    duplicateStationPeriodCount: number;
    series: DatasetSeriesProfile[];
    completeWeeks: number;
    completeMonths: number;
  };
  temporal: {
    hourlyAverage: Array<{ hour: number; averageDemand: number; observations: number; stationCount: number }>;
    weekdayAverage: Array<{ dayOfWeek: number; dayName: string; averageDemand: number; observations: number }>;
    weekdayVsWeekend: { weekdayAverage: number | null; weekendAverage: number | null };
    configuredPeakAverage: number | null;
    configuredOffPeakAverage: number | null;
    configuredPeakObservationCount: number;
    configuredOffPeakObservationCount: number;
    dailyTotal: Array<{ date: string; recordedPassengerTotal: number }>;
    monthlyAverage: Array<{ month: string; averageDemand: number; observations: number }>;
    monthlyPatternsAvailable: boolean;
    stationAverage: Array<{ stationId: string; averageDemand: number; observations: number }>;
    observedPeakHours: number[];
    configuredPeakHours: number[];
  };
  outliers: { total: number; findings: DemandOutlierFinding[]; statisticalCount: number; suddenChangeCount: number };
  featureAvailability: Record<string, { available: number; total: number; percent: number }>;
  suitability: {
    status: 'INSUFFICIENT_DATA' | 'EXPLORATORY_ANALYSIS' | 'BASELINE_FORECASTING' | 'PROTOTYPE_ML_TRAINING';
    statusLabel: string;
    thresholdStatusLabel: string;
    longTermForecastingSupported: boolean;
    reasons: string[];
    strengths: string[];
    limitations: string[];
    recommendations: string[];
    criteria: DatasetSuitabilityCriteria;
  };
  baselineEvaluation: DatasetBaselineEvaluation;
  warnings: string[];
}

/** Classifies current data-quality evidence without deleting or rewriting observations. */
export function classifyDatasetQualityGate(input: {
  acceptedRecordCount: number;
  ingestion?: DemandIngestionReport;
  coveragePercent: number | null;
  minimumCoveragePercent: number;
  outlierCount: number;
  suspiciousCount: number;
  irregularIntervalCount: number;
}): DatasetQualityGate {
  const reasons: string[] = [];
  if (!Number.isFinite(input.minimumCoveragePercent) || input.minimumCoveragePercent < 0 || input.minimumCoveragePercent > 100) {
    throw new RangeError('Minimum dataset coverage must be between 0 and 100 percent.');
  }
  if (input.acceptedRecordCount <= 0) {
    reasons.push('No accepted observations are available.');
  }
  if (!input.ingestion) {
    reasons.push('Import validation metadata is unavailable; readiness cannot be established.');
  } else {
    if (input.ingestion.totalRowsRead <= 0 && input.acceptedRecordCount > 0) reasons.push('Import row-count metadata is missing.');
    if (input.ingestion.invalidRecords > 0) reasons.push(`${input.ingestion.invalidRecords} invalid row(s) remain unresolved.`);
    if (input.ingestion.duplicateRecords > 0) reasons.push(`${input.ingestion.duplicateRecords} duplicate row(s) remain unresolved.`);
    if (input.ingestion.totalRowsRead !== input.ingestion.validRecords + input.ingestion.invalidRecords + input.ingestion.duplicateRecords) {
      reasons.push('Import row counts are incomplete or inconsistent.');
    }
  }
  if (input.coveragePercent === null || !Number.isFinite(input.coveragePercent)) {
    reasons.push('Observed-span coverage metadata is unavailable.');
  } else if (input.coveragePercent < input.minimumCoveragePercent) {
    reasons.push(`Observed-span coverage ${input.coveragePercent.toFixed(1)}% is below the configured ${input.minimumCoveragePercent}% project threshold.`);
  }
  if (input.outlierCount > 0) reasons.push(`${input.outlierCount} potential outlier or sudden-change record(s) still need review.`);
  if (input.suspiciousCount > 0) reasons.push(`${input.suspiciousCount} accepted suspicious record(s) still need review.`);
  if (input.irregularIntervalCount > 0) reasons.push(`${input.irregularIntervalCount} irregular time interval(s) were detected.`);

  return {
    status: input.acceptedRecordCount === 0 ? 'BLOCKED' : reasons.length ? 'NEEDS_REVIEW' : 'QUALITY_CHECKS_PASSED',
    minimumCoveragePercent: input.minimumCoveragePercent,
    coveragePercent: input.coveragePercent,
    reasons,
    operationalUseEligible: false,
  };
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HOUR_MS = 60 * 60 * 1000;

function seriesKey(record: Pick<HistoricalDemandRecord, 'stationId' | 'routeId'>): string {
  return `${record.stationId ?? ''}\u0000${record.routeId ?? ''}`;
}

function mean(values: number[]): number | null { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }
function pushMapValue<K extends string | number>(map: Map<K, number[]>, key: K, value: number): void {
  const values = map.get(key) ?? [];
  values.push(value);
  map.set(key, values);
}
function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function weightedMedian(entries: Array<[number, number]>): number | null {
  if (!entries.length) return null;
  const sorted = [...entries].sort((a, b) => a[0] - b[0]);
  const totalWeight = sorted.reduce((sum, [, weight]) => sum + weight, 0);
  let cumulative = 0;
  for (const [value, weight] of sorted) {
    cumulative += weight;
    if (cumulative >= totalWeight / 2) return value;
  }
  return sorted.at(-1)?.[0] ?? null;
}

function localDateAndHour(timestamp: string, offsetMinutes: number): { date: string; hour: number; dayOfWeek: number; month: string } {
  const local = new Date(Date.parse(timestamp) + offsetMinutes * 60_000);
  const date = local.toISOString().slice(0, 10);
  return { date, hour: local.getUTCHours(), dayOfWeek: local.getUTCDay(), month: date.slice(0, 7) };
}

function validateCriteria(criteria: DatasetSuitabilityCriteria): void {
  if (!Number.isInteger(criteria.expectedIntervalMinutes) || criteria.expectedIntervalMinutes < 1 || criteria.expectedIntervalMinutes > 1440) throw new RangeError('Expected interval must be an integer from 1 to 1440 minutes.');
  if (!Number.isInteger(criteria.assumedOperatingHoursPerDay) || criteria.assumedOperatingHoursPerDay < 1 || criteria.assumedOperatingHoursPerDay > 24) throw new RangeError('Assumed operating hours per day must be from 1 to 24.');
  if (!Number.isInteger(criteria.timeZoneOffsetMinutes) || Math.abs(criteria.timeZoneOffsetMinutes) > 840) throw new RangeError('Timezone offset must be whole minutes within 14 hours of UTC.');
  const positive = [criteria.minimumCompleteWeeksForBaseline, criteria.minimumRecordsForBaseline, criteria.minimumCompleteWeeksForPrototype, criteria.minimumRecordsForPrototype, criteria.minimumCompleteMonthsForLongTerm];
  if (positive.some((value) => !Number.isInteger(value) || value < 1)) throw new RangeError('Record and coverage minimums must be positive integers.');
  const percentages = [criteria.minimumCoveragePercentForBaseline, criteria.minimumCoveragePercentForPrototype, criteria.maximumInvalidRatePercentForPrototype, criteria.minimumCoveragePercentForLongTerm, criteria.minimumPeriodSlotCompletenessPercent];
  if (percentages.some((value) => !Number.isFinite(value) || value < 0 || value > 100)) throw new RangeError('Suitability percentage criteria must be from 0 to 100.');
  if (criteria.configuredPeakHours.some((hour) => !Number.isInteger(hour) || hour < 0 || hour > 23)) throw new RangeError('Configured peak hours must be integers from 0 to 23.');
}

function countCompletePeriods(records: HistoricalDemandRecord[], criteria: DatasetSuitabilityCriteria, unit: 'week' | 'month'): number {
  const periodCoverage = new Map<string, Set<number>>();
  const offset = criteria.timeZoneOffsetMinutes;
  for (const record of records) {
    const parts = localDateAndHour(record.timestamp, offset);
    let key: string;
    if (unit === 'month') key = parts.month;
    else {
      const date = new Date(`${parts.date}T00:00:00.000Z`);
      const daysFromMonday = (date.getUTCDay() + 6) % 7;
      date.setUTCDate(date.getUTCDate() - daysFromMonday);
      key = date.toISOString().slice(0, 10);
    }
    const slot = Date.parse(record.timestamp);
    const group = `${seriesKey(record)}\u0000${key}`;
    const slots = periodCoverage.get(group) ?? new Set<number>();
    slots.add(slot);
    periodCoverage.set(group, slots);
  }
  const seriesCountByPeriod = new Map<string, number>();
  const totalSeries = new Set(records.map(seriesKey)).size;
  for (const [group, slots] of periodCoverage) {
    const periodKey = group.slice(group.lastIndexOf('\u0000') + 1);
    const days = unit === 'week' ? 7 : new Date(Date.UTC(Number(periodKey.slice(0, 4)), Number(periodKey.slice(5, 7)), 0)).getUTCDate();
    const expected = days * criteria.assumedOperatingHoursPerDay * 60 / criteria.expectedIntervalMinutes;
    const requiredObserved = Math.ceil(expected * criteria.minimumPeriodSlotCompletenessPercent / 100);
    if (slots.size >= requiredObserved) seriesCountByPeriod.set(periodKey, (seriesCountByPeriod.get(periodKey) ?? 0) + 1);
  }
  // Count only calendar periods that satisfy the configured coverage for every station/route series.
  return [...seriesCountByPeriod.values()].filter((count) => count === totalSeries).length;
}

function buildBaselineEvaluation(records: HistoricalDemandRecord[], criteria: DatasetSuitabilityCriteria): DatasetBaselineEvaluation {
  const empty = (status: DatasetBaselineEvaluation['status']): DatasetBaselineEvaluation => ({
    status, method: 'CHRONOLOGICAL_HOUR_OF_WEEK_MEAN', fitRecordCount: 0, trainRecordCount: 0, validationRecordCount: 0,
    testRecordCount: 0, testUniqueTimestampCount: 0, testStationCount: 0, testSeriesCount: 0, evaluatedRecordCount: 0,
    skippedTestRecordCount: 0, fitThrough: null, trainStart: null, trainEnd: null, validationStart: null, validationEnd: null, testStart: null, testEnd: null,
    mae: null, rmse: null, mapePercent: null, mapeZeroDemandExcluded: 0, wapePercent: null, predictions: [],
  });
  if (records.length < 3) return empty('INSUFFICIENT_HISTORY');
  let split;
  try { split = splitDemandChronologically(records, { train: 0.7, validation: 0.15, test: 0.15 }); }
  catch { return empty('INSUFFICIENT_HISTORY'); }
  const trainRecords = split.train;
  const validationRecords = split.validation;
  const testRecords = split.test;
  const fitRecords = [...trainRecords, ...validationRecords];
  const trainStart = trainRecords[0]?.timestamp ?? null;
  const trainEnd = trainRecords.at(-1)?.timestamp ?? null;
  const validationStart = validationRecords[0]?.timestamp ?? null;
  const validationEnd = validationRecords.at(-1)?.timestamp ?? null;
  const fitThrough = validationEnd ?? trainEnd;
  const testStart = testRecords[0]?.timestamp ?? null;
  if (!fitThrough || !testStart) return empty('INSUFFICIENT_HISTORY');
  const fitFeatures = prepareDemandFeatures(fitRecords, criteria.configuredPeakHours, criteria.timeZoneOffsetMinutes);
  const testFeatures = prepareDemandFeatures(testRecords, criteria.configuredPeakHours, criteria.timeZoneOffsetMinutes);
  const patternValues = new Map<string, number[]>();
  for (const feature of fitFeatures) {
    const key = `${seriesKey(feature)}\u0000${feature.dayOfWeek}-${feature.hour}`;
    const values = patternValues.get(key) ?? [];
    values.push(feature.passengerCount);
    patternValues.set(key, values);
  }
  const predictions = testFeatures.flatMap((target) => {
    const key = `${seriesKey(target)}\u0000${target.dayOfWeek}-${target.hour}`;
    const training = patternValues.get(key);
    const predicted = training ? mean(training) : null;
    return predicted === null ? [] : [{ recordId: target.recordId, timestamp: target.timestamp, actual: target.passengerCount, predicted, trainingSamplesForPattern: training?.length ?? 0 }];
  });
  const splitMetadata = {
    trainRecordCount: trainRecords.length,
    validationRecordCount: validationRecords.length,
    testRecordCount: testRecords.length,
    testUniqueTimestampCount: new Set(testRecords.map((record) => Date.parse(record.timestamp))).size,
    testStationCount: new Set(testRecords.map((record) => record.stationId).filter((stationId): stationId is string => Boolean(stationId))).size,
    testSeriesCount: new Set(testRecords.map(seriesKey)).size,
    trainStart, trainEnd, validationStart, validationEnd,
    testStart, testEnd: testRecords.at(-1)?.timestamp ?? null,
  };
  if (!predictions.length) return {
    ...empty('NO_MATCHING_HISTORY'), ...splitMetadata, fitRecordCount: fitRecords.length,
    skippedTestRecordCount: testRecords.length, fitThrough,
  };
  const errors = predictions.map((prediction) => prediction.predicted - prediction.actual);
  const absoluteErrors = errors.map(Math.abs);
  const mae = mean(absoluteErrors) ?? 0;
  const rmse = Math.sqrt(mean(errors.map((error) => error ** 2)) ?? 0);
  const nonZeroTargets = predictions.filter((prediction) => prediction.actual !== 0);
  const mapePercent = mean(nonZeroTargets.map((prediction) => Math.abs(prediction.predicted - prediction.actual) / Math.abs(prediction.actual) * 100));
  const denominator = predictions.reduce((sum, prediction) => sum + Math.abs(prediction.actual), 0);
  const wapePercent = denominator === 0 ? null : absoluteErrors.reduce((sum, error) => sum + error, 0) / denominator * 100;
  return {
    status: 'EVALUATED', method: 'CHRONOLOGICAL_HOUR_OF_WEEK_MEAN', fitRecordCount: fitRecords.length,
    ...splitMetadata, evaluatedRecordCount: predictions.length,
    skippedTestRecordCount: testRecords.length - predictions.length,
    fitThrough,
    mae, rmse, mapePercent, mapeZeroDemandExcluded: predictions.length - nonZeroTargets.length, wapePercent, predictions,
  };
}

function buildOutlierFindings(records: HistoricalDemandRecord[], qualityOutlierIds: Set<string>, intervalMs: number): DemandOutlierFinding[] {
  const findings = new Map<string, DemandOutlierFinding>();
  const centerDemand = median(records.map((record) => record.passengerCount));
  for (const record of records) {
    if (!qualityOutlierIds.has(record.recordId)) continue;
    findings.set(record.recordId, {
      recordId: record.recordId, sourceRow: record.sourceRow, timestamp: record.timestamp, passengerCount: record.passengerCount,
      ...(record.stationId ? { stationId: record.stationId } : {}), ...(record.routeId ? { routeId: record.routeId } : {}),
      reasons: [record.passengerCount > (centerDemand ?? record.passengerCount)
        ? 'Statistically high demand observation; inspect context before deciding whether it is valid.'
        : 'Statistically low demand observation; inspect context before deciding whether it is valid.'],
    });
  }
  const groups = new Map<string, HistoricalDemandRecord[]>();
  records.forEach((record) => {
    const key = seriesKey(record);
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  });
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const changes: Array<{ record: HistoricalDemandRecord; change: number }> = [];
    for (let index = 1; index < sorted.length; index += 1) {
      const difference = Date.parse(sorted[index].timestamp) - Date.parse(sorted[index - 1].timestamp);
      if (difference === intervalMs) changes.push({ record: sorted[index], change: sorted[index].passengerCount - sorted[index - 1].passengerCount });
    }
    const center = median(changes.map((item) => item.change));
    const deviation = median(changes.map((item) => Math.abs(item.change - (center ?? 0))));
    if (center === null || deviation === null) continue;
    for (const item of changes) {
      const deviationScore = deviation === 0
        ? (item.change === center ? 0 : Number.POSITIVE_INFINITY)
        : Math.abs(item.change - center) / deviation;
      if (deviationScore <= 3.5) continue;
      const finding = findings.get(item.record.recordId) ?? {
        recordId: item.record.recordId, sourceRow: item.record.sourceRow, timestamp: item.record.timestamp,
        passengerCount: item.record.passengerCount,
        ...(item.record.stationId ? { stationId: item.record.stationId } : {}), ...(item.record.routeId ? { routeId: item.record.routeId } : {}), reasons: [],
      };
      finding.reasons.push(item.change > center ? 'Unusually large increase from the preceding hourly observation.' : 'Unusually large decrease from the preceding hourly observation.');
      findings.set(item.record.recordId, finding);
    }
  }
  return [...findings.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export function analyzeDemandDataset(
  records: HistoricalDemandRecord[],
  ingestion?: DemandIngestionReport,
  overrides: Partial<DatasetSuitabilityCriteria> = {},
  precomputedQuality?: ReturnType<typeof createDemandQualityReport>
): DemandDatasetAnalysis {
  const criteria = { ...DEFAULT_DATASET_SUITABILITY_CRITERIA, ...overrides };
  validateCriteria(criteria);
  const ordered = [...records].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const features = prepareDemandFeatures(ordered, criteria.configuredPeakHours, criteria.timeZoneOffsetMinutes);
  const quality = precomputedQuality ?? createDemandQualityReport(ordered, ingestion, criteria.expectedIntervalMinutes);
  const times = ordered.map((record) => Date.parse(record.timestamp));
  const series = new Map<string, HistoricalDemandRecord[]>();
  for (const record of ordered) {
    const key = seriesKey(record);
    const group = series.get(key) ?? [];
    group.push(record);
    series.set(key, group);
  }
  const seriesProfiles: DatasetSeriesProfile[] = [];
  let expectedTotal = 0, observedTotal = 0, missingDays = 0, irregularIntervalCount = 0;
  for (const group of series.values()) {
    const sorted = [...group].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const uniqueTimes = [...new Set(sorted.map((record) => Date.parse(record.timestamp)))].sort((a, b) => a - b);
    const expected = uniqueTimes.length ? Math.floor((uniqueTimes.at(-1)! - uniqueTimes[0]) / (criteria.expectedIntervalMinutes * 60_000)) + 1 : 0;
    const localDates = uniqueTimes.map((time) => localDateAndHour(new Date(time).toISOString(), criteria.timeZoneOffsetMinutes).date);
    const uniqueDates = [...new Set(localDates)].sort();
    if (uniqueDates.length > 1) {
      let date = Date.parse(`${uniqueDates[0]}T00:00:00.000Z`), end = Date.parse(`${uniqueDates.at(-1)}T00:00:00.000Z`);
      const observedDateSet = new Set(uniqueDates);
      while (date <= end) { if (!observedDateSet.has(new Date(date).toISOString().slice(0, 10))) missingDays += 1; date += 24 * HOUR_MS; }
    }
    for (let index = 1; index < uniqueTimes.length; index += 1) {
      const difference = uniqueTimes[index] - uniqueTimes[index - 1];
      if (difference % (criteria.expectedIntervalMinutes * 60_000) !== 0) irregularIntervalCount += 1;
    }
    const first = sorted[0];
    const stationId = first.stationId ?? null, routeId = first.routeId ?? null;
    const observed = uniqueTimes.length;
    const coveragePercent = expected ? observed / expected * 100 : 0;
    expectedTotal += expected; observedTotal += observed;
    seriesProfiles.push({
      stationId, routeId, recordCount: group.length, uniqueTimePeriods: observed,
      expectedPeriodsWithinObservedSpan: expected, missingHours: Math.max(0, expected - observed),
      missingDays: 0, coveragePercent, averageDemand: mean(group.map((record) => record.passengerCount)) ?? 0,
    });
  }
  // Calculate missing days per series for the details table.
  seriesProfiles.forEach((profile) => {
    const group = series.get(`${profile.stationId ?? ''}\u0000${profile.routeId ?? ''}`) ?? [];
    const dates = [...new Set(group.map((record) => localDateAndHour(record.timestamp, criteria.timeZoneOffsetMinutes).date))].sort();
    if (dates.length < 2) return;
    const observed = new Set(dates);
    let day = Date.parse(`${dates[0]}T00:00:00.000Z`), last = Date.parse(`${dates.at(-1)}T00:00:00.000Z`), missing = 0;
    while (day <= last) { if (!observed.has(new Date(day).toISOString().slice(0, 10))) missing += 1; day += 24 * HOUR_MS; }
    profile.missingDays = missing;
  });

  const counts = ordered.map((record) => record.passengerCount);
  const averageDemand = mean(counts), medianDemand = median(counts);
  const standardDeviation = averageDemand === null ? null : Math.sqrt(mean(counts.map((count) => (count - averageDemand) ** 2)) ?? 0);
  const hourlyMap = new Map<number, number[]>(), hourlyStations = new Map<number, Set<string>>(), weekdayMap = new Map<number, number[]>(), dailyMap = new Map<string, number[]>(), monthlyMap = new Map<string, number[]>(), stationMap = new Map<string, number[]>();
  const weekdayValues: number[] = [], weekendValues: number[] = [];
  const configuredPeakValues: number[] = [], configuredOffPeakValues: number[] = [];
  features.forEach((feature) => {
    const local = localDateAndHour(feature.timestamp, criteria.timeZoneOffsetMinutes);
    pushMapValue(hourlyMap, local.hour, feature.passengerCount);
    if (feature.stationId) {
      const stations = hourlyStations.get(local.hour) ?? new Set<string>();
      stations.add(feature.stationId);
      hourlyStations.set(local.hour, stations);
    }
    pushMapValue(weekdayMap, local.dayOfWeek, feature.passengerCount);
    pushMapValue(dailyMap, local.date, feature.passengerCount);
    pushMapValue(monthlyMap, local.month, feature.passengerCount);
    if (feature.stationId) pushMapValue(stationMap, feature.stationId, feature.passengerCount);
    (local.dayOfWeek === 0 || local.dayOfWeek === 6 ? weekendValues : weekdayValues).push(feature.passengerCount);
    (criteria.configuredPeakHours.includes(local.hour) ? configuredPeakValues : configuredOffPeakValues).push(feature.passengerCount);
  });
  const hourlyAverage = [...hourlyMap].map(([hour, values]) => ({ hour, averageDemand: mean(values) ?? 0, observations: values.length, stationCount: hourlyStations.get(hour)?.size ?? 0 })).sort((a, b) => a.hour - b.hour);
  const observedPeakHours = [...hourlyAverage].sort((a, b) => b.averageDemand - a.averageDemand || a.hour - b.hour).slice(0, Math.min(3, hourlyAverage.length)).map((item) => item.hour).sort((a, b) => a - b);
  const weekdayAverage = [...weekdayMap].map(([dayOfWeek, values]) => ({ dayOfWeek, dayName: DAY_NAMES[dayOfWeek], averageDemand: mean(values) ?? 0, observations: values.length })).sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  const dailyTotal = [...dailyMap].map(([date, values]) => ({ date, recordedPassengerTotal: values.reduce((sum, value) => sum + value, 0) })).sort((a, b) => a.date.localeCompare(b.date));
  const monthlyAverage = [...monthlyMap].map(([month, values]) => ({ month, averageDemand: mean(values) ?? 0, observations: values.length })).sort((a, b) => a.month.localeCompare(b.month));
  const stationAverage = [...stationMap].map(([stationId, values]) => ({ stationId, averageDemand: mean(values) ?? 0, observations: values.length })).sort((a, b) => b.averageDemand - a.averageDemand);
  const statisticalOutlierIds = new Set(quality.outlierRecordIds);
  const outlierFindings = buildOutlierFindings(ordered, statisticalOutlierIds, criteria.expectedIntervalMinutes * 60_000);
  const suddenChangeCount = outlierFindings.filter((finding) => finding.reasons.some((reason) => reason.includes('increase') || reason.includes('decrease'))).length;
  const completeWeeks = countCompletePeriods(ordered, criteria, 'week');
  const completeMonths = countCompletePeriods(ordered, criteria, 'month');
  const coverage = expectedTotal ? observedTotal / expectedTotal * 100 : 0;
  const spanDays = times.length ? Math.floor((times.at(-1)! - times[0]) / (24 * HOUR_MS)) + 1 : 0;
  const invalidRecords = ingestion?.invalidRecords ?? 0;
  const totalRows = ingestion?.totalRowsRead ?? records.length;
  const invalidRate = totalRows ? invalidRecords / totalRows * 100 : 0;
  const observedMonths = monthlyAverage.length;
  const qualityGate = classifyDatasetQualityGate({
    acceptedRecordCount: ordered.length,
    ingestion,
    coveragePercent: expectedTotal > 0 ? coverage : null,
    minimumCoveragePercent: criteria.minimumCoveragePercentForBaseline,
    outlierCount: outlierFindings.length,
    suspiciousCount: quality.suspiciousRecordIds.length,
    irregularIntervalCount,
  });
  const prototypeReady = ordered.length >= criteria.minimumRecordsForPrototype && completeWeeks >= criteria.minimumCompleteWeeksForPrototype && coverage >= criteria.minimumCoveragePercentForPrototype && invalidRate <= criteria.maximumInvalidRatePercentForPrototype;
  const baselineReady = ordered.length >= criteria.minimumRecordsForBaseline && completeWeeks >= criteria.minimumCompleteWeeksForBaseline && coverage >= criteria.minimumCoveragePercentForBaseline;
  const longTermReady = completeMonths >= criteria.minimumCompleteMonthsForLongTerm && coverage >= criteria.minimumCoveragePercentForLongTerm;
  const status: DemandDatasetAnalysis['suitability']['status'] = !ordered.length ? 'INSUFFICIENT_DATA' : prototypeReady ? 'PROTOTYPE_ML_TRAINING' : baselineReady ? 'BASELINE_FORECASTING' : 'EXPLORATORY_ANALYSIS';
  const thresholdStatusLabel = status === 'PROTOTYPE_ML_TRAINING' ? 'Configured prototype-training thresholds met' : status === 'BASELINE_FORECASTING' ? 'Configured baseline-analysis thresholds met' : status === 'EXPLORATORY_ANALYSIS' ? 'Exploratory-analysis thresholds only' : 'Insufficient accepted data';
  const statusLabel = qualityGate.status === 'BLOCKED'
    ? 'Not ready: no usable accepted data'
    : qualityGate.status === 'NEEDS_REVIEW'
      ? 'Needs data-quality review; not ready for forecasting use'
      : thresholdStatusLabel;
  const reasons: string[] = ordered.length ? [] : ['No accepted observations are available.'];
  if (ordered.length && !baselineReady) reasons.push(`Baseline threshold not met: need ${criteria.minimumRecordsForBaseline} records, ${criteria.minimumCompleteWeeksForBaseline} complete weeks, and at least ${criteria.minimumCoveragePercentForBaseline}% coverage.`);
  if (baselineReady && !prototypeReady) reasons.push(`Prototype threshold not met: need ${criteria.minimumRecordsForPrototype} records, ${criteria.minimumCompleteWeeksForPrototype} complete weeks, ${criteria.minimumCoveragePercentForPrototype}% coverage, and invalid rate <= ${criteria.maximumInvalidRatePercentForPrototype}%.`);
  if (prototypeReady) reasons.push('Configured record-count, weekly-coverage, completeness, and invalid-rate thresholds are met; this is a data-readiness assessment, not evidence of model accuracy.');
  if (ingestion?.duplicateRecords) reasons.push(`${ingestion.duplicateRecords} duplicate station-period row(s) were detected and excluded from accepted records; review them before model preparation.`);
  if (invalidRecords) reasons.push(`${invalidRecords} invalid row(s) were rejected during import.`);
  if (qualityGate.status !== 'QUALITY_CHECKS_PASSED') reasons.push(...qualityGate.reasons);
  const strengths: string[] = [];
  if (ordered.length) strengths.push('Accepted timestamped passenger observations are available with source provenance.');
  if (new Set(ordered.map((record) => record.stationId).filter(Boolean)).size > 1) strengths.push('Multiple stations are identified, enabling station-level profiles.');
  if (completeWeeks >= 2) strengths.push(`${completeWeeks} calendar week(s) meet the configured completeness assumption.`);
  if (ordered.some((record) => record.isHoliday !== undefined)) strengths.push('Holiday indicators are available for at least some observations.');
  if (ordered.some((record) => record.specialEvent !== undefined)) strengths.push('Special-event indicators are available for at least some observations.');
  const limitations: string[] = [];
  if (spanDays < 56) limitations.push('History covers fewer than eight weeks; repeated weekly behavior is limited.');
  if (coverage < 95) limitations.push(`Observed-span coverage is ${coverage.toFixed(1)}%; gaps can reduce reliable lag-feature coverage.`);
  if (!ordered.some((record) => record.stationId)) limitations.push('Station identifiers are unavailable; station-specific forecasts cannot be assessed.');
  if (!ordered.some((record) => record.routeId)) limitations.push('Route identifiers are unavailable; route-specific forecasts cannot be assessed.');
  if (!ordered.some((record) => record.isHoliday !== undefined)) limitations.push('No holiday calendar feature is present; external holiday data may be needed.');
  if (!ordered.some((record) => record.specialEvent !== undefined)) limitations.push('No special-event annotations are present; event-related changes cannot be attributed.');
  if (observedMonths < 12) limitations.push('Fewer than 12 observed months are available; annual seasonality and long-term stability cannot be assessed.');
  if (outlierFindings.length) limitations.push(`${outlierFindings.length} potential outlier/sudden-change record(s) need human review; no cause is inferred.`);
  limitations.push('A train/test split can reveal baseline behavior only for this dataset period; distribution changes after the test window remain unknown.');
  const recommendations = status === 'INSUFFICIENT_DATA'
    ? ['Import valid timestamped passenger counts before attempting any forecast evaluation.']
    : [
      ...(status === 'EXPLORATORY_ANALYSIS' ? ['Collect more continuous hourly history before relying on repeated weekly patterns.'] : []),
      ...(quality.missingTimePeriods.length ? ['Review missing periods and confirm whether they are expected service closures or data gaps.'] : []),
      ...(outlierFindings.length ? ['Review flagged high, low, and sudden-change records using operational context; retain valid events.'] : []),
      ...(!longTermReady ? ['Collect at least the configured complete-month history before making long-term seasonal claims.'] : []),
      'Keep a final chronological test window untouched when comparing future forecasting models.',
      'Obtain documented holidays, events, and service-hour calendars if those factors should be modeled.',
    ];
  const baselineEvaluation = buildBaselineEvaluation(ordered, criteria);
  const featurePercent = (count: number) => ({ available: count, total: ordered.length, percent: ordered.length ? count / ordered.length * 100 : 0 });
  const lag1 = features.filter((feature) => feature.lag1Demand !== null).length;
  const lag24 = features.filter((feature) => feature.lag24Demand !== null).length;
  const lag168 = features.filter((feature) => feature.lag168Demand !== null).length;
  const provenance = [...new Set(ordered.map((record) => record.dataProvenance))].sort();
  const sources = [...new Set(ordered.map((record) => record.dataSource))].sort();
  const dateValues = features.map((feature) => localDateAndHour(feature.timestamp, criteria.timeZoneOffsetMinutes).date);
  const intervalCounts = new Map<number, number>();
  for (const group of series.values()) {
    const sorted = [...group].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    for (let index = 1; index < sorted.length; index += 1) {
      const minutes = (Date.parse(sorted[index].timestamp) - Date.parse(sorted[index - 1].timestamp)) / 60_000;
      intervalCounts.set(minutes, (intervalCounts.get(minutes) ?? 0) + 1);
    }
  }
  const intervalEntries = [...intervalCounts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const intervalTotal = intervalEntries.reduce((sum, [, count]) => sum + count, 0);
  const consistent = intervalEntries.reduce((sum, [minutes, count]) => sum + (minutes % criteria.expectedIntervalMinutes === 0 ? count : 0), 0);
  const warnings = [
    'Completeness and complete-week/month assessments use the configured interval and assumed operating hours per day; these are project assumptions, not official operating rules.',
    'Daily passenger totals sum recorded observations and do not represent unique individual passengers unless the source data guarantees non-overlapping counts.',
    'Observed and configured peak hours are shown separately; project-configured peak hours are not inferred from official timetable data.',
    ...(observedMonths < 2 ? ['Monthly comparison needs observations in at least two distinct months.'] : []),
  ];
  return {
    qualityGate,
    profile: {
      totalRowsRead: ingestion?.totalRowsRead ?? records.length,
      acceptedRecords: ingestion?.validRecords ?? records.length,
      includedRecords: records.length,
      rejectedRecords: ingestion?.invalidRecords ?? 0,
      duplicateRecords: ingestion?.duplicateRecords ?? 0,
      stationCount: new Set(ordered.map((record) => record.stationId).filter((value): value is string => Boolean(value))).size,
      routeCount: new Set(ordered.map((record) => record.routeId).filter((value): value is string => Boolean(value))).size,
      dateStart: dateValues[0] ?? null, dateEnd: dateValues.at(-1) ?? null,
      uniqueDates: new Set(dateValues).size, uniqueTimePeriods: new Set(ordered.map((record) => record.timestamp)).size,
      medianIntervalMinutes: weightedMedian(intervalEntries),
      configuredIntervalMinutes: criteria.expectedIntervalMinutes,
      consistentIntervalPercent: intervalTotal ? consistent / intervalTotal * 100 : null,
      provenance, sources, observationsBySeries: seriesProfiles,
      demand: {
        minimum: counts.length ? counts.reduce((min, value) => Math.min(min, value), Infinity) : null,
        maximum: counts.length ? counts.reduce((max, value) => Math.max(max, value), -Infinity) : null,
        mean: averageDemand, median: medianDemand, standardDeviation,
        sumOfRecordedObservations: counts.length ? counts.reduce((sum, value) => sum + value, 0) : null,
      },
    },
    completeness: {
      overallPercent: expectedTotal ? observedTotal / expectedTotal * 100 : 0,
      missingHours: seriesProfiles.reduce((sum, item) => sum + item.missingHours, 0),
      missingDays,
      missingTimestampRecords: ingestion?.validationErrors.filter((issue) => issue.code === 'MISSING_REQUIRED_VALUE' && /timestamp|date and hour/i.test(issue.message)).length ?? 0,
      missingPassengerCountRecords: ingestion?.validationErrors.filter((issue) => issue.code === 'MISSING_REQUIRED_VALUE' && /passenger count/i.test(issue.message)).length ?? 0,
      irregularIntervalCount, duplicateStationPeriodCount: ingestion?.duplicateRecords ?? 0,
      series: seriesProfiles, completeWeeks, completeMonths,
    },
    temporal: {
      hourlyAverage, weekdayAverage,
      weekdayVsWeekend: { weekdayAverage: mean(weekdayValues), weekendAverage: mean(weekendValues) },
      configuredPeakAverage: mean(configuredPeakValues), configuredOffPeakAverage: mean(configuredOffPeakValues),
      configuredPeakObservationCount: configuredPeakValues.length, configuredOffPeakObservationCount: configuredOffPeakValues.length,
      dailyTotal,
      monthlyAverage: observedMonths >= 2 ? monthlyAverage : [], monthlyPatternsAvailable: observedMonths >= 2,
      stationAverage, observedPeakHours, configuredPeakHours: [...criteria.configuredPeakHours],
    },
    outliers: { total: outlierFindings.length, findings: outlierFindings, statisticalCount: statisticalOutlierIds.size, suddenChangeCount },
    featureAvailability: {
      timestamp: featurePercent(ordered.length), passengerCount: featurePercent(ordered.length),
      hour: featurePercent(ordered.length), dayOfWeek: featurePercent(ordered.length), weekend: featurePercent(ordered.length),
      station: featurePercent(ordered.filter((record) => Boolean(record.stationId)).length),
      route: featurePercent(ordered.filter((record) => Boolean(record.routeId)).length),
      holiday: featurePercent(ordered.filter((record) => record.isHoliday !== undefined).length),
      specialEvent: featurePercent(ordered.filter((record) => record.specialEvent !== undefined).length),
      lag1: featurePercent(lag1), lag24: featurePercent(lag24), lag168: featurePercent(lag168),
    },
    suitability: {
      status, statusLabel, thresholdStatusLabel, longTermForecastingSupported: longTermReady,
      reasons: [...reasons, ...(longTermReady ? ['The configured complete-month and coverage thresholds for longer-term analysis are met; this still does not establish future stability.'] : [`Long-term threshold not met: need ${criteria.minimumCompleteMonthsForLongTerm} complete months and ${criteria.minimumCoveragePercentForLongTerm}% coverage.`])],
      strengths, limitations, recommendations, criteria,
    },
    baselineEvaluation,
    warnings,
  };
}
