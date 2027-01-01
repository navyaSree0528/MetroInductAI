import assert from 'node:assert/strict';
import test from 'node:test';
import { filterDemandRecords, inferDemandColumnMapping, isCsvFile } from './historicalDemandUi';
import type { HistoricalDemandRecord } from '../types';

test('suggests common timestamp, demand, station, date, and hour headers', () => {
  assert.deepEqual(inferDemandColumnMapping(['Date', 'Hour', 'Passenger Count', 'Station ID']), {
    timestamp: undefined, date: 'Date', hour: 'Hour', passengerCount: 'Passenger Count', recordId: undefined,
    stationId: 'Station ID', routeId: undefined, isHoliday: undefined, specialEvent: undefined, dataSource: undefined,
  });
  assert.equal(inferDemandColumnMapping(['datetime', 'ridership']).timestamp, 'datetime');
  assert.equal(inferDemandColumnMapping(['datetime', 'ridership']).passengerCount, 'ridership');
});

test('only accepts files identified as CSV', () => {
  assert.equal(isCsvFile('ridership.CSV', ''), true);
  assert.equal(isCsvFile('export', 'text/csv'), true);
  assert.equal(isCsvFile('ridership.pdf', 'application/pdf'), false);
});

test('suspicious review filter returns only flagged records without mutating them', () => {
  const records: HistoricalDemandRecord[] = [
    { recordId: 'a', timestamp: '2026-01-01T00:00:00.000Z', passengerCount: 5, dataSource: 'test', dataProvenance: 'IMPORTED', dataQualityStatus: 'VALID', sourceRow: 2, rawValues: {} },
    { recordId: 'b', timestamp: '2026-01-01T01:00:00.000Z', passengerCount: 500, dataSource: 'test', dataProvenance: 'IMPORTED', dataQualityStatus: 'SUSPICIOUS', sourceRow: 3, rawValues: {} },
  ];
  const original = structuredClone(records);
  assert.deepEqual(filterDemandRecords(records, 'SUSPICIOUS', new Set()), [records[1]]);
  assert.deepEqual(filterDemandRecords(records, 'ACCEPTED', new Set()), records);
  assert.deepEqual(records, original);
});
