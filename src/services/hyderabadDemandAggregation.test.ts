import assert from 'node:assert/strict';
import test from 'node:test';
import { ingestHyderabadMetroGtfs, type HyderabadGtfsSourceFiles } from './hyderabadMetroGtfs';
import { ingestHyderabadPassengerDemandCsv } from './hyderabadDemandIngestion';
import { aggregateHyderabadCorridorDemand, aggregateHyderabadStationDemand, compareHyderabadStationEntriesAndExits } from './hyderabadDemandAggregation';
import { buildHyderabadMetroNetworkModel } from './hyderabadMetroNetworkModel';
import { clearHyderabadDemandReport, getHyderabadDemandReports, getLatestHyderabadDemandReport, publishHyderabadDemandReport, subscribeHyderabadDemandReport } from './hyderabadDemandSession';

// Synthetic unit-test fixtures only; these do not represent actual Hyderabad Metro passenger observations.
const source: HyderabadGtfsSourceFiles = {
  agency: 'agency_id,agency_name,agency_url,agency_timezone\nHMRL,Fixture,https://fixture.invalid,Asia/Kolkata\n',
  routes: 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,HMRL,Blue,Fixture Blue,1\nR2,HMRL,Red,Fixture Red,1\n',
  stops: 'stop_id,stop_name,location_type,parent_station,platform_code\nA,Shared Fixture,1,,\nA1,Shared Platform,0,A,1\nB,Fixture B,1,,\nB1,Fixture B Platform,0,B,1\nC,Fixture C,1,,\nC1,Fixture C Platform,0,C,1\n',
  trips: 'route_id,service_id,trip_id,direction_id\nR1,WK,T1,0\nR2,WK,T2,0\n',
  stopTimes: [
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
    'T1,06:00:00,06:00:00,A1,1', 'T1,06:10:00,06:10:00,B1,2',
    'T2,07:00:00,07:00:00,A1,1', 'T2,07:10:00,07:10:00,C1,2',
  ].join('\n'),
  calendar: 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,0,0,20260101,20300101\n',
};
const graph = buildHyderabadMetroNetworkModel(ingestHyderabadMetroGtfs(source));
const meta = {
  datasetName: 'Demand aggregation fixture', provider: 'Unit tests', sourceReference: 'fixture-only', sourceFilename: 'fixture.csv',
  collectionStart: '2026-01-01', collectionEnd: '2026-01-02', measurementDefinition: 'Fixture measure',
  geographicCoverage: 'Fixture stations', granularityMinutes: 60, licenseStatus: 'DOCUMENTED' as const,
  licenseReference: 'Fixture only', declaredOrigin: 'HYDERABAD_METRO_PROVIDER' as const, importedAt: '2026-01-03T00:00:00.000Z',
};
const snapshot = 'fixture-network-v1';

function ingest(csvText: string, measurementType: 'STATION_ENTRIES' | 'STATION_EXITS' | 'OD_JOURNEYS' | 'ROUTE_SEGMENT_PASSENGERS') {
  const mapping = measurementType === 'OD_JOURNEYS'
    ? { timestamp: 'time', passengerCount: 'count', originStationId: 'origin', destinationStationId: 'destination' }
    : measurementType === 'ROUTE_SEGMENT_PASSENGERS'
      ? { timestamp: 'time', passengerCount: 'count', routeId: 'route', fromStationId: 'from', toStationId: 'to' }
      : { timestamp: 'time', passengerCount: 'count', stationId: 'station' };
  return ingestHyderabadPassengerDemandCsv({ csvText, metadata: meta, measurementType, columnMapping: mapping, network: ingestHyderabadMetroGtfs(source), networkSnapshotReference: snapshot });
}

test('station aggregation preserves measure, time series, explicit zero, missing station and provenance', () => {
  const report = ingest([
    'time,count,station',
    '2026-01-01T09:00:00,10,A',
    '2026-01-01T09:00:00,0,B',
    '2026-01-01T10:00:00,4,A',
  ].join('\n'), 'STATION_ENTRIES');
  const result = aggregateHyderabadStationDemand(report, graph, { unit: 'HOURLY' });
  assert.equal(result.metadata.measurementTypes[0], 'STATION_ENTRIES');
  assert.equal(result.metadata.networkSnapshotReference, snapshot);
  assert.equal(result.metadata.valueKind, 'OBSERVED');
  assert.equal(result.networkWideDistinctObservedValue, 14);
  assert.equal(result.quality.stationsWithObservations, 2);
  assert.equal(result.quality.stationsWithoutObservations, 1);
  assert.equal(result.quality.stationCoveragePercent, 66.67);
  assert.equal(result.quality.corridorsWithObservations, 2);
  assert.equal(result.quality.explicitZeroObservations, 1);
  assert.equal(result.quality.sharedStationRecords, 2);
  assert.equal(result.summaries.find((row) => row.stationId === 'A')?.observedValue, 14);
  assert.equal(result.summaries.find((row) => row.stationId === 'A')?.sharedStation, true);
  assert.equal(result.summaries.find((row) => row.stationId === 'B')?.explicitZeroObservationCount, 1);
  assert.equal(result.timeSeries.length, 3);
  assert.equal(result.sharedStations[0]?.stationId, 'A');
});

test('shared station corridor totals overlap while network-wide total counts its record once', () => {
  const report = ingest('time,count,station\n2026-01-01T09:00:00,10,A\n2026-01-01T09:00:00,5,B\n2026-01-01T09:00:00,3,C', 'STATION_ENTRIES');
  const result = aggregateHyderabadCorridorDemand(report, graph, { unit: 'DAILY' });
  const blue = result.summaries.find((row) => row.corridorId === 'R1');
  const red = result.summaries.find((row) => row.corridorId === 'R2');
  assert.equal(blue?.observedValue, 15);
  assert.equal(red?.observedValue, 13);
  assert.deepEqual(blue?.sharedStationIds, ['A']);
  assert.equal(result.corridorTotalsMayOverlapAtSharedStations, true);
  assert.equal(result.networkWideDistinctObservedValue, 18);
  assert.equal(result.quality.stationCoveragePercent, 100);
  assert.equal(result.quality.corridorCoveragePercent, 100);
});

test('OD corridor results report endpoint marginals without assigning journeys to routes', () => {
  const report = ingest('time,count,origin,destination\n2026-01-01T09:00:00,8,A,B', 'OD_JOURNEYS');
  const result = aggregateHyderabadCorridorDemand(report, graph, { unit: 'HOURLY' });
  const blue = result.summaries.find((row) => row.corridorId === 'R1');
  const red = result.summaries.find((row) => row.corridorId === 'R2');
  assert.equal(blue?.observedValue, null);
  assert.equal(blue?.odOriginEndpointJourneys, 8);
  assert.equal(blue?.odDestinationEndpointJourneys, 8);
  assert.equal(red?.odOriginEndpointJourneys, 8);
  assert.equal(red?.odDestinationEndpointJourneys, null);
  assert.equal(result.networkWideDistinctObservedValue, null);
  assert.equal(result.networkWideUniqueSourceRecordCount, 1);
  assert.equal(result.corridorTotalsMayOverlapAtSharedStations, true);
  assert.equal(result.timeSeries.length, 2);
});

test('explicit route-segment measurements aggregate only to their validated GTFS corridor', () => {
  const report = ingest('time,count,route,from,to\n2026-01-01T09:00:00,6,R1,A,B', 'ROUTE_SEGMENT_PASSENGERS');
  const result = aggregateHyderabadCorridorDemand(report, graph, { unit: 'HOURLY' });
  assert.equal(result.summaries.find((row) => row.corridorId === 'R1')?.observedValue, 6);
  assert.equal(result.summaries.find((row) => row.corridorId === 'R2')?.observedValue, null);
  assert.equal(result.networkWideDistinctObservedValue, null, 'segment counts cannot be summed into a unique network passenger total');
  assert.equal(result.corridorTotalsMayOverlapAtSharedStations, false);
});

test('a selected period with no observations remains unknown rather than becoming a zero count', () => {
  const report = ingest('time,count,station\n2026-01-01T09:00:00,0,A', 'STATION_ENTRIES');
  const request = { unit: 'CUSTOM_WINDOW' as const, windowStartUtc: '2026-01-02T00:00:00Z', windowEndUtc: '2026-01-03T00:00:00Z' };
  const stationResult = aggregateHyderabadStationDemand(report, graph, request);
  const corridorResult = aggregateHyderabadCorridorDemand(report, graph, request);
  assert.equal(stationResult.summaries.length, 0);
  assert.equal(stationResult.networkWideDistinctObservedValue, null);
  assert.equal(corridorResult.summaries.every((row) => row.observedValue === null), true);
  assert.equal(corridorResult.summaries.every((row) => row.odOriginEndpointJourneys === null && row.odDestinationEndpointJourneys === null), true);
  assert.equal(corridorResult.networkWideDistinctObservedValue, null);
});

test('entry and exit comparison aligns compatible periods without adding the measures', () => {
  const entries = ingest('time,count,station\n2026-01-01T09:00:00,10,A\n2026-01-01T10:00:00,4,A', 'STATION_ENTRIES');
  const exits = ingest('time,count,station\n2026-01-01T09:00:00,7,A\n2026-01-01T10:00:00,0,B', 'STATION_EXITS');
  const comparison = compareHyderabadStationEntriesAndExits(entries, exits, { unit: 'HOURLY' });
  const stationA = comparison.find((row) => row.stationId === 'A' && row.periodStartUtc === '2026-01-01T03:30:00.000Z');
  const stationB = comparison.find((row) => row.stationId === 'B');
  assert.equal(stationA?.entries, 10);
  assert.equal(stationA?.exits, 7);
  assert.equal(stationB?.entries, null);
  assert.equal(stationB?.exits, 0);
  assert.equal(stationA?.missingMeasureSemantics, 'NULL_MEANS_NO_OBSERVATION_NOT_ZERO');
  assert.deepEqual(stationA?.metadata.measurementTypes, ['STATION_ENTRIES', 'STATION_EXITS']);
  assert.throws(() => compareHyderabadStationEntriesAndExits(entries, ingest('time,count,station\n2026-01-01T09:00:00,2,A', 'STATION_ENTRIES'), { unit: 'HOURLY' }), /STATION_EXITS/);
});

test('OD endpoint aggregation stays labelled as derived OD and invalid station data is blocked', () => {
  const od = ingest('time,count,origin,destination\n2026-01-01T09:00:00,2,A,B', 'OD_JOURNEYS');
  const odResult = aggregateHyderabadStationDemand(od, graph, { unit: 'HOURLY' });
  assert.equal(odResult.metadata.measurementTypes[0], 'OD_JOURNEYS');
  assert.equal(odResult.metadata.aggregationMethod, 'OD_ENDPOINT_MARGINALS');
  assert.equal(odResult.metadata.valueKind, 'DERIVED_FROM_OBSERVED_ROWS');
  assert.equal(odResult.networkWideDistinctObservedValue, null);
  const invalid = ingest('time,count,station\n2026-01-01T09:00:00,-2,A', 'STATION_ENTRIES');
  assert.throws(() => aggregateHyderabadStationDemand(invalid, graph, { unit: 'HOURLY' }), /invalid or rejected rows/);
});

test('Route Analysis session handoff retains one latest validated report per measure and can clear independently', () => {
  clearHyderabadDemandReport();
  const entries = ingest('time,count,station\n2026-01-01T09:00:00,4,A', 'STATION_ENTRIES');
  const exits = ingest('time,count,station\n2026-01-01T09:00:00,3,A', 'STATION_EXITS');
  let notifications = 0;
  const unsubscribe = subscribeHyderabadDemandReport(() => { notifications += 1; });
  publishHyderabadDemandReport(entries);
  publishHyderabadDemandReport(exits);
  assert.equal(getHyderabadDemandReports().length, 2);
  assert.equal(getLatestHyderabadDemandReport()?.metadata.measurementType, 'STATION_EXITS');
  clearHyderabadDemandReport('STATION_ENTRIES');
  assert.deepEqual(getHyderabadDemandReports().map((report) => report.metadata.measurementType), ['STATION_EXITS']);
  assert.equal(notifications, 3);
  unsubscribe();
  clearHyderabadDemandReport();
});
