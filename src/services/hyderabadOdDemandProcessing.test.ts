import assert from 'node:assert/strict';
import test from 'node:test';
import { ingestHyderabadMetroGtfs, type HyderabadGtfsSourceFiles } from './hyderabadMetroGtfs';
import { ingestHyderabadPassengerDemandCsv } from './hyderabadDemandIngestion';
import {
  aggregateHyderabadOdDemand,
  hyderabadLocalDateBoundaryUtc,
  summarizeHyderabadOdDestinations,
  summarizeHyderabadOdOrigins,
  summarizeHyderabadOdPairs,
  summarizeHyderabadOdQuality,
} from './hyderabadOdDemandProcessing';
import type { HyderabadDemandIngestionReport } from '../types/hyderabadDemand';

// Clearly labelled synthetic unit-test fixture; it is not passenger data from Hyderabad Metro.
const networkSource: HyderabadGtfsSourceFiles = {
  agency: 'agency_id,agency_name,agency_url,agency_timezone\nHMRL,Fixture,https://fixture.invalid,Asia/Kolkata\n',
  routes: 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,HMRL,C1,Fixture route,1\n',
  stops: 'stop_id,stop_name,location_type,parent_station,platform_code\nA,Fixture A,1,,\nB,Fixture B,1,,\nC,Fixture C,1,,\n',
  trips: 'route_id,service_id,trip_id,direction_id\nR1,WK,T1,0\n',
  stopTimes: 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,06:00:00,06:00:00,A,1\nT1,06:05:00,06:05:00,B,2\n',
  calendar: 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,0,0,20260101,20300101\n',
};
const network = ingestHyderabadMetroGtfs(networkSource);
const fixtureMetadata = {
  datasetName: 'OD processing test fixture', provider: 'Unit test', sourceReference: 'fixture-only', sourceFilename: 'fixture-od.csv',
  collectionStart: '2026-01-01', collectionEnd: '2026-01-01', measurementDefinition: 'Fixture journey count',
  geographicCoverage: 'Fixture stations only', granularityMinutes: 60, licenseStatus: 'DOCUMENTED' as const,
  licenseReference: 'Fixture only', declaredOrigin: 'HYDERABAD_METRO_PROVIDER' as const, importedAt: '2026-01-02T00:00:00.000Z',
};

function ingest(csvText: string, measurementType: 'OD_JOURNEYS' | 'STATION_ENTRIES' = 'OD_JOURNEYS') {
  const isOd = measurementType === 'OD_JOURNEYS';
  return ingestHyderabadPassengerDemandCsv({
    csvText,
    metadata: fixtureMetadata,
    measurementType,
    columnMapping: isOd
      ? { timestamp: 'time', passengerCount: 'count', originStationId: 'origin', destinationStationId: 'destination' }
      : { timestamp: 'time', passengerCount: 'count', stationId: 'station' },
    network,
    networkSnapshotReference: 'fixture-network-snapshot',
  });
}

function validOdReport(): HyderabadDemandIngestionReport {
  return ingest([
    'time,count,origin,destination',
    '2026-01-01T09:00:00,5,A,B',
    '2026-01-01T10:00:00,0,A,B',
    '2026-01-01T10:00:00,7,B,A',
    '2026-01-01T10:00:00,3,A,C',
  ].join('\n'));
}

test('hourly and daily OD aggregation keeps sparse pairs, explicit zero, provenance and source station IDs', () => {
  const report = validOdReport();
  const original = structuredClone(report.acceptedRecords);
  const hourly = aggregateHyderabadOdDemand(report, { unit: 'HOURLY' });
  assert.equal(hourly.cells.length, 4);
  const observedPair = hourly.cells.find((cell) => cell.originStationId === 'A' && cell.destinationStationId === 'B' && cell.periodStartUtc === '2026-01-01T03:30:00.000Z');
  const explicitZeroPair = hourly.cells.find((cell) => cell.originStationId === 'A' && cell.destinationStationId === 'B' && cell.periodStartUtc === '2026-01-01T04:30:00.000Z');
  assert.ok(observedPair);
  assert.ok(explicitZeroPair);
  assert.equal(observedPair.passengerJourneyCount, 5);
  assert.equal(observedPair.explicitZeroObservationCount, 0);
  assert.equal(explicitZeroPair.passengerJourneyCount, 0);
  assert.equal(explicitZeroPair.explicitZeroObservationCount, 1);
  assert.deepEqual(observedPair.sourceOriginStationIds, ['A']);
  assert.deepEqual(observedPair.sourceDestinationStationIds, ['B']);
  assert.equal(observedPair.sourceDatasetId, report.metadata.datasetId);
  assert.equal(observedPair.sourceVerificationStatus, 'UNVERIFIED');
  assert.equal(hourly.networkSnapshotReference, 'fixture-network-snapshot');
  assert.equal(hourly.missingPairSemantics, 'ABSENT_PAIR_IS_UNKNOWN_NOT_ZERO');
  assert.equal(hourly.cells.some((cell) => cell.originStationId === 'C' && cell.destinationStationId === 'A'), false);

  const daily = aggregateHyderabadOdDemand(report, { unit: 'DAILY' });
  assert.equal(daily.cells.length, 3);
  assert.equal(daily.cells.find((cell) => cell.originStationId === 'A' && cell.destinationStationId === 'B')?.passengerJourneyCount, 5);
  assert.equal(daily.cells.find((cell) => cell.originStationId === 'A' && cell.destinationStationId === 'B')?.explicitZeroObservationCount, 1);
  assert.equal(daily.cells.reduce((total, cell) => total + cell.passengerJourneyCount, 0), 15);
  assert.deepEqual(report.acceptedRecords, original, 'processing must not mutate source records');
});

test('quality summary and origin, destination, and pair views report observed values only', () => {
  const report = validOdReport();
  const summary = summarizeHyderabadOdQuality(report);
  assert.equal(summary.totalImportedOdRecords, 4);
  assert.equal(summary.validRecords, 4);
  assert.equal(summary.recordsRequiringReview, 0);
  assert.equal(summary.uniqueOriginStations, 2);
  assert.equal(summary.uniqueDestinationStations, 3);
  assert.equal(summary.uniqueOdPairs, 3);
  assert.equal(summary.observedPairIntervals, 4);
  assert.equal(summary.expectedPairIntervalsBetweenObservedEndpoints, 4);
  assert.equal(summary.observedCoveragePercent, 100);
  assert.equal(summary.datasetQualityStatus, 'VALID');

  const matrix = aggregateHyderabadOdDemand(report, { unit: 'HOURLY' });
  assert.deepEqual(summarizeHyderabadOdOrigins(matrix), [
    { stationId: 'A', passengerJourneyCount: 8 }, { stationId: 'B', passengerJourneyCount: 7 },
  ]);
  assert.deepEqual(summarizeHyderabadOdDestinations(matrix), [
    { stationId: 'A', passengerJourneyCount: 7 }, { stationId: 'B', passengerJourneyCount: 5 }, { stationId: 'C', passengerJourneyCount: 3 },
  ]);
  assert.equal(summarizeHyderabadOdPairs(matrix).length, 3);
});

test('custom windows are start-inclusive and end-exclusive', () => {
  const report = validOdReport();
  const matrix = aggregateHyderabadOdDemand(report, {
    unit: 'CUSTOM_WINDOW',
    windowStartUtc: '2026-01-01T03:30:00Z',
    windowEndUtc: '2026-01-01T04:30:00Z',
  });
  assert.equal(matrix.cells.length, 1);
  assert.equal(matrix.cells.reduce((total, cell) => total + cell.passengerJourneyCount, 0), 5);
  assert.equal(matrix.windowStartUtc, '2026-01-01T03:30:00.000Z');
  assert.equal(matrix.windowEndUtc, '2026-01-01T04:30:00.000Z');
});

test('Hyderabad local boundaries use UTC+05:30 and reject invalid or reversed windows', () => {
  assert.equal(hyderabadLocalDateBoundaryUtc('2026-01-01'), '2025-12-31T18:30:00.000Z');
  assert.equal(hyderabadLocalDateBoundaryUtc('2026-01-01', 9), '2026-01-01T03:30:00.000Z');
  assert.throws(() => hyderabadLocalDateBoundaryUtc('2026-02-30'), /invalid/i);
  assert.throws(() => aggregateHyderabadOdDemand(validOdReport(), { unit: 'CUSTOM_WINDOW' }), /requires explicit/i);
  assert.throws(() => aggregateHyderabadOdDemand(validOdReport(), { unit: 'HOURLY', windowStartUtc: '2026-01-01T00:00:00Z' }), /Both OD window bounds/i);
  assert.throws(() => aggregateHyderabadOdDemand(validOdReport(), { unit: 'DAILY', windowStartUtc: '2026-01-02T00:00:00Z', windowEndUtc: '2026-01-01T00:00:00Z' }), /earlier/i);
});

test('station-entry datasets cannot be summarized or aggregated as OD journeys', () => {
  const report = ingest('time,count,station\n2026-01-01T09:00:00,4,A', 'STATION_ENTRIES');
  assert.throws(() => summarizeHyderabadOdQuality(report), /OD_JOURNEYS/);
  assert.throws(() => aggregateHyderabadOdDemand(report, { unit: 'HOURLY' }), /OD_JOURNEYS/);
});

test('user-confirmed source station aliases remain linked to canonical GTFS IDs in matrix cells', () => {
  const report = ingestHyderabadPassengerDemandCsv({
    csvText: 'time,count,origin,destination\n2026-01-01T09:00:00,4,EXT-A,EXT-B',
    metadata: fixtureMetadata,
    measurementType: 'OD_JOURNEYS',
    columnMapping: { timestamp: 'time', passengerCount: 'count', originStationId: 'origin', destinationStationId: 'destination' },
    network,
    networkSnapshotReference: 'fixture-network-snapshot',
    stationMappings: [
      { sourceStationId: 'EXT-A', canonicalStationId: 'A', mappingMethod: 'USER_CONFIRMED', sourceReference: 'fixture mapping' },
      { sourceStationId: 'EXT-B', canonicalStationId: 'B', mappingMethod: 'USER_CONFIRMED', sourceReference: 'fixture mapping' },
    ],
  });
  const cell = aggregateHyderabadOdDemand(report, { unit: 'HOURLY' }).cells[0];
  assert.equal(cell.originStationId, 'A');
  assert.equal(cell.destinationStationId, 'B');
  assert.deepEqual(cell.sourceOriginStationIds, ['EXT-A']);
  assert.deepEqual(cell.sourceDestinationStationIds, ['EXT-B']);
  assert.equal(report.stationMappings.length, 2);
});

test('unknown and ambiguous OD station identifiers are retained as rejected row issues', () => {
  const unknown = ingest('time,count,origin,destination\n2026-01-01T09:00:00,4,UNKNOWN,B');
  assert.equal(unknown.acceptedRows, 0);
  assert.equal(unknown.unknownStationRows, 1);
  assert.ok(unknown.rejectedRecords.some((row) => row.code === 'UNKNOWN_STATION_IDENTIFIER'));

  const ambiguous = ingestHyderabadPassengerDemandCsv({
    csvText: 'time,count,origin,destination\n2026-01-01T09:00:00,4,EXT-A,B',
    metadata: fixtureMetadata,
    measurementType: 'OD_JOURNEYS',
    columnMapping: { timestamp: 'time', passengerCount: 'count', originStationId: 'origin', destinationStationId: 'destination' },
    network,
    stationMappings: [
      { sourceStationId: 'EXT-A', canonicalStationId: 'A', mappingMethod: 'USER_CONFIRMED', sourceReference: 'fixture mapping' },
      { sourceStationId: 'EXT-A', canonicalStationId: 'C', mappingMethod: 'USER_CONFIRMED', sourceReference: 'conflicting fixture mapping' },
    ],
  });
  assert.equal(ambiguous.acceptedRows, 0);
  assert.ok(ambiguous.rejectedRecords.some((row) => row.code === 'AMBIGUOUS_STATION_MAPPING'));
});

test('invalid rows and conflicting duplicate OD observations remain visible and block aggregation', () => {
  const report = ingest([
    'time,count,origin,destination',
    '2026-01-01T09:00:00,5,A,B',
    '2026-01-01T09:00:00,6,A,B',
    '2026-01-01T10:00:00,1,A,A',
    '2026-01-01T11:00:00,-1,A,B',
  ].join('\n'));
  assert.equal(report.qualityStatus, 'INVALID');
  assert.equal(report.conflictingDuplicateRows, 1);
  assert.ok(report.rejectedRecords.some((row) => row.code === 'CONFLICTING_DUPLICATE_OBSERVATION'));
  assert.ok(report.rejectedRecords.some((row) => row.code === 'OD_ORIGIN_EQUALS_DESTINATION'));
  assert.ok(report.rejectedRecords.some((row) => row.code.includes('NEGATIVE_PASSENGER_COUNT')));
  const summary = summarizeHyderabadOdQuality(report);
  assert.equal(summary.invalidRecords, report.rejectedRows);
  assert.equal(summary.conflictingDuplicateRecords, 1);
  assert.throws(() => aggregateHyderabadOdDemand(report, { unit: 'HOURLY' }), /invalid or rejected rows/i);
});
