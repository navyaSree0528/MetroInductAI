import assert from 'node:assert/strict';
import test from 'node:test';
import type { OperatingPeriod, TrainSet } from '../types';
import { INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { assessFleetReadiness } from './fleetReadinessAssessment';

const ASSESSMENT_AT = '2026-11-30T00:00:00.000Z';
const PERIOD: OperatingPeriod = {
  start: '2026-12-01T08:00:00.000Z',
  end: '2026-12-01T09:00:00.000Z',
};

function makeTrain(overrides: Partial<TrainSet> = {}): TrainSet {
  return {
    ...INITIAL_DEMO_FLEET[0],
    id: 'readiness-test-train',
    trainId: 'TEST-101',
    depotId: 'depot-central-01',
    operationalStatus: 'AVAILABLE',
    maintenanceStatus: 'OK',
    maintenanceDueDate: '2026-12-20T00:00:00.000Z',
    mileage: 30_000,
    mileageLimitKm: 50_000,
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    fitnessCertificate: {
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2027-01-01T00:00:00.000Z',
    },
    dataProvenance: 'USER_PROVIDED',
    verificationStatus: 'VERIFIED',
    ...overrides,
  };
}

function assess(fleet: readonly TrainSet[], deadlineHorizonDays = 30) {
  return assessFleetReadiness({
    fleet,
    operatingPeriod: PERIOD,
    assessmentAt: ASSESSMENT_AT,
    deadlineHorizonDays,
  });
}

test('eligible train is READY and preserves evaluator evidence', () => {
  const result = assess([makeTrain()]);
  assert.equal(result.trains[0].readiness, 'READY');
  assert.equal(result.trains[0].eligibility.eligibleForDeployment, true);
  assert.deepEqual(result.trains[0].blockingReasons, []);
  assert.equal(result.summary.readyCount, 1);
});

test('known maintenance and certificate restrictions classify as BLOCKED', () => {
  const maintenance = assess([makeTrain({ maintenanceStatus: 'DUE' })]).trains[0];
  assert.equal(maintenance.readiness, 'BLOCKED');
  assert.ok(maintenance.blockingReasons.some((reason) => reason.code === 'MAINTENANCE_DUE'));

  const certificate = assess([makeTrain({
    fitnessCertificate: {
      status: 'EXPIRED',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2026-11-29T00:00:00.000Z',
    },
  })]).trains[0];
  assert.equal(certificate.readiness, 'BLOCKED');
  assert.ok(certificate.blockingReasons.some((reason) => reason.code === 'CERTIFICATE_EXPIRED'));
  assert.equal(certificate.certificationDeadline.status, 'OVERDUE');
});

test('missing or invalid eligibility evidence classifies as NEEDS_DATA without weakening eligibility', () => {
  const missing = assess([makeTrain({ operationalStatus: undefined })]).trains[0];
  assert.equal(missing.readiness, 'NEEDS_DATA');
  assert.equal(missing.eligibility.eligibleForDeployment, false);
  assert.match(missing.needsDataReasons.join(' '), /availability is missing/i);

  const invalidCertificateDates = assess([makeTrain({
    fitnessCertificate: {
      status: 'VALID',
      validFrom: 'not-a-date',
      validUntil: '2027-01-01T00:00:00.000Z',
    },
  })]).trains[0];
  assert.equal(invalidCertificateDates.readiness, 'NEEDS_DATA');
  assert.equal(invalidCertificateDates.certificationDeadline.status, 'INVALID');
});

test('multiple deployment blockers are retained together', () => {
  const result = assess([makeTrain({
    operationalStatus: 'MAINTENANCE',
    maintenanceStatus: 'IN_PROGRESS',
    cleaningStatus: 'DIRTY',
    operationalReadiness: false,
    activeRestrictions: [{
      code: 'TEST-RESTRICTION',
      description: 'Test critical restriction.',
      active: true,
      blocksDeployment: true,
      criticalMaintenance: true,
    }],
  })]).trains[0];
  assert.equal(result.readiness, 'BLOCKED');
  assert.ok(result.blockingReasons.some((reason) => reason.code === 'UNAVAILABLE'));
  assert.ok(result.blockingReasons.some((reason) => reason.code === 'UNDER_MAINTENANCE'));
  assert.ok(result.blockingReasons.some((reason) => reason.code === 'CRITICAL_MAINTENANCE'));
  assert.ok(result.blockingReasons.some((reason) => reason.code === 'CLEANING_REQUIRED'));
  assert.ok(result.blockingReasons.some((reason) => reason.code === 'NOT_OPERATIONALLY_READY'));
});

test('maintenance due dates distinguish upcoming, overdue, missing and invalid values', () => {
  assert.equal(assess([makeTrain({ maintenanceDueDate: '2026-12-15T00:00:00.000Z' })]).trains[0].maintenanceDeadline.status, 'UPCOMING');
  assert.equal(assess([makeTrain({ maintenanceDueDate: '2026-11-29T00:00:00.000Z' })]).trains[0].maintenanceDeadline.status, 'OVERDUE');
  assert.equal(assess([makeTrain({ maintenanceDueDate: null })]).trains[0].maintenanceDeadline.status, 'MISSING');
  const invalid = assess([makeTrain({ maintenanceDueDate: 'not-a-date' })]).trains[0];
  assert.equal(invalid.maintenanceDeadline.status, 'INVALID');
  assert.equal(invalid.readiness, 'NEEDS_DATA');
});

test('certificate expiry distinguishes upcoming, overdue, missing and invalid values', () => {
  const upcoming = assess([makeTrain({
    fitnessCertificate: {
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2026-12-15T00:00:00.000Z',
    },
  })]).trains[0];
  assert.equal(upcoming.certificationDeadline.status, 'UPCOMING');
  assert.ok(upcoming.warnings.some((warning) => warning.code === 'CERTIFICATE_EXPIRY_UPCOMING'));

  assert.equal(assess([makeTrain({
    fitnessCertificate: {
      status: 'EXPIRED',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2026-11-29T00:00:00.000Z',
    },
  })]).trains[0].certificationDeadline.status, 'OVERDUE');
  assert.equal(assess([makeTrain({ fitnessCertificate: null })]).trains[0].certificationDeadline.status, 'MISSING');
  assert.equal(assess([makeTrain({
    fitnessCertificate: {
      status: 'VALID',
      validFrom: '2027-01-01T00:00:00.000Z',
      validUntil: '2026-12-01T00:00:00.000Z',
    },
  })]).trains[0].certificationDeadline.status, 'INVALID');
});

test('horizon boundaries are inclusive at assessment time and horizon end', () => {
  const result = assess([
    makeTrain({ trainId: 'AT-NOW', maintenanceDueDate: ASSESSMENT_AT }),
    makeTrain({ trainId: 'AT-HORIZON', maintenanceDueDate: '2026-12-30T00:00:00.000Z' }),
    makeTrain({ trainId: 'AFTER-HORIZON', maintenanceDueDate: '2026-12-30T00:00:00.001Z' }),
  ]);
  assert.equal(result.trains[0].maintenanceDeadline.status, 'UPCOMING');
  assert.equal(result.trains[1].maintenanceDeadline.status, 'UPCOMING');
  assert.equal(result.trains[2].maintenanceDeadline.status, 'OUTSIDE_HORIZON');
});

test('provenance is retained and missing provenance defaults to unknown/unverified', () => {
  const result = assess([
    makeTrain(),
    makeTrain({ trainId: 'DEMO-102', dataProvenance: 'SYNTHETIC_DEMO', verificationStatus: 'UNVERIFIED' }),
    makeTrain({ trainId: 'UNKNOWN-103', dataProvenance: undefined, verificationStatus: undefined }),
  ]);
  assert.equal(result.trains[0].dataProvenance, 'USER_PROVIDED');
  assert.equal(result.trains[0].verificationStatus, 'VERIFIED');
  assert.equal(result.trains[1].dataProvenance, 'SYNTHETIC_DEMO');
  assert.equal(result.trains[1].verificationStatus, 'UNVERIFIED');
  assert.equal(result.trains[2].dataProvenance, 'UNKNOWN');
  assert.equal(result.trains[2].verificationStatus, 'UNVERIFIED');
});

test('empty fleet has zero summary counts and invalid assessment configuration is rejected', () => {
  assert.deepEqual(assess([]).summary, {
    totalTrainCount: 0,
    readyCount: 0,
    blockedCount: 0,
    needsDataCount: 0,
  });
  assert.throws(() => assessFleetReadiness({
    fleet: [], operatingPeriod: PERIOD, assessmentAt: 'invalid', deadlineHorizonDays: 30,
  }), RangeError);
  assert.throws(() => assessFleetReadiness({
    fleet: [], operatingPeriod: PERIOD, assessmentAt: ASSESSMENT_AT, deadlineHorizonDays: -1,
  }), RangeError);
});

test('assessment leaves fleet records unchanged', () => {
  const fleet = [makeTrain()];
  const before = structuredClone(fleet);
  const result = assess(fleet);
  assert.deepEqual(fleet, before);
  assert.notEqual(result.operatingPeriod, PERIOD);
});
