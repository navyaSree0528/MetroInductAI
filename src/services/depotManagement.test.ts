import assert from 'node:assert/strict';
import test from 'node:test';
import type { DepotConfig, TrainEligibilityResult, TrainSet } from '../types';
import {
  buildDepotManagementSnapshot,
  buildDepotRegisterRows,
  createDepotManagementRecord,
  filterDepotRegister,
  validateDepotAssignmentProposals,
  validateDepotManagementRecords,
} from './depotManagement';

const depot = (id: string, capacity = 2): DepotConfig => ({ id, code: `CODE-${id}`, name: `Depot ${id}`, location: 'Illustrative location', totalTracks: 2, totalCapacity: capacity, nominalTrainCapacity: 800, comfortFactor: 0.8, minStandbyBuffer: 1 });
const train = (id: string, depotId: string, patch: Partial<TrainSet> = {}): TrainSet => ({
  id, trainId: id, depotId, trainType: 'Illustrative rake', passengerCapacity: 800, mileage: 1200,
  operationalStatus: 'AVAILABLE', maintenanceStatus: 'OK', cleaningStatus: 'CLEAN', operationalReadiness: true,
  currentStatus: 'DEPOT_STATIONARY', trackNumber: 1, lastMaintenanceDate: '2026-01-01', updatedAt: '2026-01-01T00:00:00Z',
  dataProvenance: 'SYNTHETIC_DEMO', verificationStatus: 'UNVERIFIED', ...patch,
});
const eligible = (trainId: string, value = true): TrainEligibilityResult => ({ trainId, eligibleForDeployment: value, eligibleForStandby: value, rejectionReasons: [], warnings: [] });

test('builds multiple depot profiles and distinguishes register membership from physical occupancy', () => {
  const fleet = [train('T-1', 'D-1'), train('T-2', 'D-2')];
  const records = [createDepotManagementRecord(depot('D-1'), fleet, { provenance: 'SYNTHETIC_DEMO' }), createDepotManagementRecord(depot('D-2'), fleet, { provenance: 'USER_ENTERED' })];
  const snapshot = buildDepotManagementSnapshot({ depots: records, fleet, eligibilityResults: [eligible('T-1'), eligible('T-2', false)], assessmentAt: '2026-01-01T00:00:00Z' });
  assert.equal(snapshot.kpis.totalDepots, 2);
  assert.equal(snapshot.kpis.totalRecordedTrainsets, 2);
  assert.equal(snapshot.kpis.eligibleTrainsetsForSelectedPeriod, 1);
  assert.equal(snapshot.kpis.trainsetsAssignedToDepotRegisters, 2);
  assert.equal(snapshot.physicalOccupancyAvailable, false);
  assert.equal(buildDepotRegisterRows(records, fleet)[0].availableCapacity, null);
  assert.ok(snapshot.warnings.some((warning) => warning.code === 'UNVERIFIED_DATA'));
});

test('calculates capacity only from verified recorded physical occupancy', () => {
  const record = createDepotManagementRecord(depot('D-1'), [], { provenance: 'VERIFIED_OPERATIONAL' });
  record.verificationStatus = 'VERIFIED';
  record.recordedOccupancy = 1;
  const row = buildDepotRegisterRows([record], [])[0];
  assert.equal(row.availableCapacity, 1);
  assert.equal(row.capacityBasis, 'VERIFIED_RECORDED_OCCUPANCY');
  record.recordedOccupancy = 3;
  const overCapacity = buildDepotManagementSnapshot({ depots: [record], fleet: [], assessmentAt: '2026-01-01T00:00:00Z' });
  assert.ok(overCapacity.warnings.some((warning) => warning.code === 'RECORDED_OCCUPANCY_OVER_CAPACITY'));
});

test('filters the depot register by searchable identity and operational status', () => {
  const records = [createDepotManagementRecord(depot('D-1'), []), createDepotManagementRecord(depot('D-2'), [])];
  records[0].operationalStatus = 'ACTIVE';
  const rows = buildDepotRegisterRows(records, []);
  assert.deepEqual(filterDepotRegister(rows, 'd-2', 'ALL').map((row) => row.depot.depot.id), ['D-2']);
  assert.deepEqual(filterDepotRegister(rows, '', 'ACTIVE').map((row) => row.depot.depot.id), ['D-1']);
});

test('detects invalid depot capacity, duplicate depot IDs and duplicate train register entries', () => {
  const first = createDepotManagementRecord(depot('D-1'), []);
  first.depot.totalCapacity = -1;
  first.assignedTrainsetIds = ['T-1', 't-1'];
  const second = createDepotManagementRecord(depot('D-1'), []);
  const issues = validateDepotManagementRecords([first, second]);
  assert.ok(issues.some((issue) => issue.code === 'INVALID_STABLING_CAPACITY'));
  assert.ok(issues.some((issue) => issue.code === 'DUPLICATE_DEPOT_ID'));
  assert.ok(issues.some((issue) => issue.code === 'DUPLICATE_TRAINSET_ID_IN_REGISTER'));
});

test('reports capacity, reference and inactive-depot warnings without mutating the input', () => {
  const fleet = [train('T-1', 'D-1'), train('T-2', 'D-1'), train('T-3', 'MISSING')];
  const record = createDepotManagementRecord(depot('D-1', 1), fleet);
  record.operationalStatus = 'INACTIVE';
  const before = JSON.stringify({ record, fleet });
  const snapshot = buildDepotManagementSnapshot({ depots: [record], fleet, assessmentAt: '2026-01-01T00:00:00Z' });
  assert.ok(snapshot.warnings.some((warning) => warning.code === 'REGISTERED_FLEET_OVER_CONFIGURED_CAPACITY'));
  assert.ok(snapshot.warnings.some((warning) => warning.code === 'TRAINSET_DEPOT_REFERENCE_UNKNOWN'));
  assert.ok(snapshot.warnings.some((warning) => warning.code === 'TRAINSET_ASSIGNED_TO_INACTIVE_DEPOT'));
  assert.equal(JSON.stringify({ record, fleet }), before);
  assert.equal(fleet[0].depotId, 'D-1');
});

test('flags inspection and maintenance deadlines and missing maintenance record fields', () => {
  const record = createDepotManagementRecord(depot('D-1'), [train('T-1', 'D-1', { maintenanceStatus: 'DUE', maintenanceDueDate: '2026-01-10T00:00:00Z' })]);
  record.inspections = [{ inspectionId: 'I-1', depotId: 'D-1', inspectionType: 'Illustrative', scheduledAt: '2025-12-31T00:00:00Z', completedAt: null, status: 'SCHEDULED', sourceReference: null, provenance: 'IMPORTED_UNVERIFIED', verificationStatus: 'UNVERIFIED' }];
  record.maintenanceEvents = [{ eventId: 'M-1', depotId: 'D-1', trainsetId: 'T-1', category: 'Illustrative', description: null, scheduledAt: '2026-01-20T00:00:00Z', actualStartAt: null, completedAt: null, status: 'SCHEDULED', nextInspectionAt: null, sourceReference: null, provenance: 'IMPORTED_UNVERIFIED', verificationStatus: 'UNVERIFIED' }];
  const result = buildDepotManagementSnapshot({ depots: [record], fleet: [train('T-1', 'D-1', { maintenanceStatus: 'DUE', maintenanceDueDate: '2026-01-10T00:00:00Z' })], assessmentAt: '2026-01-01T00:00:00Z', upcomingWindowDays: 30 });
  assert.equal(result.kpis.overdueInspections, 1);
  assert.equal(result.kpis.upcomingMaintenance, 1);
  assert.ok(result.warnings.some((warning) => warning.code === 'UNVERIFIED_DATA'));
  const incomplete = buildDepotManagementSnapshot({ depots: [createDepotManagementRecord(depot('D-1'), [train('T-2', 'D-1', { maintenanceStatus: 'OVERDUE' })])], fleet: [train('T-2', 'D-1', { maintenanceStatus: 'OVERDUE' })], assessmentAt: '2026-01-01T00:00:00Z' });
  assert.ok(incomplete.warnings.some((warning) => warning.code === 'MAINTENANCE_RECORD_INCOMPLETE'));
  const invalidDateTrain = train('T-3', 'D-1', { maintenanceDueDate: 'not-a-date' });
  const invalidDate = buildDepotManagementSnapshot({ depots: [createDepotManagementRecord(depot('D-1'), [invalidDateTrain])], fleet: [invalidDateTrain], assessmentAt: '2026-01-01T00:00:00Z' });
  assert.ok(invalidDate.warnings.some((warning) => warning.code === 'MAINTENANCE_RECORD_INCOMPLETE' && /invalid recorded maintenance due date/.test(warning.message)));
});

test('validates assignment drafts for references, duplicates, inactivity, capacity and service eligibility', () => {
  const fleet = [train('T-1', 'D-1'), train('T-2', 'D-1')];
  const source = createDepotManagementRecord(depot('D-1', 2), fleet); source.operationalStatus = 'ACTIVE';
  const target = createDepotManagementRecord(depot('D-2', 1), []); target.operationalStatus = 'ACTIVE';
  const base = { depots: [source, target], fleet, proposals: [{ trainId: 'T-1', targetDepotId: 'D-2' }], eligibilityResults: [eligible('T-1', false)], requireServiceEligibility: true };
  const result = validateDepotAssignmentProposals(base);
  assert.equal(result.valid, false);
  assert.equal(result.resultingRegisterCountByDepot['D-1'], 1);
  assert.equal(result.resultingRegisterCountByDepot['D-2'], 1);
  assert.ok(result.issues.some((issue) => issue.code === 'INELIGIBLE_FOR_SERVICE'));
  assert.equal(result.canPersist, false);
  const overCapacity = validateDepotAssignmentProposals({ ...base, proposals: [{ trainId: 'T-1', targetDepotId: 'D-2' }, { trainId: 'T-2', targetDepotId: 'D-2' }], requireServiceEligibility: false });
  assert.ok(overCapacity.issues.some((issue) => issue.code === 'CAPACITY_EXCEEDED'));
  const duplicate = validateDepotAssignmentProposals({ ...base, proposals: [{ trainId: 'T-1', targetDepotId: 'D-2' }, { trainId: 'T-1', targetDepotId: 'D-2' }], requireServiceEligibility: false });
  assert.ok(duplicate.issues.some((issue) => issue.code === 'DUPLICATE_ASSIGNMENT'));
  const unknown = validateDepotAssignmentProposals({ ...base, proposals: [{ trainId: 'T-404', targetDepotId: 'D-404' }] });
  assert.ok(unknown.issues.some((issue) => issue.code === 'UNKNOWN_TRAINSET'));
  assert.ok(unknown.issues.some((issue) => issue.code === 'UNKNOWN_DEPOT'));
  target.operationalStatus = 'INACTIVE';
  const inactive = validateDepotAssignmentProposals({ ...base, proposals: [{ trainId: 'T-1', targetDepotId: 'D-2' }], requireServiceEligibility: false });
  assert.ok(inactive.issues.some((issue) => issue.code === 'INACTIVE_DEPOT'));
  assert.ok(inactive.issues.some((issue) => issue.code === 'CAPACITY_EXCEEDED') === false);
});

test('assignment proposal validation fails closed when depot status is unknown', () => {
  const trainset = train('T-1', 'D-1');
  const unknown = createDepotManagementRecord(depot('D-2'), []);
  const result = validateDepotAssignmentProposals({ depots: [unknown], fleet: [trainset], proposals: [{ trainId: 'T-1', targetDepotId: 'D-2' }] });
  assert.ok(result.issues.some((issue) => issue.code === 'DEPOT_STATUS_UNVERIFIED'));
  assert.equal(result.canPersist, false);
});
