import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDemandCleaningDecisions,
  createDemandQualityReport,
  exportValidatedHistoricalCsv,
  exportTrainingReadyCsv,
  ingestHistoricalDemandCsv,
  prepareDemandFeatures,
  splitDemandChronologically,
} from './historicalDemandPipeline';
import type { HistoricalDemandRecord } from '../types';
import { analyzeDemandDataset } from './demandDatasetAnalysis';

const validCsv = [
  'timestamp,passenger_count,station,source,holiday,event',
  '2026-01-01T00:00:00Z,100,Central,turnstile,false,false',
  '2026-01-01T01:00:00Z,110,Central,turnstile,false,false',
  '2026-01-01T02:00:00Z,130,Central,turnstile,false,true',
].join('\n');

function recordsForHours(count: number): HistoricalDemandRecord[] {
  const start = Date.parse('2026-01-01T00:00:00Z');
  return Array.from({ length: count }, (_, index) => ({
    recordId: `r${index}`, timestamp: new Date(start + index * 60 * 60_000).toISOString(), passengerCount: index + 10,
    stationId: 'Central', dataSource: 'fixture', dataProvenance: 'IMPORTED', dataQualityStatus: 'VALID', sourceRow: index + 2, rawValues: {},
  }));
}

test('ingests a valid CSV, normalizes fields, and retains source details', () => {
  const report = ingestHistoricalDemandCsv(validCsv, { columnMapping: { passengerCount: 'passenger_count', stationId: 'station', dataSource: 'source', isHoliday: 'holiday', specialEvent: 'event' } });
  assert.equal(report.totalRowsRead, 3);
  assert.equal(report.validRecords, 3);
  assert.equal(report.invalidRecords, 0);
  assert.equal(report.acceptedRecords[0].timestamp, '2026-01-01T00:00:00.000Z');
  assert.equal(report.acceptedRecords[0].stationId, 'Central');
  assert.equal(report.acceptedRecords[2].specialEvent, true);
  assert.equal(report.acceptedRecords[0].dataProvenance, 'IMPORTED');
  assert.equal(report.acceptedRecords[0].rawValues.passenger_count, '100');
});

test('reports an empty CSV without throwing', () => {
  const report = ingestHistoricalDemandCsv('  \r\n');
  assert.equal(report.totalRowsRead, 0);
  assert.equal(report.validRecords, 0);
  assert.ok(report.warnings.length);
});

test('handles quoted fields and returns an explicit report for malformed CSV syntax', () => {
  const quoted = ingestHistoricalDemandCsv('timestamp,passenger_count,station\n2026-01-01T00:00:00Z,10,"Central, East"', {
    columnMapping: { passengerCount: 'passenger_count', stationId: 'station' },
  });
  assert.equal(quoted.acceptedRecords[0].stationId, 'Central, East');
  const malformed = ingestHistoricalDemandCsv('timestamp,passenger_count\n2026-01-01T00:00:00Z,"10');
  assert.equal(malformed.validRecords, 0);
  assert.equal(malformed.validationErrors[0].code, 'MALFORMED_ROW');
  assert.ok(malformed.warnings.some((warning) => warning.includes('no records were accepted')));
});

test('reports missing required headers and rejects affected rows', () => {
  const report = ingestHistoricalDemandCsv('time,people\n2026-01-01,10');
  assert.equal(report.invalidRecords, 1);
  assert.ok(report.validationErrors.some((issue) => issue.code === 'MISSING_REQUIRED_COLUMN'));
  assert.equal(report.rejectedRecords[0].row, 2);
});

test('supports configured date and hour columns and rejects invalid calendar dates', () => {
  const report = ingestHistoricalDemandCsv('day,hr,count\n2026-02-30,8,12\n2026-02-28,9,14', {
    columnMapping: { timestamp: undefined, date: 'day', hour: 'hr', passengerCount: 'count' },
  });
  assert.equal(report.validRecords, 1);
  assert.equal(report.invalidRecords, 1);
  assert.equal(report.acceptedRecords[0].timestamp, '2026-02-28T03:30:00.000Z');
  assert.equal(report.validationErrors[0].code, 'INVALID_TIMESTAMP');
});

test('ingests BMRCL date-hour rows, accepts zero ridership, and preserves raw source values', () => {
  const csv = [
    'Date,Hour,Station,Ridership',
    '2025-08-01,0,Attiguppe,0',
    '01-08-2025,23,Attiguppe,6',
    '02-08-2025,0,Attiguppe,65',
  ].join('\n');
  const report = ingestHistoricalDemandCsv(csv, {
    columnMapping: { timestamp: undefined, date: 'Date', hour: 'Hour', passengerCount: 'Ridership', stationId: 'Station' },
  });

  assert.equal(report.totalRowsRead, 3);
  assert.equal(report.validRecords, 3);
  assert.equal(report.invalidRecords, 0);
  assert.deepEqual(report.acceptedRecords.map((record) => record.passengerCount), [0, 6, 65]);
  assert.deepEqual(report.acceptedRecords.map((record) => record.timestamp), [
    '2025-07-31T18:30:00.000Z', '2025-08-01T17:30:00.000Z', '2025-08-01T18:30:00.000Z',
  ]);
  assert.equal(report.acceptedRecords[1].rawValues.Date, '01-08-2025');
  assert.deepEqual(report.acceptedRecords[0].rawValues, {
    Date: '2025-08-01', Hour: '0', Station: 'Attiguppe', Ridership: '0',
  });
});

test('interprets timezone-free timestamp columns as source local time and honors configured source offset', () => {
  const defaultZone = ingestHistoricalDemandCsv('timestamp,passenger_count\n2025-08-01T09:00:00,10');
  const utcSource = ingestHistoricalDemandCsv('timestamp,passenger_count\n2025-08-01T09:00:00,10', {
    sourceTimeZoneOffsetMinutes: 0,
  });
  assert.equal(defaultZone.acceptedRecords[0].timestamp, '2025-08-01T03:30:00.000Z');
  assert.equal(utcSource.acceptedRecords[0].timestamp, '2025-08-01T09:00:00.000Z');
});

test('rejects invalid BMRCL dates and hours while distinguishing genuinely missing ridership', () => {
  const csv = [
    'Date,Hour,Station,Ridership',
    '2025-02-30,6,Attiguppe,12',
    '2025-08-01,24,Attiguppe,12',
    '2025-08-01,7,Attiguppe,',
    '31-02-2025,8,Attiguppe,15',
    '02-08-2025,24,Attiguppe,15',
  ].join('\n');
  const report = ingestHistoricalDemandCsv(csv, {
    columnMapping: { timestamp: undefined, date: 'Date', hour: 'Hour', passengerCount: 'Ridership', stationId: 'Station' },
  });

  assert.equal(report.validRecords, 0);
  assert.equal(report.invalidRecords, 5);
  assert.equal(report.missingRequiredValues, 1);
  assert.deepEqual(report.missingRequiredValuesByField, { Ridership: 1 });
  assert.deepEqual(report.validationErrors.map((issue) => issue.code), [
    'INVALID_TIMESTAMP', 'INVALID_TIMESTAMP', 'MISSING_REQUIRED_VALUE', 'INVALID_TIMESTAMP', 'INVALID_TIMESTAMP',
  ]);
  assert.equal(report.rejectedRecords[2].values.Ridership, '');
});

test('processes a 92,280-row BMRCL-sized dataset without dropping records', { skip: process.env.RUN_LARGE_DEMAND_PERF !== '1' }, (t) => {
  const rows = ['Date,Hour,Station,Ridership'];
  for (let station = 0; station < 128; station += 1) {
    for (let hourIndex = 0; hourIndex < 30 * 24; hourIndex += 1) {
      const date = new Date(Date.UTC(2025, 7, 1 + Math.floor(hourIndex / 24))).toISOString().slice(0, 10);
      const [year, month, day] = date.split('-');
      rows.push(`${day}-${month}-${year},${hourIndex % 24},Station-${station},${hourIndex % 100}`);
    }
  }
  for (let hourIndex = 0; hourIndex < 120; hourIndex += 1) {
    const date = new Date(Date.UTC(2025, 7, 31 + Math.floor(hourIndex / 24))).toISOString().slice(0, 10);
    const [year, month, day] = date.split('-');
    rows.push(`${day}-${month}-${year},${hourIndex % 24},Station-0,${hourIndex % 100}`);
  }

  const startedAt = performance.now();
  const report = ingestHistoricalDemandCsv(rows.join('\n'), {
    columnMapping: { timestamp: undefined, date: 'Date', hour: 'Hour', passengerCount: 'Ridership', stationId: 'Station' },
  });
  assert.equal(report.totalRowsRead, 92_280);
  assert.equal(report.validRecords, 92_280);
  assert.equal(report.invalidRecords, 0);
  assert.equal(report.acceptedRecords[0].rawValues.Date, '01-08-2025');
  const quality = createDemandQualityReport(report.acceptedRecords, report);
  assert.equal(quality.recordCount, 92_280);
  const analysis = analyzeDemandDataset(report.acceptedRecords, report);
  assert.equal(analysis.profile.acceptedRecords, 92_280);
  t.diagnostic(`92,280 rows ingested, quality checked, and analyzed in ${Math.round(performance.now() - startedAt)}ms (Node runtime; not a browser benchmark).`);
});

test('rejects malformed timestamps and unexpected intervals with source row references', () => {
  const report = ingestHistoricalDemandCsv('timestamp,passenger_count\nnot-a-date,4\n2026-01-01T00:30:00Z,5');
  assert.equal(report.invalidRecords, 2);
  assert.equal(report.validationErrors[0].row, 2);
  assert.equal(report.validationErrors[0].code, 'INVALID_TIMESTAMP');
  assert.equal(report.validationErrors[1].code, 'UNEXPECTED_INTERVAL');
});

test('accepts hourly local timestamps with a non-hour UTC offset', () => {
  const report = ingestHistoricalDemandCsv('timestamp,passenger_count\n2026-01-01T08:00:00+05:30,25');
  assert.equal(report.validRecords, 1);
  assert.equal(report.acceptedRecords[0].timestamp, '2026-01-01T02:30:00.000Z');
  const feature = prepareDemandFeatures(report.acceptedRecords)[0];
  assert.equal(feature.hour, 8);
  assert.equal(feature.dayOfMonth, 1);
});

test('rejects negative, non-numeric, and missing passenger counts', () => {
  const report = ingestHistoricalDemandCsv('timestamp,passenger_count\n2026-01-01T00:00:00Z,-1\n2026-01-01T01:00:00Z,abc\n2026-01-01T02:00:00Z,');
  assert.equal(report.invalidRecords, 3);
  assert.equal(report.missingRequiredValues, 1);
  assert.deepEqual(report.validationErrors.map((issue) => issue.code), ['NEGATIVE_PASSENGER_COUNT', 'INVALID_PASSENGER_COUNT', 'MISSING_REQUIRED_VALUE']);
});

test('reports duplicate time periods without counting the duplicate as accepted', () => {
  const report = ingestHistoricalDemandCsv('timestamp,passenger_count\n2026-01-01T00:00:00Z,10\n2026-01-01T00:00:00Z,11');
  assert.equal(report.validRecords, 1);
  assert.equal(report.duplicateRecords, 1);
  assert.equal(report.duplicateDetails[0].duplicateOfRow, 2);
  assert.equal(report.validationErrors[0].code, 'DUPLICATE_RECORD');
});

test('keeps the same timestamp for separate route/station series', () => {
  const report = ingestHistoricalDemandCsv('timestamp,passenger_count,station\n2026-01-01T00:00:00Z,10,A\n2026-01-01T00:00:00Z,20,B', {
    columnMapping: { passengerCount: 'passenger_count', stationId: 'station' },
  });
  assert.equal(report.validRecords, 2);
  assert.equal(report.duplicateRecords, 0);
});

test('flags configured high values as suspicious but retains them', () => {
  const report = ingestHistoricalDemandCsv('timestamp,passenger_count\n2026-01-01T00:00:00Z,5000', { unusuallyHighDemandThreshold: 1000 });
  assert.equal(report.validRecords, 1);
  assert.equal(report.acceptedRecords[0].dataQualityStatus, 'SUSPICIOUS');
  assert.equal(report.acceptedRecords[0].passengerCount, 5000);
});

test('computes missing hourly periods and flags IQR outliers without excluding them', () => {
  const csv = ['timestamp,passenger_count', '2026-01-01T00:00:00Z,10', '2026-01-01T02:00:00Z,11', '2026-01-01T03:00:00Z,1000'].join('\n');
  const ingestion = ingestHistoricalDemandCsv(csv);
  const quality = createDemandQualityReport(ingestion.acceptedRecords, ingestion);
  assert.deepEqual(quality.missingTimePeriods, ['2026-01-01T01:00:00.000Z']);
  assert.ok(quality.outlierRecordIds.includes('csv-row-4'));
  assert.equal(ingestion.acceptedRecords.length, 3);
});

test('features use earlier records only, exact prior lags, and preceding rolling windows', () => {
  const records = recordsForHours(26);
  const features = prepareDemandFeatures(records);
  assert.equal(features[0].hour, 5); // Default project feature offset: UTC+05:30.
  assert.equal(features[0].dayOfWeek, 4);
  assert.equal(features[0].lag1Demand, null);
  assert.equal(features[1].lag1Demand, 10);
  assert.equal(features[1].rollingMean3h, 10);
  assert.equal(features[24].lag24Demand, 10);
  assert.equal(features[25].lag1Demand, 34);
  assert.equal(features[25].rollingMean3h, 33);
  assert.equal(features[25].lag168Demand, null);
});

test('calculates weekly lag after sufficient history and separates station series', () => {
  const records = recordsForHours(169);
  records.push({ ...records[168], recordId: 'other-station', stationId: 'Other', passengerCount: 999 });
  const features = prepareDemandFeatures(records);
  const last = features.find((feature) => feature.recordId === 'r168');
  const other = features.find((feature) => feature.recordId === 'other-station');
  assert.equal(last?.lag168Demand, 10);
  assert.equal(other?.lag168Demand, null);
});

test('cleaning creates a separate output and requires explicit correction/exclusion', () => {
  const raw = recordsForHours(3);
  const original = structuredClone(raw);
  const cleaned = applyDemandCleaningDecisions(raw, [
    { recordId: 'r0', action: 'RETAIN' },
    { recordId: 'r1', action: 'CORRECT', correctedPassengerCount: 25, reason: 'Verified correction' },
    { recordId: 'r2', action: 'EXCLUDE', reason: 'Manager review' },
  ]);
  assert.deepEqual(raw, original);
  assert.equal(cleaned.records[1].passengerCount, 25);
  assert.equal(cleaned.records[1].dataQualityStatus, 'CORRECTED');
  assert.equal(cleaned.excludedRecords[0].recordId, 'r2');
});

test('quality report includes stats, completeness, and insufficient-history warnings', () => {
  const report = createDemandQualityReport(recordsForHours(3), { invalidRecords: 1, duplicateRecords: 2, totalRowsRead: 6, missingRequiredValuesByField: { passenger_count: 1 } });
  assert.equal(report.recordCount, 3);
  assert.equal(report.demandStatistics.minimum, 10);
  assert.equal(report.demandStatistics.maximum, 12);
  assert.equal(report.demandStatistics.mean, 11);
  assert.equal(report.demandStatistics.median, 11);
  assert.equal(report.completenessPercent, 50);
  assert.equal(report.duplicateRecords, 2);
  assert.ok(report.warnings.some((warning) => warning.includes('168 hourly')));
});

test('training export is chronologically ordered, escaped, and preserves observed/imported provenance', () => {
  const features = prepareDemandFeatures(recordsForHours(3).reverse());
  const csv = exportTrainingReadyCsv(features);
  const lines = csv.split('\r\n');
  assert.ok(lines[0].includes('passengerCount'));
  assert.ok(lines[0].includes('dataProvenance'));
  assert.ok(lines[1].includes('2026-01-01T00:00:00.000Z'));
  assert.ok(lines[1].endsWith('IMPORTED'));
  assert.equal(lines.length, 4);
});

test('validated historical export uses standardized headers and preserves only imported rows', () => {
  const records = recordsForHours(2).reverse();
  const csv = exportValidatedHistoricalCsv(records);
  const lines = csv.split('\r\n');
  assert.ok(lines[0].startsWith('record_id,timestamp,passenger_count'));
  assert.ok(lines[1].includes('2026-01-01T00:00:00.000Z'));
  assert.ok(lines[1].includes(',IMPORTED,VALID,'));
  assert.equal(lines.length, 3);
});

test('chronological split sorts records and keeps all validation/test times after training', () => {
  const records = recordsForHours(20).reverse();
  const split = splitDemandChronologically(records);
  assert.equal(split.train.length, 14);
  assert.equal(split.validation.length, 3);
  assert.equal(split.test.length, 3);
  assert.ok(split.train.at(-1)!.timestamp < split.validation[0].timestamp);
  assert.ok(split.validation.at(-1)!.timestamp < split.test[0].timestamp);
  assert.equal(records[0].timestamp, '2026-01-01T19:00:00.000Z');
});

test('chronological split keeps every row for an instant in one split', () => {
  const records = Array.from({ length: 8 }, (_, hour) => [
    { timestamp: new Date(Date.UTC(2026, 0, 1, hour)).toISOString(), stationId: 'A' },
    { timestamp: new Date(Date.UTC(2026, 0, 1, hour)).toISOString(), stationId: 'B' },
  ]).flat().reverse();
  const split = splitDemandChronologically(records, { train: 0.5, validation: 0.25, test: 0.25 });
  const partitionByInstant = new Map<string, Set<string>>();
  for (const [name, rows] of [['train', split.train], ['validation', split.validation], ['test', split.test]] as const) {
    for (const row of rows) {
      const partitions = partitionByInstant.get(row.timestamp) ?? new Set<string>();
      partitions.add(name);
      partitionByInstant.set(row.timestamp, partitions);
    }
  }
  assert.ok([...partitionByInstant.values()].every((partitions) => partitions.size === 1));
  assert.equal(split.train.length + split.validation.length + split.test.length, records.length);
  assert.ok(split.train.at(-1)!.timestamp < split.validation[0].timestamp);
  assert.ok(split.validation.at(-1)!.timestamp < split.test[0].timestamp);
});

test('chronological split groups equivalent timezone timestamps by the same instant', () => {
  const rows = [
    { timestamp: '2026-01-01T00:00:00Z', id: 'a' },
    { timestamp: '2026-01-01T01:00:00+01:00', id: 'b' },
    { timestamp: '2026-01-01T01:00:00Z', id: 'c' },
    { timestamp: '2026-01-01T02:00:00Z', id: 'd' },
  ];
  const split = splitDemandChronologically(rows, { train: 0.5, validation: 0.25, test: 0.25 });
  assert.equal(split.train.length, 2);
  assert.deepEqual(new Set(split.train.map((row) => row.id)), new Set(['a', 'b']));
});

test('rejects invalid fractions and too-small chronological datasets', () => {
  assert.throws(() => splitDemandChronologically(recordsForHours(2)), RangeError);
  assert.throws(() => splitDemandChronologically(recordsForHours(5), { train: 0.8, validation: 0.2, test: 0 }), RangeError);
});
