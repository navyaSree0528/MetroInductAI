import assert from 'node:assert/strict';
import test from 'node:test';
import { ingestHyderabadMetroGtfs } from './hyderabadMetroGtfs';
import { buildHyderabadMetroNetworkModel } from './hyderabadMetroNetworkModel';
import { ingestHyderabadPassengerDemandCsv } from './hyderabadDemandIngestion';
import {
  aggregateApprovedOdRouteAssignments,
  aggregateHyderabadDirectedSegmentFlows,
  discoverHyderabadOdRouteCandidates,
  summarizeDirectionCandidates,
} from './hyderabadDirectionSegmentAnalysis';
import type { HyderabadDemandIngestionReport } from '../types/hyderabadDemand';

// Clearly synthetic unit-test fixture. It is not HMRL passenger or operational data.
const feed = ingestHyderabadMetroGtfs({
  // The ingestion contract is bound to the HMRL network. Keep the station graph
  // synthetic and clearly test-only, while satisfying that transport-system guard.
  agency: 'agency_id,agency_name,agency_url,agency_timezone\nHMRL,Synthetic test fixture,https://fixture.invalid,Asia/Kolkata\n',
  routes: 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,HMRL,1,Fixture route one,1\nR2,HMRL,2,Fixture route two,1\n',
  stops: [
    'stop_id,stop_name,location_type,parent_station,platform_code',
    'A,Fixture A,1,,', 'A1,Platform A,0,A,1', 'B,Fixture B,1,,', 'B1,Platform B,0,B,1',
    'C,Fixture C,1,,', 'C1,Platform C,0,C,1', 'D,Fixture D,1,,', 'D1,Platform D,0,D,1',
    'E,Isolated fixture E,1,,',
  ].join('\n'),
  trips: [
    'route_id,service_id,trip_id,direction_id',
    'R1,WK,R1-0,0', 'R1,WK,R1-1,1', 'R2,WK,R2-0,0', 'R2,WK,R2-1,1',
  ].join('\n'),
  stopTimes: [
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
    'R1-0,06:00:00,06:00:00,A1,1', 'R1-0,06:05:00,06:05:00,B1,2', 'R1-0,06:10:00,06:10:00,C1,3',
    'R1-1,07:00:00,07:00:00,C1,1', 'R1-1,07:05:00,07:05:00,B1,2', 'R1-1,07:10:00,07:10:00,A1,3',
    'R2-0,08:00:00,08:00:00,A1,1', 'R2-0,08:05:00,08:05:00,B1,2', 'R2-0,08:10:00,08:10:00,D1,3',
    'R2-1,09:00:00,09:00:00,D1,1', 'R2-1,09:05:00,09:05:00,B1,2', 'R2-1,09:10:00,09:10:00,A1,3',
  ].join('\n'),
  calendar: 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,0,0,20260101,20300101\n',
});
const network = buildHyderabadMetroNetworkModel(feed);

const metadata = {
  datasetName: 'Direction analysis fixture', provider: 'Unit test', sourceReference: 'fixture-only', sourceFilename: 'direction-fixture.csv',
  collectionStart: '2026-01-01', collectionEnd: '2026-01-01', measurementDefinition: 'Synthetic fixture count for unit tests',
  geographicCoverage: 'Fixture stations only', granularityMinutes: 60, licenseStatus: 'DOCUMENTED' as const,
  licenseReference: 'Fixture only', declaredOrigin: 'SYNTHETIC_DEMONSTRATION' as const, importedAt: '2026-01-02T00:00:00.000Z',
};
const SNAPSHOT = 'fixture-network-snapshot';
const request = { unit: 'DAILY' as const };

function ingestOd(csvText: string): HyderabadDemandIngestionReport {
  return ingestHyderabadPassengerDemandCsv({
    csvText, metadata, measurementType: 'OD_JOURNEYS', network: feed, networkSnapshotReference: SNAPSHOT,
    columnMapping: { timestamp: 'time', passengerCount: 'count', originStationId: 'origin', destinationStationId: 'destination' },
  });
}

function ingestSegment(csvText: string): HyderabadDemandIngestionReport {
  return ingestHyderabadPassengerDemandCsv({
    csvText, metadata, measurementType: 'ROUTE_SEGMENT_PASSENGERS', network: feed, networkSnapshotReference: SNAPSHOT,
    columnMapping: { timestamp: 'time', passengerCount: 'count', routeId: 'route', fromStationId: 'from', toStationId: 'to' },
  });
}

function discover(report: HyderabadDemandIngestionReport, maximumCandidatePathsPerJourney?: number) {
  return discoverHyderabadOdRouteCandidates(report, network, {
    request,
    expectedNetworkSnapshotReference: SNAPSHOT,
    ...(maximumCandidatePathsPerJourney === undefined ? {} : { maximumCandidatePathsPerJourney }),
  });
}

test('discovers direction-preserving paths through consecutive GTFS edges and flags shared-station transfer alternatives', () => {
  const report = ingestOd('time,count,origin,destination\n2026-01-01T09:00:00+05:30,5,A,C');
  const analysis = discover(report);
  assert.equal(analysis.analysisStatus, 'AVAILABLE');
  assert.equal(analysis.totalOdJourneys, 1);
  assert.equal(analysis.candidateJourneyCount, 1);
  assert.equal(analysis.assignmentCoveragePercent, 0);
  const [journey] = analysis.records;
  assert.equal(journey.status, 'AMBIGUOUS');
  assert.equal(journey.candidates.length, 2);
  const direct = journey.candidates.find((candidate) => candidate.routeIds.length === 1)!;
  assert.deepEqual(direct.orderedStationIds, ['A', 'B', 'C']);
  assert.deepEqual(direct.directionIds, ['0']);
  assert.deepEqual(direct.segments.map((segment) => [segment.fromStationId, segment.toStationId]), [['A', 'B'], ['B', 'C']]);
  assert.deepEqual(direct.interchangeStationIds, ['A', 'B']);
  assert.equal(direct.assignmentStatus, 'CANDIDATE_ONLY_NOT_ASSIGNED');
  assert.deepEqual(journey.candidates.find((candidate) => candidate.routeIds.length > 1)?.routeIds, ['R2', 'R1']);
  assert.equal(report.metadata.sourceVerificationStatus, 'UNVERIFIED');
});

test('preserves multiple route candidates and reports isolated OD pairs without choosing arbitrarily', () => {
  const report = ingestOd([
    'time,count,origin,destination',
    '2026-01-01T09:00:00+05:30,3,A,B',
    '2026-01-01T10:00:00+05:30,2,A,E',
  ].join('\n'));
  const analysis = discover(report);
  const ambiguous = analysis.records.find((record) => record.sourceRow === 2)!;
  const noPath = analysis.records.find((record) => record.sourceRow === 3)!;
  assert.equal(ambiguous.status, 'AMBIGUOUS');
  assert.deepEqual(new Set(ambiguous.candidates.map((candidate) => candidate.routeIds[0])), new Set(['R1', 'R2']));
  assert.equal(noPath.status, 'NO_GTFS_PATH');
  assert.equal(analysis.ambiguousJourneyCount, 1);
  assert.equal(analysis.noPathJourneyCount, 1);
  assert.equal(analysis.unresolvedJourneyCount, 2);
  assert.equal(analysis.assignmentCoveragePercent, 0);
  assert.equal(analysis.candidatePathCoveragePercent, 50);
  assert.ok(summarizeDirectionCandidates(analysis, request).every((summary) => summary.candidateOnly));
});

test('groups candidate direction summaries by the selected time aggregation without assigning demand', () => {
  const report = ingestOd([
    'time,count,origin,destination',
    '2026-01-01T09:00:00+05:30,3,A,B',
    '2026-01-01T10:00:00+05:30,4,A,B',
  ].join('\n'));
  const analysis = discoverHyderabadOdRouteCandidates(report, network, { request: { unit: 'HOURLY' }, expectedNetworkSnapshotReference: SNAPSHOT });
  const summaries = summarizeDirectionCandidates(analysis, { unit: 'HOURLY' });
  assert.equal(new Set(summaries.map((summary) => summary.periodStartUtc)).size, 2);
  assert.equal(summaries.reduce((total, summary) => total + summary.candidatePassengerJourneyCount, 0), 14);
  assert.ok(summaries.every((summary) => summary.candidateOnly));
});

test('reports candidate truncation and independent path, direction, and segment candidate coverage', () => {
  const report = ingestOd('time,count,origin,destination\n2026-01-01T09:00:00+05:30,3,A,B');
  const analysis = discover(report, 1);
  assert.equal(analysis.records[0].status, 'CANDIDATE_LIMIT_REACHED');
  assert.equal(analysis.candidatePathCount, 1);
  assert.equal(analysis.candidatePathCoveragePercent, 100);
  assert.equal(analysis.directionCandidateCoveragePercent, 100);
  assert.equal(analysis.segmentCandidateCoveragePercent, 100);
  assert.equal(analysis.assignmentCoveragePercent, 0);
});

test('blocks mismatched network snapshots and invalid/duplicate source datasets', () => {
  const report = ingestOd('time,count,origin,destination\n2026-01-01T09:00:00+05:30,3,A,B');
  const mismatch = discoverHyderabadOdRouteCandidates(report, network, { request, expectedNetworkSnapshotReference: 'other-snapshot' });
  assert.equal(mismatch.analysisStatus, 'BLOCKED_NETWORK_SNAPSHOT_MISMATCH');
  const invalid = ingestOd([
    'time,count,origin,destination',
    '2026-01-01T09:00:00+05:30,3,A,B',
    '2026-01-01T09:00:00+05:30,3,A,B',
  ].join('\n'));
  assert.equal(invalid.qualityStatus, 'INVALID');
  assert.equal(discover(invalid).analysisStatus, 'BLOCKED_INVALID_DATASET');
  const invalidNetwork = { ...network, status: 'INVALID' as const };
  assert.equal(discoverHyderabadOdRouteCandidates(report, invalidNetwork, { request, expectedNetworkSnapshotReference: SNAPSHOT }).analysisStatus, 'BLOCKED_INVALID_NETWORK');
  assert.throws(() => discoverHyderabadOdRouteCandidates(ingestSegment('time,count,route,from,to\n2026-01-01T09:00:00Z,3,R1,A,B'), network, { request, expectedNetworkSnapshotReference: SNAPSHOT }), /OD_JOURNEYS/);
});

test('filters candidate records by start-inclusive and end-exclusive custom windows', () => {
  const report = ingestOd([
    'time,count,origin,destination',
    '2026-01-01T09:00:00+05:30,3,A,B',
    '2026-01-01T10:00:00+05:30,4,A,C',
  ].join('\n'));
  const analysis = discoverHyderabadOdRouteCandidates(report, network, {
    request: { unit: 'CUSTOM_WINDOW', windowStartUtc: '2026-01-01T03:30:00Z', windowEndUtc: '2026-01-01T04:30:00Z' },
    expectedNetworkSnapshotReference: SNAPSHOT,
  });
  assert.equal(analysis.totalOdJourneys, 1);
  assert.equal(analysis.records[0].passengerJourneyCount, 3);
  assert.throws(() => discoverHyderabadOdRouteCandidates(report, network, { request: { unit: 'CUSTOM_WINDOW' }, expectedNetworkSnapshotReference: SNAPSHOT }), /explicit UTC boundaries/i);
});

test('aggregates only direct route-segment measurements, retains direction and provenance, and leaves absent edges unknown', () => {
  const report = ingestSegment([
    'time,count,route,from,to',
    '2026-01-01T09:00:00+05:30,10,R1,A,B',
    '2026-01-01T09:00:00+05:30,4,R1,B,C',
    '2026-01-01T10:00:00+05:30,0,R1,A,B',
  ].join('\n'));
  const result = aggregateHyderabadDirectedSegmentFlows(report, network, { unit: 'HOURLY' }, SNAPSHOT);
  assert.equal(result.analysisStatus, 'AVAILABLE');
  assert.equal(result.totalSegmentObservations, 3);
  assert.equal(result.explicitZeroObservations, 1);
  const observed = result.flows.find((flow) => flow.routeId === 'R1' && flow.fromStationId === 'A' && flow.toStationId === 'B' && flow.periodStartUtc === '2026-01-01T03:30:00.000Z')!;
  assert.equal(observed.passengerFlowCount, 10);
  assert.deepEqual(observed.directionIds, ['0']);
  assert.equal(observed.assignmentMethod, 'DIRECT_REPORTED_ROUTE_SEGMENT_MEASUREMENT');
  assert.equal(observed.directionMatchStatus, 'UNIQUE_GTFS_DIRECTION');
  assert.equal(observed.provenance.valueKind, 'OBSERVED');
  assert.equal(observed.provenance.sourceVerificationStatuses[0], 'UNVERIFIED');
  assert.equal(observed.sourceRecordCount, 1);
  const absent = result.flows.find((flow) => flow.routeId === 'R1' && flow.fromStationId === 'C' && flow.toStationId === 'B' && flow.periodStartUtc === '2026-01-01T03:30:00.000Z')!;
  assert.equal(absent.passengerFlowCount, null);
  assert.equal(absent.sourceRecordCount, 0);
  assert.equal(absent.directionMatchStatus, 'UNIQUE_GTFS_DIRECTION');
  assert.equal(result.flows.find((flow) => flow.fromStationId === 'A' && flow.toStationId === 'B' && flow.periodStartUtc === '2026-01-01T04:30:00.000Z')?.passengerFlowCount, 0);
});

test('blocks invalid segment data, rejects a network-mismatched segment snapshot, and rejects station entries as segment flow', () => {
  const valid = ingestSegment('time,count,route,from,to\n2026-01-01T09:00:00+05:30,10,R1,A,B');
  assert.equal(aggregateHyderabadDirectedSegmentFlows(valid, network, { unit: 'DAILY' }, 'other-snapshot').analysisStatus, 'BLOCKED_NETWORK_SNAPSHOT_MISMATCH');
  assert.equal(aggregateHyderabadDirectedSegmentFlows(valid, { ...network, status: 'INVALID' }, { unit: 'DAILY' }, SNAPSHOT).analysisStatus, 'BLOCKED_INVALID_NETWORK');
  const invalid = ingestSegment([
    'time,count,route,from,to',
    '2026-01-01T09:00:00+05:30,10,R1,A,B',
    '2026-01-01T09:00:00+05:30,11,R1,A,B',
  ].join('\n'));
  assert.equal(aggregateHyderabadDirectedSegmentFlows(invalid, network, { unit: 'DAILY' }, SNAPSHOT).analysisStatus, 'BLOCKED_INVALID_DATASET');
  assert.throws(() => aggregateHyderabadDirectedSegmentFlows(ingestOd('time,count,origin,destination\n2026-01-01T09:00:00Z,4,A,B'), network, { unit: 'DAILY' }, SNAPSHOT), /ROUTE_SEGMENT_PASSENGERS/);
});

test('externally reviewed route assignments conserve each journey on every selected segment and reject duplicates', () => {
  const report = ingestOd('time,count,origin,destination\n2026-01-01T09:00:00+05:30,5,A,C');
  const analysis = discover(report);
  const journey = analysis.records[0];
  const candidate = journey.candidates[0];
  const assignment = {
    sourceRecordId: journey.sourceRecordId,
    candidateId: candidate.candidateId,
    method: 'VALIDATED_EXTERNAL_ROUTE_CHOICE_EVIDENCE' as const,
    evidenceReference: 'fixture-reviewed-route-choice-record',
    reviewerIdentity: 'unit-test-reviewer',
    reviewedAt: '2026-01-02T00:00:00.000Z',
    sourceVerificationStatus: 'VERIFIED' as const,
    networkSnapshotReference: SNAPSHOT,
  };
  const assigned = aggregateApprovedOdRouteAssignments(report, analysis, [assignment], { unit: 'DAILY' });
  const flows = assigned.flows;
  assert.equal(assigned.totalOdJourneys, 1);
  assert.equal(assigned.assignedJourneyCount, 1);
  assert.equal(assigned.unresolvedJourneyCount, 0);
  assert.equal(assigned.routeAssignmentCoveragePercent, 100);
  assert.equal(assigned.directionCoveragePercent, 100);
  assert.equal(assigned.segmentCoveragePercent, 100);
  assert.equal(flows.length, candidate.segments.length);
  assert.ok(flows.every((flow) => flow.passengerFlowCount === 5));
  assert.ok(flows.every((flow) => flow.sourceRecordCount === 1));
  assert.ok(flows.every((flow) => flow.assignmentMethod === 'VALIDATED_EXTERNAL_ROUTE_CHOICE_EVIDENCE'));
  assert.ok(flows.every((flow) => flow.assignmentEvidenceReferences.includes(assignment.evidenceReference)));
  assert.ok(flows.every((flow) => flow.provenance.measurementTypes[0] === 'OD_JOURNEYS'));
  assert.throws(() => aggregateApprovedOdRouteAssignments(report, analysis, [assignment, assignment], { unit: 'DAILY' }), /duplicate route assignments/i);
});
