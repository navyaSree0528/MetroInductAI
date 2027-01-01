import assert from 'node:assert/strict';
import test from 'node:test';
import { ingestHyderabadMetroGtfs, type HyderabadGtfsSourceFiles } from './hyderabadMetroGtfs';
import { createHyderabadXgboostCompatibilityPreview, ingestHyderabadPassengerDemandCsv } from './hyderabadDemandIngestion';
import type { HyderabadDemandColumnMapping, HyderabadDemandMeasurementType } from '../types/hyderabadDemand';

function source(): HyderabadGtfsSourceFiles {
  return {
    agency: 'agency_id,agency_name,agency_url,agency_timezone\nHMRL,Hyderabad Metro,https://example.test,Asia/Kolkata\n',
    routes: 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,HMRL,C1,Line One,1\n',
    stops: [
      'stop_id,stop_name,location_type,parent_station,platform_code',
      'A,Same Name,1,,', 'A1,Platform A,0,A,1', 'B,Same Name,1,,', 'B1,Platform B,0,B,1', 'C,Third,1,,', 'C1,Platform C,0,C,1',
    ].join('\n'),
    trips: 'route_id,service_id,trip_id,direction_id\nR1,WK,T1,0\nR1,WK,T2,1\n',
    stopTimes: [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
      'T1,06:00:00,06:00:00,A1,1', 'T1,06:05:00,06:05:00,B1,2', 'T1,06:10:00,06:10:00,C1,3',
      'T2,07:00:00,07:00:00,C1,1', 'T2,07:05:00,07:05:00,B1,2', 'T2,07:10:00,07:10:00,A1,3',
    ].join('\n'),
    calendar: 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,0,0,20260101,20300101\n',
  };
}

const network = ingestHyderabadMetroGtfs(source());
const metadata = {
  datasetName: 'Imported test fixture', provider: 'Declared HMRL provider', sourceReference: 'fixture-reference', sourceFilename: 'fixture.csv',
  collectionStart: '2026-01-01', collectionEnd: '2026-01-02', measurementDefinition: 'Fixture count as declared by test',
  geographicCoverage: 'Hyderabad Metro fixture stations', granularityMinutes: 60,
  licenseStatus: 'DOCUMENTED' as const, licenseReference: 'fixture terms', declaredOrigin: 'HYDERABAD_METRO_PROVIDER' as const,
  importedAt: '2026-01-03T00:00:00.000Z',
};

function ingest(csvText: string, measurementType: HyderabadDemandMeasurementType, columnMapping: HyderabadDemandColumnMapping, extra: Partial<Parameters<typeof ingestHyderabadPassengerDemandCsv>[0]> = {}) {
  return ingestHyderabadPassengerDemandCsv({ csvText, metadata, measurementType, columnMapping, network, ...extra });
}

test('maps parent and platform identifiers by GTFS IDs and retains Hyderabad timezone provenance', () => {
  const report = ingest(
    'time,count,station\n2026-01-01T09:00:00,0,A1\n2026-01-01T11:00:00,22,B',
    'STATION_ENTRIES', { timestamp: 'time', passengerCount: 'count', stationId: 'station' },
  );
  assert.equal(report.acceptedRows, 2);
  assert.equal(report.acceptedRecords[0].timestampUtc, '2026-01-01T03:30:00.000Z');
  assert.equal(report.acceptedRecords[0].passengerCount, 0);
  assert.equal(report.acceptedRecords[0].stationId, 'A');
  assert.equal(report.acceptedRecords[1].stationId, 'B');
  assert.equal(report.metadata.operatingTimezone, 'Asia/Kolkata');
  assert.equal(report.metadata.sourceVerificationStatus, 'UNVERIFIED');
  assert.equal(report.metadata.transportSystem, 'HMRL');
  assert.equal(report.metadata.networkRegistrySystem, 'HMRL');
  assert.equal(report.metadata.geography, 'HYDERABAD');
  assert.equal(report.qualityStatus, 'VALID');
  assert.equal(report.stationMappings.find((item) => item.sourceStationId === 'A1')?.mappingMethod, 'PLATFORM_PARENT_ID');
  assert.equal(report.stationMappings.find((item) => item.sourceStationId === 'B')?.mappingMethod, 'EXACT_PARENT_STATION_ID');
  assert.equal(report.missingIntervalCount, 0);
  assert.ok(report.warnings.some((warning) => warning.includes('not been independently verified')));
});

test('refuses to ingest a non-HMRL GTFS registry into the separate HMRL workspace', () => {
  assert.throws(() => ingestHyderabadPassengerDemandCsv({
    csvText: 'time,count,station\\n2026-01-01T09:00:00Z,1,A', metadata, measurementType: 'STATION_ENTRIES',
    columnMapping: { timestamp: 'time', passengerCount: 'count', stationId: 'station' },
    network: { ...network, metadata: { ...network.metadata, agencyId: 'BMRCL' } },
  }), /bound to the HMRL GTFS network/);
});

test('keeps an external proxy source identity unknown while recording HMRL only as the matching registry', () => {
  const report = ingest('time,count,station\\n2026-01-01T09:00:00Z,1,A', 'STATION_ENTRIES', {
    timestamp: 'time', passengerCount: 'count', stationId: 'station',
  }, { metadata: { ...metadata, declaredOrigin: 'EXTERNAL_PROXY' } });
  assert.equal(report.metadata.transportSystem, 'UNKNOWN');
  assert.equal(report.metadata.networkRegistrySystem, 'HMRL');
  assert.equal(createHyderabadXgboostCompatibilityPreview(report).schemaCompatible, false);
});

test('reports absent hourly intervals as unknown without creating zero-count rows', () => {
  const report = ingest([
    'time,count,station',
    '2026-01-01T09:00:00+05:30,10,A',
    '2026-01-01T11:00:00+05:30,12,A',
  ].join('\n'), 'STATION_ENTRIES', { timestamp: 'time', passengerCount: 'count', stationId: 'station' });
  assert.equal(report.acceptedRows, 2);
  assert.equal(report.missingIntervalCount, 1);
  assert.deepEqual(report.missingIntervalSamples, ['2026-01-01T04:30:00.000Z']);
  assert.equal(report.acceptedRecords.some((record) => record.passengerCount === 0), false);
});

test('separates OD records and detects duplicates using origin-destination identity', () => {
  const report = ingest([
    'time,count,origin,destination',
    '2026-01-01T09:00:00,8,A,B',
    '2026-01-01T09:00:00,5,A,C',
    '2026-01-01T09:00:00,8,A,B',
  ].join('\n'), 'OD_JOURNEYS', {
    timestamp: 'time', passengerCount: 'count', originStationId: 'origin', destinationStationId: 'destination',
  });
  assert.equal(report.acceptedRows, 2);
  assert.equal(report.duplicateRows, 1);
  assert.equal(report.acceptedRecords[0].measurementType, 'OD_JOURNEYS');
  assert.deepEqual(report.acceptedRecords.map((record) => [record.originStationId, record.destinationStationId]), [['A', 'B'], ['A', 'C']]);
  assert.equal(report.qualityStatus, 'INVALID');
});

test('rejects negative or missing counts, bad timestamps, and ambiguous date-only mappings while preserving explicit zero', () => {
  const report = ingest([
    'date,hour,count,station',
    '01/02/2026,9,10,A',
    '2026-01-01,9,-1,A',
    '2026-01-01,10,,A',
    '2026-01-01,11,0,A',
    '2026-01-01,24,3,A',
  ].join('\n'), 'STATION_ENTRIES', { date: 'date', hour: 'hour', passengerCount: 'count', stationId: 'station' });
  assert.equal(report.acceptedRows, 1);
  assert.equal(report.acceptedRecords[0].passengerCount, 0);
  assert.ok(report.rejectedRecords.some((row) => row.code.includes('INVALID_TIMESTAMP')));
  assert.ok(report.rejectedRecords.some((row) => row.code.includes('NEGATIVE_PASSENGER_COUNT')));
  assert.ok(report.rejectedRecords.some((row) => row.code.includes('MISSING_REQUIRED_VALUE')));
  assert.ok(report.rejectedRecords.some((row) => row.sourceRow === 2));
  assert.equal(report.qualityStatus, 'INVALID');
});

test('reports unknown and conflicting station mappings instead of matching by station name', () => {
  const unknown = ingest('time,count,station\n2026-01-01T09:00:00Z,4,UNRELATED', 'STATION_ENTRIES', {
    timestamp: 'time', passengerCount: 'count', stationId: 'station',
  });
  assert.equal(unknown.acceptedRows, 0);
  assert.equal(unknown.unknownStationRows, 1);
  assert.ok(unknown.rejectedRecords.some((row) => row.code === 'UNKNOWN_STATION_IDENTIFIER'));

  const ambiguous = ingest('time,count,station\n2026-01-01T09:00:00Z,4,EXT-1', 'STATION_ENTRIES', {
    timestamp: 'time', passengerCount: 'count', stationId: 'station',
  }, { stationMappings: [
    { sourceStationId: 'EXT-1', canonicalStationId: 'A', mappingMethod: 'USER_CONFIRMED', sourceReference: 'ref-1' },
    { sourceStationId: 'EXT-1', canonicalStationId: 'B', mappingMethod: 'USER_CONFIRMED', sourceReference: 'ref-2' },
  ] });
  assert.equal(ambiguous.unknownStationRows, 1);
  assert.ok(ambiguous.rejectedRecords.some((row) => row.code === 'AMBIGUOUS_STATION_MAPPING'));
});

test('rejects rows whose declared measurement type conflicts with the selected import type', () => {
  const report = ingest([
    'time,count,station,measure',
    '2026-01-01T09:00:00Z,10,A,station entries',
    '2026-01-01T10:00:00Z,7,A,station exits',
  ].join('\n'), 'STATION_ENTRIES', {
    timestamp: 'time', passengerCount: 'count', stationId: 'station', measurementType: 'measure',
  });
  assert.equal(report.acceptedRows, 1);
  assert.ok(report.rejectedRecords.some((row) => row.code === 'INCONSISTENT_MEASUREMENT_TYPE'));
  assert.equal(report.qualityStatus, 'INVALID');
});

test('validates directed route-segment measurements against actual GTFS connections', () => {
  const report = ingest([
    'time,count,route,from,to',
    '2026-01-01T09:00:00+05:30,10,R1,A,B',
    '2026-01-01T09:00:00+05:30,6,R1,A,C',
  ].join('\n'), 'ROUTE_SEGMENT_PASSENGERS', {
    timestamp: 'time', passengerCount: 'count', routeId: 'route', fromStationId: 'from', toStationId: 'to',
  });
  assert.equal(report.acceptedRows, 1);
  assert.equal(report.acceptedRecords[0].fromStationId, 'A');
  assert.equal(report.acceptedRecords[0].toStationId, 'B');
  assert.equal(report.acceptedRecords[0].timestampUtc, '2026-01-01T03:30:00.000Z');
  assert.ok(report.rejectedRecords.some((row) => row.code === 'INVALID_ROUTE_SEGMENT'));
});

test('does not prepare HMRL-registry data as an MMTS XGBoost input', () => {
  const report = ingest('time,count,station\n2026-01-01T09:00:00+05:30,10,A', 'STATION_ENTRIES', {
    timestamp: 'time', passengerCount: 'count', stationId: 'station',
  });
  const preview = createHyderabadXgboostCompatibilityPreview(report);
  assert.equal(preview.schemaCompatible, false);
  assert.equal(preview.modelExecutionStarted, false);
  assert.equal(preview.records.length, 0);
  assert.match(preview.reason, /separate HMRL registry/);
  const od = ingest('time,count,origin,destination\n2026-01-01T09:00:00+05:30,10,A,B', 'OD_JOURNEYS', {
    timestamp: 'time', passengerCount: 'count', originStationId: 'origin', destinationStationId: 'destination',
  });
  assert.equal(createHyderabadXgboostCompatibilityPreview(od).schemaCompatible, false);
});

test('requires explicit mapped columns and preserves dataset metadata and import identity', () => {
  const report = ingest('time,count\n2026-01-01T09:00:00Z,10', 'STATION_ENTRIES', {
    timestamp: 'time', passengerCount: 'count', stationId: 'missing-column',
  });
  assert.equal(report.qualityStatus, 'INVALID');
  assert.ok(report.validationErrors[0].includes('missing-column'));
  const complete = ingest('time,count,station\n2026-01-01T09:00:00Z,10,A', 'STATION_ENTRIES', {
    timestamp: 'time', passengerCount: 'count', stationId: 'station',
  });
  assert.equal(complete.metadata.sourceFilename, 'fixture.csv');
  assert.equal(complete.metadata.provider, 'Declared HMRL provider');
  assert.equal(complete.metadata.datasetId, 'hyderabad-demand:fixture.csv:2026-01-03T00:00:00.000Z');
});

test('reports an invalid timezone offset and malformed CSV without producing accepted rows', () => {
  const invalidZone = ingest('time,count,station\n2026-01-01T09:00:00+99:00,10,A', 'STATION_ENTRIES', {
    timestamp: 'time', passengerCount: 'count', stationId: 'station',
  });
  assert.equal(invalidZone.acceptedRows, 0);
  assert.ok(invalidZone.rejectedRecords.some((row) => row.code.includes('INVALID_TIMESTAMP')));
  const malformed = ingest('time,count,station\n2026-01-01T09:00:00,"10,A', 'STATION_ENTRIES', {
    timestamp: 'time', passengerCount: 'count', stationId: 'station',
  });
  assert.equal(malformed.qualityStatus, 'INVALID');
  assert.equal(malformed.acceptedRows, 0);
  assert.ok(malformed.validationErrors.length > 0);
});
