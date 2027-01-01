import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeDemandDataset, classifyDatasetQualityGate, DEFAULT_DATASET_SUITABILITY_CRITERIA } from './demandDatasetAnalysis';
import { createDemandQualityReport, ingestHistoricalDemandCsv, prepareDemandFeatures, splitDemandChronologically } from './historicalDemandPipeline';
import type { DemandIngestionReport, HistoricalDemandRecord } from '../types';

function makeRecords(start: string, count: number, value: (index: number) => number = (index) => 100 + index % 24, stationId = 'Central'): HistoricalDemandRecord[] {
  const startTime = Date.parse(start);
  return Array.from({ length: count }, (_, index) => ({
    recordId: `${stationId}-${index}`, timestamp: new Date(startTime + index * 60 * 60_000).toISOString(), passengerCount: value(index),
    stationId, routeId: 'Blue', dataSource: 'imported-file.csv', dataProvenance: 'IMPORTED', dataQualityStatus: 'VALID',
    sourceRow: index + 2, rawValues: {},
  }));
}

function ingestion(overrides: Partial<DemandIngestionReport> = {}): DemandIngestionReport {
  return {
    totalRowsRead: 0, validRecords: 0, invalidRecords: 0, duplicateRecords: 0, missingRequiredValues: 0,
    missingRequiredValuesByField: {}, acceptedRecords: [], rejectedRecords: [], duplicateDetails: [], validationErrors: [], warnings: [],
    ...overrides,
  };
}

const utcCriteria = { timeZoneOffsetMinutes: 0 };

test('empty datasets produce a safe insufficient-data profile', () => {
  const result = analyzeDemandDataset([], ingestion(), utcCriteria);
  assert.equal(result.profile.acceptedRecords, 0);
  assert.equal(result.profile.demand.mean, null);
  assert.equal(result.completeness.overallPercent, 0);
  assert.equal(result.suitability.status, 'INSUFFICIENT_DATA');
  assert.equal(result.baselineEvaluation.status, 'INSUFFICIENT_HISTORY');
  assert.equal(result.qualityGate.status, 'BLOCKED');
  assert.equal(result.qualityGate.operationalUseEligible, false);
});

test('quality gate passes only with known clean import metadata and sufficient coverage', () => {
  const gate = classifyDatasetQualityGate({
    acceptedRecordCount: 240,
    ingestion: ingestion({ totalRowsRead: 240, validRecords: 240 }),
    coveragePercent: 100,
    minimumCoveragePercent: 80,
    outlierCount: 0,
    suspiciousCount: 0,
    irregularIntervalCount: 0,
  });
  assert.equal(gate.status, 'QUALITY_CHECKS_PASSED');
  assert.equal(gate.operationalUseEligible, false);
  assert.deepEqual(gate.reasons, []);
});

test('quality gate blocks unknown, incomplete, low-coverage, or unresolved evidence', () => {
  const base = {
    acceptedRecordCount: 240,
    ingestion: ingestion({ totalRowsRead: 240, validRecords: 240 }),
    coveragePercent: 100,
    minimumCoveragePercent: 80,
    outlierCount: 0,
    suspiciousCount: 0,
    irregularIntervalCount: 0,
  };
  assert.equal(classifyDatasetQualityGate({ ...base, ingestion: undefined }).status, 'NEEDS_REVIEW');
  assert.equal(classifyDatasetQualityGate({ ...base, coveragePercent: null }).status, 'NEEDS_REVIEW');
  assert.equal(classifyDatasetQualityGate({ ...base, coveragePercent: 79.9 }).status, 'NEEDS_REVIEW');
  assert.equal(classifyDatasetQualityGate({ ...base, outlierCount: 1 }).status, 'NEEDS_REVIEW');
  assert.equal(classifyDatasetQualityGate({ ...base, suspiciousCount: 1 }).status, 'NEEDS_REVIEW');
  assert.equal(classifyDatasetQualityGate({ ...base, irregularIntervalCount: 1 }).status, 'NEEDS_REVIEW');
  assert.equal(classifyDatasetQualityGate({ ...base, ingestion: ingestion({ totalRowsRead: 240, validRecords: 239, invalidRecords: 1 }) }).status, 'NEEDS_REVIEW');
  assert.equal(classifyDatasetQualityGate({ ...base, ingestion: ingestion({ totalRowsRead: 240, validRecords: 239, duplicateRecords: 1 }) }).status, 'NEEDS_REVIEW');
});

test('quality gate validation does not erase threshold or baseline evaluation results', () => {
  const records = makeRecords('2026-01-05T00:00:00Z', 14 * 24, () => 100);
  const result = analyzeDemandDataset(records, ingestion({ totalRowsRead: records.length, validRecords: records.length }), {
    ...utcCriteria,
    minimumRecordsForBaseline: 100,
    minimumCompleteWeeksForBaseline: 2,
    minimumCoveragePercentForBaseline: 80,
  });
  assert.equal(result.qualityGate.status, 'QUALITY_CHECKS_PASSED');
  assert.equal(result.suitability.thresholdStatusLabel, 'Configured baseline-analysis thresholds met');
  assert.equal(result.baselineEvaluation.status, 'EVALUATED');
});

test('profiles records, statistics, provenance, and unique periods without cross-station duplicate confusion', () => {
  const central = makeRecords('2026-01-05T00:00:00Z', 2, (i) => [10, 20][i], 'Central');
  const north = makeRecords('2026-01-05T00:00:00Z', 2, (i) => [30, 40][i], 'North');
  const result = analyzeDemandDataset([...central, ...north], ingestion({ totalRowsRead: 4, validRecords: 4 }), utcCriteria);
  assert.equal(result.profile.acceptedRecords, 4);
  assert.equal(result.profile.stationCount, 2);
  assert.equal(result.profile.routeCount, 1);
  assert.equal(result.profile.uniqueTimePeriods, 2);
  assert.equal(result.profile.demand.minimum, 10);
  assert.equal(result.profile.demand.maximum, 40);
  assert.equal(result.profile.demand.mean, 25);
  assert.equal(result.profile.demand.median, 25);
  assert.equal(result.profile.demand.sumOfRecordedObservations, 100);
  assert.deepEqual(result.profile.provenance, ['IMPORTED']);
  assert.equal(result.profile.observationsBySeries.length, 2);
});

test('reports missing timestamp and passenger count records from ingestion validation details', () => {
  const result = analyzeDemandDataset([], ingestion({
    totalRowsRead: 2, invalidRecords: 2,
    validationErrors: [
      { row: 2, code: 'MISSING_REQUIRED_VALUE', field: 'period_column', message: 'A timestamp/date and hour value is required.' },
      { row: 3, code: 'MISSING_REQUIRED_VALUE', field: 'riders', message: 'Passenger count is required.' },
    ],
  }), utcCriteria);
  assert.equal(result.completeness.missingTimestampRecords, 1);
  assert.equal(result.completeness.missingPassengerCountRecords, 1);
});

test('calculates missing hourly intervals and completeness separately by station series', () => {
  const a = [0, 2].map((hour) => makeRecords('2026-01-05T00:00:00Z', 1, () => 10, 'A')[0]);
  a[1] = { ...a[1], timestamp: '2026-01-05T02:00:00.000Z', recordId: 'A-2', sourceRow: 4 };
  const b = makeRecords('2026-01-05T00:00:00Z', 3, () => 20, 'B');
  const result = analyzeDemandDataset([...a, ...b], ingestion({ totalRowsRead: 5, validRecords: 5 }), utcCriteria);
  assert.equal(result.completeness.missingHours, 1);
  assert.ok(Math.abs(result.completeness.overallPercent - 100 * 5 / 6) < 1e-9);
  assert.equal(result.completeness.series.find((series) => series.stationId === 'A')?.missingHours, 1);
  assert.equal(result.completeness.series.find((series) => series.stationId === 'B')?.missingHours, 0);
  assert.equal(result.profile.uniqueTimePeriods, 3);
});

test('flags irregular cadence separately from whole-hour gaps', () => {
  const records = makeRecords('2026-01-05T00:00:00Z', 3);
  records[2] = { ...records[2], timestamp: '2026-01-05T02:05:00.000Z' };
  const result = analyzeDemandDataset(records, undefined, utcCriteria);
  assert.equal(result.completeness.irregularIntervalCount, 1);
  assert.equal(result.profile.consistentIntervalPercent, 50);
});

test('calculates hourly, weekday, weekday/weekend, daily, monthly, and station summaries', () => {
  const monday = makeRecords('2026-01-05T00:00:00Z', 24, () => 100);
  const nextDay = makeRecords('2026-01-06T00:00:00Z', 24, () => 200);
  const nextMonth = makeRecords('2026-02-01T05:00:00Z', 1, () => 300);
  const result = analyzeDemandDataset([...monday, ...nextDay, ...nextMonth], undefined, utcCriteria);
  assert.equal(result.temporal.hourlyAverage.find((item) => item.hour === 0)?.averageDemand, 150);
  assert.equal(result.temporal.hourlyAverage.find((item) => item.hour === 0)?.stationCount, 1);
  assert.equal(result.temporal.configuredPeakObservationCount, 16);
  assert.equal(result.temporal.configuredOffPeakObservationCount, 33);
  assert.equal(result.temporal.weekdayAverage.find((item) => item.dayName === 'Monday')?.averageDemand, 100);
  assert.equal(result.temporal.weekdayAverage.find((item) => item.dayName === 'Tuesday')?.averageDemand, 200);
  assert.equal(result.temporal.weekdayVsWeekend.weekdayAverage, 150);
  assert.equal(result.temporal.weekdayVsWeekend.weekendAverage, 300);
  assert.equal(result.temporal.dailyTotal[0].recordedPassengerTotal, 2400);
  assert.equal(result.temporal.monthlyPatternsAvailable, true);
  assert.equal(result.temporal.stationAverage[0].stationId, 'Central');
});

test('keeps statistical outliers and sudden changes available for review', () => {
  const records = makeRecords('2026-01-05T00:00:00Z', 30, (index) => index === 15 ? 5000 : 100);
  const result = analyzeDemandDataset(records, undefined, utcCriteria);
  assert.ok(result.outliers.total > 0);
  assert.ok(result.outliers.findings.some((finding) => finding.sourceRow === 17));
  assert.ok(result.outliers.suddenChangeCount > 0);
  assert.equal(records.length, 30);
  assert.ok(result.outliers.findings.some((finding) => finding.reasons.some((reason) => reason.includes('Statistical'))));
  const quality = createDemandQualityReport(records);
  assert.equal(result.outliers.statisticalCount, quality.outlierRecordIds.length);
  assert.equal(result.outliers.suddenChangeCount, result.outliers.findings.filter((finding) => finding.reasons.some((reason) => reason.includes('increase') || reason.includes('decrease'))).length);
  assert.equal(result.outliers.total, new Set(result.outliers.findings.map((finding) => finding.recordId)).size);
  assert.ok(result.outliers.total <= result.outliers.statisticalCount + result.outliers.suddenChangeCount);
});

test('Bengaluru date-hour imports convert to UTC once and preserve local date, hour, weekday, and lag features', () => {
  const csv = [
    'Date,Hour,Station,Ridership',
    '01-08-2025,0,Attiguppe,0',
    '01-08-2025,1,Attiguppe,10',
    '02-08-2025,0,Attiguppe,20',
    '08-08-2025,0,Attiguppe,80',
  ].join('\n');
  const ingestionReport = ingestHistoricalDemandCsv(csv, {
    columnMapping: { timestamp: undefined, date: 'Date', hour: 'Hour', passengerCount: 'Ridership', stationId: 'Station' },
  });
  const records = ingestionReport.acceptedRecords;
  const features = prepareDemandFeatures(records, undefined, DEFAULT_DATASET_SUITABILITY_CRITERIA.timeZoneOffsetMinutes);
  const result = analyzeDemandDataset(records, ingestionReport);

  assert.deepEqual(records.map((record) => record.timestamp), [
    '2025-07-31T18:30:00.000Z', '2025-07-31T19:30:00.000Z', '2025-08-01T18:30:00.000Z', '2025-08-07T18:30:00.000Z',
  ]);
  assert.equal(features[0].hour, 0);
  assert.equal(features[0].dayOfWeek, 5); // Friday in the source timezone.
  assert.equal(features[0].dayOfMonth, 1);
  assert.equal(features[1].lag1Demand, 0);
  assert.equal(features[2].lag24Demand, 0);
  assert.equal(features[3].lag168Demand, 0);
  const split = splitDemandChronologically(records, { train: 0.5, validation: 0.25, test: 0.25 });
  assert.equal(split.train.at(-1)?.timestamp, '2025-07-31T19:30:00.000Z');
  assert.equal(split.validation[0].timestamp, '2025-08-01T18:30:00.000Z');
  assert.equal(split.test[0].timestamp, '2025-08-07T18:30:00.000Z');
  assert.equal(result.temporal.hourlyAverage.find((item) => item.hour === 0)?.averageDemand, 100 / 3);
  assert.equal(result.profile.dateStart, '2025-08-01');
});

test('suitability is based on exposed, configurable thresholds', () => {
  const records = makeRecords('2026-01-05T00:00:00Z', 14 * 24);
  const result = analyzeDemandDataset(records, ingestion({ totalRowsRead: records.length, validRecords: records.length }), {
    ...utcCriteria,
    minimumRecordsForBaseline: 100,
    minimumCompleteWeeksForBaseline: 2,
    minimumCoveragePercentForBaseline: 80,
  });
  assert.equal(result.completeness.completeWeeks, 2);
  assert.equal(result.suitability.status, 'BASELINE_FORECASTING');
  assert.equal(result.suitability.longTermForecastingSupported, false);
  assert.ok(result.suitability.reasons.some((reason) => reason.includes('complete months')));
  assert.equal(result.suitability.criteria.minimumRecordsForBaseline, 100);
});

test('chronological hour-of-week baseline fits only pre-test data and reports safe metrics', () => {
  const records = makeRecords('2025-12-01T00:00:00Z', 8 * 7 * 24, (index) => index === 0 ? 0 : 100 + index % 24);
  const result = analyzeDemandDataset(records, undefined, utcCriteria);
  const baseline = result.baselineEvaluation;
  assert.equal(baseline.status, 'EVALUATED');
  assert.ok(baseline.fitThrough! < baseline.testStart!);
  assert.ok(baseline.evaluatedRecordCount > 0);
  assert.ok(baseline.mae !== null && baseline.mae >= 0);
  assert.ok(baseline.rmse !== null && baseline.rmse >= 0);
  assert.ok(baseline.wapePercent !== null);
  assert.ok(baseline.predictions.every((prediction) => prediction.timestamp >= baseline.testStart!));
  assert.ok(baseline.predictions.every((prediction) => prediction.trainingSamplesForPattern > 0));
  assert.equal(baseline.fitRecordCount, baseline.trainRecordCount + baseline.validationRecordCount);
  assert.ok(baseline.trainEnd! < baseline.validationStart!);
  assert.ok(baseline.validationEnd! < baseline.testStart!);
  assert.equal(baseline.testUniqueTimestampCount, baseline.testRecordCount);
  const errors = baseline.predictions.map(({ actual, predicted }) => predicted - actual);
  const absoluteError = errors.map(Math.abs);
  const actualTotal = baseline.predictions.reduce((sum, prediction) => sum + Math.abs(prediction.actual), 0);
  assert.equal(baseline.mae, absoluteError.reduce((sum, error) => sum + error, 0) / errors.length);
  assert.equal(baseline.rmse, Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length));
  assert.equal(baseline.wapePercent, absoluteError.reduce((sum, error) => sum + error, 0) / actualTotal * 100);
  const nonZero = baseline.predictions.filter((prediction) => prediction.actual !== 0);
  assert.equal(baseline.mapePercent, nonZero.reduce((sum, prediction) => sum + Math.abs(prediction.predicted - prediction.actual) / Math.abs(prediction.actual) * 100, 0) / nonZero.length);
});

test('test observations do not affect hour-of-week baseline predictions and zero-demand MAPE is safe', () => {
  const records = makeRecords('2025-12-01T00:00:00Z', 8 * 7 * 24, () => 0);
  const baselineA = analyzeDemandDataset(records, undefined, utcCriteria).baselineEvaluation;
  const changedTest = records.map((record) => record.timestamp >= baselineA.testStart! ? { ...record, passengerCount: 1000 } : record);
  const baselineB = analyzeDemandDataset(changedTest, undefined, utcCriteria).baselineEvaluation;
  assert.deepEqual(baselineA.predictions.map((prediction) => prediction.predicted), baselineB.predictions.map((prediction) => prediction.predicted));
  assert.equal(baselineA.mapePercent, null);
  assert.ok(baselineA.mapeZeroDemandExcluded > 0);
  assert.equal(baselineA.wapePercent, null);
});

test('multi-station rows at a shared timestamp never straddle the baseline test boundary', () => {
  const stationA = makeRecords('2025-12-01T00:00:00Z', 8 * 7 * 24, (i) => 100 + i % 24, 'A');
  const stationB = makeRecords('2025-12-01T00:00:00Z', 8 * 7 * 24, (i) => 200 + i % 24, 'B');
  const result = analyzeDemandDataset([...stationA, ...stationB], undefined, utcCriteria).baselineEvaluation;
  assert.ok(result.fitThrough! < result.testStart!);
  assert.ok(result.predictions.every((prediction) => prediction.timestamp >= result.testStart!));
  assert.equal(result.testStationCount, 2);
  const stationAPredictions = new Map(result.predictions.filter((prediction) => prediction.recordId.startsWith('A-')).map((prediction) => [prediction.timestamp, prediction.predicted]));
  const stationBPredictions = result.predictions.filter((prediction) => prediction.recordId.startsWith('B-'));
  assert.ok(stationBPredictions.length > 0);
  assert.ok(stationBPredictions.every((prediction) => prediction.predicted - stationAPredictions.get(prediction.timestamp)! === 100));
});

test('baseline reports unavailable matching hour-of-week buckets without fabricated metrics', () => {
  const records = makeRecords('2026-01-05T00:00:00Z', 4, (index) => index + 1);
  const baseline = analyzeDemandDataset(records, undefined, utcCriteria).baselineEvaluation;
  assert.equal(baseline.status, 'NO_MATCHING_HISTORY');
  assert.equal(baseline.predictions.length, 0);
  assert.equal(baseline.skippedTestRecordCount, baseline.testRecordCount);
  assert.equal(baseline.mae, null);
  assert.equal(baseline.rmse, null);
  assert.equal(baseline.wapePercent, null);
  assert.equal(baseline.mapePercent, null);
});

test('baseline split boundaries remain chronological for local source-time observations', () => {
  const localCriteria = { ...utcCriteria, timeZoneOffsetMinutes: 330 };
  const records = makeRecords('2025-08-01T00:00:00+05:30', 8 * 7 * 24);
  const baseline = analyzeDemandDataset(records, undefined, localCriteria).baselineEvaluation;
  assert.ok(baseline.trainEnd! < baseline.validationStart!);
  assert.ok(baseline.validationEnd! < baseline.testStart!);
  const localTestStart = new Date(Date.parse(baseline.testStart!) + 330 * 60_000);
  assert.equal(localTestStart.getUTCHours(), 14); // The test cutoff is 14:00 in the configured local wall-clock offset.
});

test('invalid suitability configuration is rejected', () => {
  assert.throws(() => analyzeDemandDataset([], undefined, { ...DEFAULT_DATASET_SUITABILITY_CRITERIA, minimumCoveragePercentForBaseline: 101 }), RangeError);
});
