import assert from 'node:assert/strict';
import test from 'node:test';
import type { TrainEligibilityResult, TrainSet } from '../types';
import type { MmtsRouteSection, MmtsScheduledStop, MmtsStation, MmtsProvenance } from '../types/mmtsRailwayData';
import { generateSyntheticTimetable, validateImportedMmtsTimetable, validateRailwayTimetable } from './railwaySchedule';

const provenance: MmtsProvenance = {
  sourceSystem: 'HYDERABAD_MMTS', sourceSnapshotId: 'snapshot-test', sourceReference: 'test fixture', sourceFileName: 'fixture.csv',
  contentSha256: 'a'.repeat(64), receivedAt: '2026-12-30T00:00:00Z', declaredVerificationStatus: 'UNVERIFIED', verificationStatus: 'UNVERIFIED',
};
const stations: MmtsStation[] = ['A', 'B', 'C'].map((stationId) => ({ stationId, name: stationId, latitude: null, longitude: null, operationalStatus: null, validFrom: null, validTo: null, provenance }));
const route: MmtsRouteSection = {
  routeId: 'R1', sectionId: 'S1', originStationId: 'A', destinationStationId: 'C', orderedStationIds: ['A', 'B', 'C'], directionId: 'OUTBOUND',
  trackSharingInformation: null, distanceKm: null, provenance,
};
const fleet: TrainSet[] = [{
  id: 't1', trainId: 'T1', depotId: 'D1', trainType: 'fixture', passengerCapacity: 1, mileage: 1, maintenanceStatus: 'OK',
  cleaningStatus: 'CLEAN', operationalReadiness: true, currentStatus: 'DEPLOYED', trackNumber: 1, lastMaintenanceDate: '2026-01-01', updatedAt: '2026-01-01T00:00:00Z',
}];
const eligible: TrainEligibilityResult[] = [{ trainId: 'T1', eligibleForDeployment: true, eligibleForStandby: true, rejectionReasons: [], warnings: [] }];
const request = (overrides: Partial<Parameters<typeof generateSyntheticTimetable>[0]> = {}) => ({
  timetableId: 'SYN-TT', version: 'v1', effectiveFrom: '2026-12-30', sourceReference: 'explicit synthetic test fixture', routeId: 'R1', directionId: 'OUTBOUND',
  orderedStationIds: ['A', 'B', 'C'], serviceIdPrefix: 'SYN', trainNumber: null, trainsetId: 'T1', serviceDate: '2026-12-30',
  operatingDays: ['WEDNESDAY'] as const, timeZone: 'Asia/Kolkata', firstDeparture: '2026-12-30 08:00', serviceCount: 1,
  headwayMinutes: null, segmentRunningMinutes: [10, 12], dwellMinutesByStationId: { B: 2 }, requiredTurnaroundMinutes: null, ...overrides,
});
const generated = (overrides: Partial<Parameters<typeof generateSyntheticTimetable>[0]> = {}) => generateSyntheticTimetable(request(overrides));

test('generates an explicitly synthetic schedule from supplied route, running and dwell times', () => {
  const timetable = generated();
  assert.equal(timetable.status, 'SIMULATED');
  assert.equal(timetable.provenance, 'SYNTHETIC');
  assert.equal(timetable.verificationStatus, 'UNVERIFIED');
  assert.deepEqual(timetable.services[0].stops.map((stop) => [stop.scheduledArrival, stop.scheduledDeparture]), [
    [null, '2026-12-30T02:30:00.000Z'], ['2026-12-30T02:40:00.000Z', '2026-12-30T02:42:00.000Z'], ['2026-12-30T02:54:00.000Z', null],
  ]);
});

test('requires explicit timings and prevents an invalid or DST-ambiguous generated departure', () => {
  assert.throws(() => generated({ segmentRunningMinutes: [10] }), /running-time value/);
  assert.throws(() => generated({ dwellMinutesByStationId: {} }), /dwell time/);
  assert.throws(() => generated({ serviceCount: 2 }), /explicit headway/);
  assert.throws(() => generated({ serviceDate: '2026-03-08', firstDeparture: '2026-03-08 02:30', timeZone: 'America/New_York' }), /valid, unambiguous/);
});

test('validates station references, direction and route sequence without changing inputs', () => {
  const timetable = generated();
  const bad = { ...timetable, services: [{ ...timetable.services[0], stops: timetable.services[0].stops.map((stop) => stop.stationId === 'B' ? { ...stop, stationId: 'C' } : stop) }] };
  const before = JSON.stringify(bad);
  const result = validateRailwayTimetable({ timetable: bad, routes: [route], stations, fleet, eligibilityResults: eligible });
  assert.equal(result.status, 'INVALID');
  assert.ok(result.issues.some((issue) => issue.code === 'ROUTE_SEQUENCE_MISMATCH'));
  assert.ok(result.issues.some((issue) => issue.code === 'STOP_SEQUENCE_INVALID' || issue.code === 'ROUTE_SEQUENCE_MISMATCH'));
  assert.equal(result.canUseForOperationalPlanning, false);
  assert.equal(JSON.stringify(bad), before);
});

test('blocks empty timetables and services outside the version effective dates', () => {
  const empty = validateRailwayTimetable({ timetable: { ...generated(), services: [] }, routes: [route], stations, fleet, eligibilityResults: eligible });
  assert.equal(empty.status, 'INVALID');
  assert.equal(empty.validatedServiceCount, 0);
  assert.ok(empty.issues.some((issue) => issue.code === 'TIMETABLE_EMPTY'));

  const outside = validateRailwayTimetable({ timetable: { ...generated(), effectiveTo: '2026-12-29' }, routes: [route], stations, fleet, eligibilityResults: eligible });
  assert.equal(outside.status, 'INVALID');
  assert.ok(outside.issues.some((issue) => issue.code === 'SERVICE_OUTSIDE_EFFECTIVE_RANGE'));
});

test('blocks an unknown or ineligible trainset using supplied eligibility evidence', () => {
  const timetable = generated();
  const ineligible = [{ ...eligible[0], eligibleForDeployment: false }];
  const result = validateRailwayTimetable({ timetable, routes: [route], stations, fleet, eligibilityResults: ineligible });
  assert.ok(result.issues.some((issue) => issue.code === 'TRAINSET_INELIGIBLE' && issue.severity === 'BLOCKING'));
  const unknownTimetable = { ...timetable, services: [{ ...timetable.services[0], trainsetId: 'unknown' }] };
  const unknown = validateRailwayTimetable({ timetable: unknownTimetable, routes: [route], stations, fleet, eligibilityResults: eligible });
  assert.ok(unknown.issues.some((issue) => issue.code === 'TRAINSET_REFERENCE_UNKNOWN'));
});

test('detects configured headway, service overlap and insufficient turnaround separately', () => {
  const baseline = generated({ serviceCount: 2, headwayMinutes: 5 });
  const tooClose = { ...baseline, services: baseline.services.map((service) => ({ ...service, minimumHeadwayMinutes: 10 })) };
  const headway = validateRailwayTimetable({ timetable: tooClose, routes: [route], stations, fleet, eligibilityResults: eligible });
  assert.ok(headway.issues.some((issue) => issue.code === 'HEADWAY_VIOLATION'));
  assert.ok(headway.issues.some((issue) => issue.code === 'TRAINSET_SERVICE_OVERLAP'));
  const turnaround = generated({ serviceCount: 2, headwayMinutes: 30, requiredTurnaroundMinutes: 15 });
  const turn = validateRailwayTimetable({ timetable: turnaround, routes: [route], stations, fleet, eligibilityResults: eligible });
  assert.ok(turn.issues.some((issue) => issue.code === 'TURNAROUND_INSUFFICIENT'));
});

test('keeps actual and scheduled timestamp fields distinct', () => {
  const timetable = generated();
  const service = { ...timetable.services[0], timingKind: 'ACTUAL' as const, stops: timetable.services[0].stops.map((stop) => ({ ...stop, actualArrival: null, actualDeparture: null })) };
  const result = validateRailwayTimetable({ timetable: { ...timetable, services: [service] }, routes: [route], stations, fleet, eligibilityResults: eligible });
  assert.ok(result.issues.filter((issue) => issue.code === 'STOP_TIME_MISSING').length >= 2);
});

test('validates imported historical stops against route station order and keeps them unverified', () => {
  const stop = (sequence: number, stationId: string, arrival: string | null, departure: string | null): MmtsScheduledStop => ({
    serviceId: 'SVC-1', serviceDate: '2021-10-22', routeOrSectionId: 'S1', directionId: 'OUTBOUND', stopSequence: sequence,
    stationId, plannedArrivalLocal: arrival, plannedDepartureLocal: departure, timeZone: 'Asia/Kolkata', trainsetId: null, provenance,
  });
  const valid = validateImportedMmtsTimetable([stop(1, 'A', null, '2021-10-22 08:00'), stop(2, 'B', '2021-10-22 08:10', '2021-10-22 08:11'), stop(3, 'C', '2021-10-22 08:20', null)], [route], stations);
  assert.equal(valid.status, 'NEEDS_REVIEW');
  assert.equal(valid.canUseForOperationalPlanning, false);
  assert.ok(valid.issues.some((issue) => issue.code === 'UNVERIFIED_TIMETABLE'));
  const invalid = validateImportedMmtsTimetable([stop(1, 'A', null, '2021-10-22 08:00'), stop(2, 'C', '2021-10-22 08:05', null)], [route], stations);
  assert.ok(invalid.issues.some((issue) => issue.code === 'ROUTE_SEQUENCE_MISMATCH'));
  const empty = validateImportedMmtsTimetable([], [route], stations);
  assert.equal(empty.status, 'INVALID');
  assert.ok(empty.issues.some((issue) => issue.code === 'TIMETABLE_EMPTY'));
});
