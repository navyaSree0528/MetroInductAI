import assert from 'node:assert/strict';
import test from 'node:test';
import type { TrainSet } from '../types';
import {
  DEFAULT_TRAIN_ELIGIBILITY_RULES,
  evaluateTrainEligibility,
  type PlannedOperatingPeriod,
  type TrainEligibilityRules,
} from './trainEligibility';

const period: PlannedOperatingPeriod = {
  start: '2026-12-01T08:00:00Z',
  end: '2026-12-01T10:00:00Z',
};

function makeTrain(overrides: Partial<TrainSet> = {}): TrainSet {
  return {
    id: 'train-1',
    trainId: 'T-001',
    depotId: 'depot-1',
    trainType: 'Prototype metro train',
    passengerCapacity: 1000,
    mileage: 40000,
    mileageLimitKm: 50000,
    operationalStatus: 'AVAILABLE',
    maintenanceStatus: 'OK',
    maintenanceDueDate: '2027-01-01T00:00:00Z',
    lastMaintenanceDate: '2026-10-01',
    cleaningStatus: 'CLEAN',
    lastCleaningDate: '2026-11-30T20:00:00Z',
    fitnessCertificate: {
      certificateId: 'cert-1',
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00Z',
      validUntil: '2027-01-01T00:00:00Z',
    },
    operationalReadiness: true,
    currentStatus: 'DEPOT_STATIONARY',
    trackNumber: 1,
    updatedAt: '2026-11-30T00:00:00Z',
    ...overrides,
  };
}

function reasons(train: TrainSet, operatingPeriod = period, rules: TrainEligibilityRules = DEFAULT_TRAIN_ELIGIBILITY_RULES) {
  return evaluateTrainEligibility(train, operatingPeriod, rules).rejectionReasons.map((reason) => reason.code);
}

test('fully eligible train can be considered for deployment and standby', () => {
  const result = evaluateTrainEligibility(makeTrain(), period);
  assert.equal(result.eligibleForDeployment, true);
  assert.equal(result.eligibleForStandby, true);
  assert.deepEqual(result.rejectionReasons, []);
});

test('unavailable train is rejected', () => {
  assert.ok(reasons(makeTrain({ operationalStatus: 'UNAVAILABLE' })).includes('UNAVAILABLE'));
});

test('train under maintenance is rejected', () => {
  assert.ok(reasons(makeTrain({ maintenanceStatus: 'IN_PROGRESS' })).includes('UNDER_MAINTENANCE'));
});

test('maintenance due is rejected', () => {
  assert.ok(reasons(makeTrain({ maintenanceStatus: 'DUE' })).includes('MAINTENANCE_DUE'));
});

test('maintenance overdue is rejected', () => {
  assert.ok(reasons(makeTrain({ maintenanceStatus: 'OVERDUE' })).includes('MAINTENANCE_OVERDUE'));
});

test('invalid certificate is rejected', () => {
  assert.ok(reasons(makeTrain({ fitnessCertificate: { ...makeTrain().fitnessCertificate!, status: 'INVALID' } })).includes('CERTIFICATE_INVALID'));
});

test('certificate marked expired is rejected', () => {
  assert.ok(reasons(makeTrain({ fitnessCertificate: { ...makeTrain().fitnessCertificate!, status: 'EXPIRED' } })).includes('CERTIFICATE_EXPIRED'));
});

test('certificate expiring during the operating period is rejected', () => {
  const certificate = { ...makeTrain().fitnessCertificate!, validUntil: '2026-12-01T09:00:00Z' };
  assert.ok(reasons(makeTrain({ fitnessCertificate: certificate })).includes('CERTIFICATE_NOT_VALID_FOR_PERIOD'));
});

test('certificate ending exactly at the exclusive period boundary covers the period', () => {
  const certificate = { ...makeTrain().fitnessCertificate!, validUntil: period.end };
  assert.equal(evaluateTrainEligibility(makeTrain({ fitnessCertificate: certificate }), period).eligibleForDeployment, true);
});

test('mileage above configured limit is rejected', () => {
  assert.ok(reasons(makeTrain({ mileage: 50001 })).includes('MILEAGE_LIMIT_EXCEEDED'));
});

test('mileage near configured limit creates a warning without rejecting', () => {
  const result = evaluateTrainEligibility(makeTrain({ mileage: 45000 }), period);
  assert.equal(result.eligibleForDeployment, true);
  assert.deepEqual(result.warnings.map((warning) => warning.code), ['MILEAGE_NEAR_LIMIT']);
});

test('dirty train is rejected when cleaning is required', () => {
  assert.ok(reasons(makeTrain({ cleaningStatus: 'DIRTY' })).includes('CLEANING_REQUIRED'));
});

test('cleaning in progress is rejected', () => {
  assert.ok(reasons(makeTrain({ cleaningStatus: 'IN_PROGRESS' })).includes('CLEANING_IN_PROGRESS'));
});

test('train not marked operationally ready is rejected', () => {
  assert.ok(reasons(makeTrain({ operationalReadiness: false })).includes('NOT_OPERATIONALLY_READY'));
});

test('overlapping schedule assignment is rejected', () => {
  assert.ok(reasons(makeTrain({
    currentAssignment: {
      scheduleId: 'schedule-1',
      periodStart: '2026-12-01T09:00:00Z',
      periodEnd: '2026-12-01T11:00:00Z',
      assignmentType: 'DEPLOYMENT',
    },
  })).includes('CONFLICTING_SCHEDULE_ASSIGNMENT'));
});

test('adjacent schedule assignment does not conflict with a half-open period', () => {
  assert.equal(reasons(makeTrain({
    currentAssignment: {
      scheduleId: 'schedule-1',
      periodStart: period.end,
      periodEnd: '2026-12-01T12:00:00Z',
      assignmentType: 'DEPLOYMENT',
    },
  })).length, 0);
});

test('active deployment restriction is rejected', () => {
  assert.ok(reasons(makeTrain({ activeRestrictions: [{
    code: 'BRAKE_INSPECTION',
    description: 'Brake inspection required',
    active: true,
    blocksDeployment: true,
  }] })).includes('ACTIVE_RESTRICTION'));
});

test('critical maintenance restriction is rejected', () => {
  assert.ok(reasons(makeTrain({ activeRestrictions: [{
    code: 'CRITICAL_FAULT',
    description: 'Critical fault awaiting review',
    active: true,
    blocksDeployment: false,
    criticalMaintenance: true,
  }] })).includes('CRITICAL_MAINTENANCE'));
});

test('multiple disqualifying conditions return all rejection reasons', () => {
  const result = evaluateTrainEligibility(makeTrain({
    operationalStatus: 'UNAVAILABLE',
    maintenanceStatus: 'IN_PROGRESS',
    operationalReadiness: false,
  }), period);
  assert.deepEqual(result.rejectionReasons.map((reason) => reason.code), [
    'UNAVAILABLE',
    'UNDER_MAINTENANCE',
    'NOT_OPERATIONALLY_READY',
  ]);
});

test('standby ineligibility does not disqualify deployment and does not assign standby', () => {
  const train = makeTrain({ standbyEligible: false });
  const result = evaluateTrainEligibility(train, period);
  assert.equal(result.eligibleForDeployment, true);
  assert.equal(result.eligibleForStandby, false);
  assert.equal(train.currentAssignment, undefined);
  assert.ok(result.rejectionReasons.some((reason) =>
    reason.code === 'NOT_STANDBY_ELIGIBLE' && reason.appliesTo === 'STANDBY'
  ));
});

test('missing eligibility-critical legacy fields fail closed', () => {
  const train = makeTrain({ operationalStatus: undefined, mileageLimitKm: undefined, fitnessCertificate: undefined });
  const result = evaluateTrainEligibility(train, period);
  assert.equal(result.eligibleForDeployment, false);
  assert.ok(result.rejectionReasons.some((reason) => reason.code === 'UNKNOWN_OPERATIONAL_STATUS'));
  assert.ok(result.rejectionReasons.some((reason) => reason.code === 'MILEAGE_LIMIT_NOT_CONFIGURED'));
  assert.ok(result.rejectionReasons.some((reason) => reason.code === 'CERTIFICATE_UNKNOWN'));
});

test('invalid or reversed operating period is rejected deterministically', () => {
  const result = evaluateTrainEligibility(makeTrain(), { start: period.end, end: period.start });
  assert.deepEqual(result.rejectionReasons.map((reason) => reason.code), ['INVALID_OPERATING_PERIOD']);
});
