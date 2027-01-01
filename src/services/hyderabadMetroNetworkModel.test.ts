import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { ingestHyderabadMetroGtfs, type HyderabadGtfsSourceFiles } from './hyderabadMetroGtfs';
import { buildHyderabadMetroNetworkModel } from './hyderabadMetroNetworkModel';

function fixture(overrides: Partial<HyderabadGtfsSourceFiles> = {}): HyderabadGtfsSourceFiles {
  return {
    agency: 'agency_id,agency_name,agency_url,agency_timezone\nHMRL,Hyderabad Metro,https://example.test,Asia/Kolkata\n',
    routes: 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,HMRL,C1,Line One,1\n',
    stops: [
      'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,platform_code',
      'A,Alpha,17.4,78.4,1,,', 'A1,Alpha Platform 1,17.4,78.4,0,A,1', 'A2,Alpha Platform 2,17.4,78.4,0,A,2',
      'B,Beta,17.5,78.5,1,,', 'B1,Beta Platform 1,17.5,78.5,0,B,1',
      'C,Gamma,17.6,78.6,1,,', 'C1,Gamma Platform 1,17.6,78.6,0,C,1',
      'X,Beta,17.7,78.7,1,,', 'X1,Beta Platform 1,17.7,78.7,0,X,1',
    ].join('\n'),
    trips: [
      'route_id,service_id,trip_id,direction_id,trip_headsign,shape_id',
      'R1,WK,T1,0,Gamma,S1', 'R1,WK,T2,0,Gamma,S1', 'R1,WK,T3,0,Beta,S1', 'R1,WK,T4,1,Alpha,S1',
    ].join('\n'),
    stopTimes: [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,timepoint,shape_dist_traveled',
      'T1,06:00:00,06:00:30,A1,1,1,0', 'T1,06:05:00,06:05:30,B1,2,1,1', 'T1,06:10:00,06:10:30,C1,3,1,2',
      'T2,06:20:00,06:20:30,A2,1,1,0', 'T2,06:25:00,06:25:30,B1,2,1,1', 'T2,06:30:00,06:30:30,C1,3,1,2',
      'T3,06:40:00,06:40:30,A1,1,1,0', 'T3,06:45:00,06:45:30,B1,2,1,1',
      'T4,07:00:00,07:00:30,C1,1,1,0', 'T4,07:05:00,07:05:30,B1,2,1,1', 'T4,07:10:00,07:10:30,A1,3,1,2',
    ].join('\n'),
    calendar: 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,0,0,20261201,20300101\n',
    shapes: 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence,shape_dist_traveled\nS1,17.4,78.4,1,0\nS1,17.5,78.5,2,1\n',
    feedInfo: 'feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date\nOpen Data Telangana,https://data.telangana.gov.in/,en,20261103,20300101\n',
    ...overrides,
  };
}

test('models canonical parent stations and maps platform stops without merging equal names', () => {
  const network = ingestHyderabadMetroGtfs(fixture());
  const model = buildHyderabadMetroNetworkModel(network);
  const betaStations = model.stations.filter((station) => station.name === 'Beta');
  assert.deepEqual(betaStations.map((station) => station.stationId), ['B', 'X']);
  assert.deepEqual(model.stations.find((station) => station.stationId === 'A')?.platformStopIds, ['A1', 'A2']);
  assert.ok(model.stations.every((station) => station.interchange === false));
});

test('builds route corridors, direction paths, terminals, variations and directed station connections', () => {
  const model = buildHyderabadMetroNetworkModel(ingestHyderabadMetroGtfs(fixture()));
  const corridor = model.corridors[0];
  assert.equal(corridor.routeId, 'R1');
  assert.equal(corridor.stationCount, 3);
  assert.equal(corridor.scheduledTripCount, 4);
  const forward = model.routePatterns.find((pattern) => pattern.directionId === '0' && pattern.orderedStationIds.join(',') === 'A,B,C');
  const reverse = model.routePatterns.find((pattern) => pattern.directionId === '1');
  assert.ok(forward);
  assert.ok(reverse);
  assert.equal(forward.originStationId, 'A');
  assert.equal(forward.terminalStationId, 'C');
  assert.equal(reverse.originStationId, 'C');
  assert.equal(reverse.terminalStationId, 'A');
  assert.equal(forward.tripIds.length, 2);
  assert.equal(forward.platformStopSequenceVariants.length, 2);
  assert.equal(model.directions.length, 2);
  assert.ok(model.connections.some((connection) => connection.fromStationId === 'A' && connection.toStationId === 'B' && connection.directionId === '0'));
  assert.ok(model.connections.some((connection) => connection.fromStationId === 'B' && connection.toStationId === 'A' && connection.directionId === '1'));
  assert.equal(model.connections.filter((connection) => connection.fromStationId === 'A' && connection.toStationId === 'B').length, 1);
});

test('identifies shared station IDs as interchange evidence while keeping route edges separate', () => {
  const source = fixture({
    routes: 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,HMRL,C1,Line One,1\nR2,HMRL,C2,Line Two,1\n',
    trips: [
      'route_id,service_id,trip_id,direction_id,trip_headsign,shape_id',
      'R1,WK,T1,0,Gamma,S1', 'R1,WK,T2,0,Gamma,S1', 'R1,WK,T3,0,Beta,S1', 'R1,WK,T4,1,Alpha,S1', 'R2,WK,T5,0,Gamma,S1',
    ].join('\n'),
    stopTimes: [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,timepoint,shape_dist_traveled',
      'T1,06:00:00,06:00:30,A1,1,1,0', 'T1,06:05:00,06:05:30,B1,2,1,1', 'T1,06:10:00,06:10:30,C1,3,1,2',
      'T2,06:20:00,06:20:30,A2,1,1,0', 'T2,06:25:00,06:25:30,B1,2,1,1', 'T2,06:30:00,06:30:30,C1,3,1,2',
      'T3,06:40:00,06:40:30,A1,1,1,0', 'T3,06:45:00,06:45:30,B1,2,1,1',
      'T4,07:00:00,07:00:30,C1,1,1,0', 'T4,07:05:00,07:05:30,B1,2,1,1', 'T4,07:10:00,07:10:30,A1,3,1,2',
      'T5,08:00:00,08:00:30,X1,1,1,0', 'T5,08:05:00,08:05:30,C1,2,1,1',
    ].join('\n'),
  });
  const model = buildHyderabadMetroNetworkModel(ingestHyderabadMetroGtfs(source));
  const stationC = model.stations.find((station) => station.stationId === 'C');
  assert.deepEqual(stationC?.routeIds, ['R1', 'R2']);
  assert.equal(stationC?.interchange, true);
  assert.equal(stationC?.interchangeEvidence, 'SHARED_GTFS_PARENT_STATION_ID');
  assert.deepEqual(model.interchangeStationIds, ['C']);
  assert.ok(model.connections.some((connection) => connection.routeId === 'R1' && connection.fromStationId === 'B' && connection.toStationId === 'C'));
  assert.ok(model.connections.some((connection) => connection.routeId === 'R2' && connection.fromStationId === 'X' && connection.toStationId === 'C'));
  assert.equal(model.connections.some((connection) => connection.routeId === 'R1' && connection.fromStationId === 'X'), false);
});

test('reports and excludes a pattern with missing station relationships without mutating source records', () => {
  const network = ingestHyderabadMetroGtfs(fixture());
  const before = JSON.stringify(network);
  const broken = {
    ...network,
    routePatterns: network.routePatterns.map((pattern, index) => index === 0 ? { ...pattern, orderedStationIds: ['MISSING', ...pattern.orderedStationIds.slice(1)] } : pattern),
  };
  const model = buildHyderabadMetroNetworkModel(broken);
  assert.ok(model.issues.some((issue) => issue.code === 'PATTERN_UNKNOWN_STATION'));
  assert.ok(model.issues.some((issue) => issue.code === 'PLATFORM_STATION_MISMATCH'));
  assert.equal(model.routePatterns.length, broken.routePatterns.length - 1);
  assert.equal(JSON.stringify(network), before);
});

test('builds the network model from the preserved Hyderabad GTFS feed', () => {
  const directory = resolve(process.cwd(), 'data/raw/hmrl_gtfs/2026-12-01');
  const read = (name: string) => readFileSync(resolve(directory, name), 'utf8');
  const network = ingestHyderabadMetroGtfs({
    agency: read('agency.txt'), routes: read('routes.txt'), stops: read('stops.txt'), trips: read('trips.txt'),
    stopTimes: read('stop_times.txt'), calendar: read('calendar.txt'), shapes: read('shapes.txt'),
    fareAttributes: read('fare_attributes.txt'), fareRules: read('fare_rules.txt'), feedInfo: read('feed_info.txt'),
  });
  const model = buildHyderabadMetroNetworkModel(network);
  assert.equal(model.status, 'VALID_WITH_WARNINGS');
  assert.equal(model.corridors.length, 3);
  assert.equal(model.stations.length, 57);
  assert.equal(model.routePatterns.length, 37);
  assert.equal(model.directions.length, 6);
  assert.equal(model.routePatterns.reduce((sum, pattern) => sum + pattern.scheduledTripCount, 0), 2839);
  assert.equal(model.connections.length, new Set(model.connections.map((edge) => edge.connectionId)).size);
  assert.ok(model.connections.every((edge) => model.stations.some((station) => station.stationId === edge.fromStationId) && model.stations.some((station) => station.stationId === edge.toStationId)));
});
