import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { createRouteAnalysisNetworkView, ingestHyderabadMetroGtfs, type HyderabadGtfsSourceFiles } from './hyderabadMetroGtfs';

function fixture(overrides: Partial<HyderabadGtfsSourceFiles> = {}): HyderabadGtfsSourceFiles {
  return {
    agency: 'agency_id,agency_name,agency_url,agency_timezone\nHMRL,Hyderabad Metro,https://example.test,Asia/Kolkata\n',
    routes: 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,HMRL,C1,Line One,1\n',
    stops: [
      'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,platform_code',
      'A,Alpha,17.4,78.4,1,,',
      'A1,Alpha Platform 1,17.4,78.4,0,A,1',
      'A2,Alpha Platform 2,17.4,78.4,0,A,2',
      'B,Beta,17.5,78.5,1,,',
      'B1,Beta Platform 1,17.5,78.5,0,B,1',
      'C,Gamma,17.6,78.6,1,,',
      'C1,Gamma Platform 1,17.6,78.6,0,C,1',
    ].join('\n'),
    trips: [
      'route_id,service_id,trip_id,direction_id,trip_headsign,shape_id',
      'R1,WK,T1,0,Gamma,S1',
      'R1,WK,T2,0,Gamma,S1',
      'R1,WK,T3,0,Beta,S1',
      'R1,WK,T4,1,Alpha,S1',
    ].join('\n'),
    stopTimes: [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,timepoint,shape_dist_traveled',
      'T1,06:00:00,06:00:30,A1,1,1,0',
      'T1,06:05:00,06:05:30,B1,2,1,1',
      'T1,06:10:00,06:10:30,C1,3,1,2',
      'T2,06:20:00,06:20:30,A2,1,1,0',
      'T2,06:25:00,06:25:30,B1,2,1,1',
      'T2,06:30:00,06:30:30,C1,3,1,2',
      'T3,06:40:00,06:40:30,A1,1,1,0',
      'T3,06:45:00,06:45:30,B1,2,1,1',
      'T4,07:00:00,07:00:30,C1,1,1,0',
      'T4,07:05:00,07:05:30,B1,2,1,1',
      'T4,07:10:00,07:10:30,A1,3,1,2',
    ].join('\n'),
    calendar: 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,0,0,20261201,20300101\n',
    shapes: 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence,shape_dist_traveled\nS1,17.4,78.4,1,0\nS1,17.5,78.5,2,1\n',
    feedInfo: 'feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date\nOpen Data Telangana,https://data.telangana.gov.in/,en,20261103,20300101\n',
    ...overrides,
  };
}

test('parses quoted GTFS CSV fields through the existing CSV parser', () => {
  const network = ingestHyderabadMetroGtfs(fixture({
    routes: 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,HMRL,C1,"Line One, Main",1\n',
  }));
  assert.equal(network.routes[0].longName, 'Line One, Main');
  assert.equal(network.validation.status, 'VALID_WITH_WARNINGS');
});

test('maps platform IDs to parent station IDs and reuses station-path patterns while preserving platform variants', () => {
  const network = ingestHyderabadMetroGtfs(fixture());
  const forwardPatterns = network.routePatterns.filter((pattern) => pattern.directionId === '0');
  const fullPath = forwardPatterns.find((pattern) => pattern.orderedStationIds.join(',') === 'A,B,C');
  assert.ok(fullPath);
  assert.equal(fullPath.scheduledTripCount, 2);
  assert.equal(fullPath.platformStopSequenceVariants.length, 2);
  assert.equal(network.stationPlatformRelationships.length, 4);
  assert.equal(network.trips.find((trip) => trip.tripId === 'T1')?.directionId, '0');
  assert.equal(network.trips.find((trip) => trip.tripId === 'T4')?.directionId, '1');
  assert.equal(forwardPatterns.find((pattern) => pattern.orderedStationIds.join(',') === 'A,B')?.variationKind, 'SHORT_TURN_CANDIDATE');
});

test('preserves calendar service dates, weekday flags, timezone and scheduled trip counts', () => {
  const network = ingestHyderabadMetroGtfs(fixture());
  assert.equal(network.metadata.timezone, 'Asia/Kolkata');
  assert.equal(network.metadata.feedStartDate, '2026-11-03');
  assert.equal(network.metadata.feedEndDate, '2030-01-01');
  assert.equal(network.serviceCalendars[0].weekdays.monday, true);
  assert.equal(network.serviceCalendars[0].weekdays.saturday, false);
  assert.equal(network.serviceCalendars[0].scheduledTripCount, 4);
  assert.ok(network.validation.issues.some((item) => item.code === 'NO_SERVICE_EXCEPTIONS' && item.severity === 'WARNING'));
});

test('reports missing files, malformed identifiers, foreign keys, times and stop sequences without silently accepting rows', () => {
  const invalid = fixture({
    trips: 'route_id,service_id,trip_id,direction_id\nUNKNOWN,NO_SERVICE,T1,2\n',
    stopTimes: 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,25:60:00,,MISSING,one\nT1,06:00:00,06:00:00,A1,1\n',
    calendar: 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,0,0,0,0,0,0,20260230,20250101\n',
    shapes: undefined,
  });
  const network = ingestHyderabadMetroGtfs(invalid);
  assert.equal(network.validation.status, 'INVALID');
  assert.ok(network.validation.issues.some((item) => item.code === 'UNKNOWN_ROUTE'));
  assert.ok(network.validation.issues.some((item) => item.code === 'UNKNOWN_SERVICE'));
  assert.ok(network.validation.issues.some((item) => item.code === 'MALFORMED_ARRIVAL_TIME'));
  assert.ok(network.validation.issues.some((item) => item.code === 'UNKNOWN_PLATFORM_STOP'));
  assert.ok(network.validation.issues.some((item) => item.code === 'INVALID_STOP_SEQUENCE'));
  assert.ok(network.validation.rejectedRecordCount > 0);
  assert.ok(network.validation.issues.some((item) => item.code === 'MISSING_REQUIRED_FILE' && item.file === 'shapes.txt') === false);
});

test('reports missing required files and missing required columns as fatal input errors', () => {
  const missing = ingestHyderabadMetroGtfs(fixture({ routes: undefined }));
  assert.equal(missing.validation.status, 'INVALID');
  assert.ok(missing.validation.issues.some((item) => item.code === 'MISSING_REQUIRED_FILE' && item.file === 'routes.txt'));
  const columns = ingestHyderabadMetroGtfs(fixture({ routes: 'route_id\nR1\n' }));
  assert.ok(columns.validation.issues.some((item) => item.code === 'MISSING_REQUIRED_COLUMNS'));
  assert.equal(columns.validation.files.find((file) => file.file === 'routes.txt')?.rejectedRows, 1);
});

test('rejects a trip whose stop-time order moves backward in service-day time', () => {
  const network = ingestHyderabadMetroGtfs(fixture({
    trips: 'route_id,service_id,trip_id,direction_id\nR1,WK,T1,0\n',
    stopTimes: [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
      'T1,06:00:00,06:10:00,A1,1',
      'T1,06:05:00,06:06:00,B1,2',
    ].join('\n'),
    shapes: undefined,
  }));
  assert.ok(network.validation.issues.some((item) => item.code === 'NON_MONOTONIC_TRIP_TIME'));
  assert.ok(network.validation.issues.some((item) => item.code === 'TRIP_PATTERN_INCOMPLETE'));
  assert.equal(network.trips.length, 0);
  assert.equal(network.routePatterns.length, 0);
});

test('rejects duplicate identifiers and invalid parent-station relationships with source locations', () => {
  const network = ingestHyderabadMetroGtfs(fixture({
    routes: 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,HMRL,C1,Line One,1\nR1,HMRL,C1,Duplicate,1\nR1,HMRL,C1,Third duplicate,1\n',
    stops: [
      'stop_id,stop_name,location_type,parent_station,platform_code',
      'A,Alpha,1,,',
      'A1,Platform 1,0,A,1',
      'B,Beta,1,,',
      'B1,Platform 1,0,B1,1',
      'C,Gamma,1,,',
      'C1,Platform 1,0,C,1',
    ].join('\n'),
  }));
  const duplicateIssues = network.validation.issues.filter((item) => item.code === 'DUPLICATE_IDENTIFIER');
  assert.equal(duplicateIssues.length, 3);
  assert.ok(network.validation.issues.some((item) => item.code === 'INVALID_PLATFORM_PARENT' && item.row === 5));
  assert.equal(network.routes.length, 0);
});

test('loads and validates the preserved Hyderabad GTFS snapshot statistics', () => {
  const directory = resolve(process.cwd(), 'data/raw/hmrl_gtfs/2026-12-01');
  const read = (name: string) => readFileSync(resolve(directory, name), 'utf8');
  const network = ingestHyderabadMetroGtfs({
    agency: read('agency.txt'), routes: read('routes.txt'), stops: read('stops.txt'), trips: read('trips.txt'),
    stopTimes: read('stop_times.txt'), calendar: read('calendar.txt'), shapes: read('shapes.txt'),
    fareAttributes: read('fare_attributes.txt'), fareRules: read('fare_rules.txt'), feedInfo: read('feed_info.txt'),
  });
  assert.deepEqual(network.routes.map((route) => route.routeId).sort(), ['BLUE', 'GREEN', 'RED']);
  assert.equal(network.parentStations.length, 57);
  assert.equal(network.platformStops.length, 117);
  assert.equal(network.trips.length, 2839);
  assert.equal(network.scheduledStopTimes.length, 61558);
  assert.deepEqual(network.serviceCalendars.map((item) => item.serviceId).sort(), ['SA', 'SU', 'WK']);
  assert.equal(network.metadata.timezone, 'Asia/Kolkata');
  assert.equal(network.validation.status, 'VALID_WITH_WARNINGS');
  assert.equal(network.validation.errorCount, 0);
  assert.ok(network.routePatterns.some((pattern) => pattern.directionId === '0'));
  assert.ok(network.routePatterns.some((pattern) => pattern.directionId === '1'));
  const view = createRouteAnalysisNetworkView(network);
  assert.equal(view.routes.reduce((sum, route) => sum + route.scheduledTripCount, 0), 2839);
  assert.equal(view.patterns.length, network.routePatterns.length);
  assert.ok(view.patterns.every((pattern) => pattern.stationNames.length === pattern.pattern.orderedStationIds.length));
  assert.ok(view.patterns.every((pattern) => pattern.pattern.directionId === '0' || pattern.pattern.directionId === '1'));
});
