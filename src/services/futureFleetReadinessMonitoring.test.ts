import assert from 'node:assert/strict';
import test from 'node:test';
import type { OperatingPeriod, TrainSet } from '../types';
import { INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { monitorFutureFleetReadiness } from './futureFleetReadinessMonitoring';

const ASSESSMENT_AT = '2026-11-30T00:00:00.000Z';
const PERIOD: OperatingPeriod = {
  start: '2026-12-01T08:00:00.000Z',
  end: '2026-12-01T09:00:00.000Z',
};

function makeTrain(overrides: Partial<TrainSet> = {}): TrainSet {
  return {
    ...INITIAL_DEMO_FLEET[0],
    id: 'future-monitor-train',
    trainId: 'FUTURE-101',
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

function monitor(
  fleet: readonly TrainSet[],
  selectedPlanningPeriod = PERIOD,
  deadlineHorizonDays = 30,
) {
  return monitorFutureFleetReadiness({
    fleet,
    selectedPlanningPeriod,
    assessmentAt: ASSESSMENT_AT,
    deadlineHorizonDays,
  });
}

test('monitors upcoming and overdue maintenance dates separately', () => {
  const result = monitor([
    makeTrain({ trainId: 'UPCOMING-MAINT', maintenanceDueDate: '2026-12-15T00:00:00.000Z' }),
    makeTrain({ trainId: 'OVERDUE-MAINT', maintenanceDueDate: '2026-11-29T00:00:00.000Z', maintenanceStatus: 'DUE' }),
  ]);
  assert.equal(result.risks.find((risk) => risk.trainId === 'UPCOMING-MAINT' && risk.deadlineType === 'maintenanceDueDate')?.riskCategory, 'UPCOMING_DEADLINE_RISK');
  assert.equal(result.risks.find((risk) => risk.trainId === 'OVERDUE-MAINT' && risk.deadlineType === 'maintenanceDueDate')?.riskCategory, 'CONFIRMED_CURRENT_BLOCKER');
  assert.equal(result.summary.upcomingMaintenanceTrainCount, 1);
  assert.equal(result.summary.overdueMaintenanceTrainCount, 1);
});

test('monitors certificate expiry in the horizon and identifies expiry within the selected operating period', () => {
  const period = { start: '2026-12-01T08:00:00.000Z', end: '2026-12-10T08:00:00.000Z' };
  const result = monitor([makeTrain({
    fitnessCertificate: {
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2026-12-05T00:00:00.000Z',
    },
  })], period);
  const certificateRisk = result.risks.find((risk) => risk.deadlineType === 'fitnessCertificate.validUntil');
  assert.ok(certificateRisk);
  assert.equal(certificateRisk.deadlineFallsWithinSelectedPeriod, true);
  assert.equal(certificateRisk.eligibilityEvaluatorBlocksTrain, true);
  assert.equal(certificateRisk.deadlineRelatedEligibilityBlocker, true);
  assert.equal(certificateRisk.riskCategory, 'CONFIRMED_CURRENT_BLOCKER');
  assert.equal(result.summary.upcomingCertificationExpiryTrainCount, 1);
});

test('already expired certificates are reported as expired and overdue', () => {
  const result = monitor([makeTrain({
    fitnessCertificate: {
      status: 'EXPIRED',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2026-11-29T00:00:00.000Z',
    },
  })]);
  const risk = result.risks.find((item) => item.deadlineType === 'fitnessCertificate.validUntil');
  assert.equal(risk?.deadline.status, 'OVERDUE');
  assert.equal(risk?.riskCategory, 'CONFIRMED_CURRENT_BLOCKER');
  assert.equal(result.summary.expiredCertificateTrainCount, 1);
});

test('missing and invalid deadline information is reported without interpreting absence as clear', () => {
  const result = monitor([
    makeTrain({ trainId: 'MISSING', maintenanceDueDate: null, fitnessCertificate: null }),
    makeTrain({
      trainId: 'INVALID',
      maintenanceDueDate: 'bad-maintenance-date',
      fitnessCertificate: {
        status: 'VALID',
        validFrom: 'bad-start',
        validUntil: 'bad-expiry',
      },
    }),
  ]);
  assert.ok(result.risks.some((risk) => risk.trainId === 'MISSING' && risk.riskCategory === 'MISSING_INFORMATION'));
  assert.ok(result.risks.some((risk) => risk.trainId === 'INVALID' && risk.riskCategory === 'INVALID_INFORMATION'));
  assert.equal(result.readinessAssessment.trains.find((train) => train.trainId === 'MISSING')?.readiness, 'NEEDS_DATA');
  assert.equal(result.summary.potentialFutureReadinessRiskTrainCount, 2);
});

test('multiple deadlines for one train produce separate risks but unique train counts', () => {
  const result = monitor([makeTrain({
    maintenanceDueDate: '2026-12-15T00:00:00.000Z',
    fitnessCertificate: {
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2026-12-18T00:00:00.000Z',
    },
  })]);
  assert.equal(result.risks.filter((risk) => risk.trainId === 'FUTURE-101').length, 2);
  assert.equal(result.summary.upcomingMaintenanceTrainCount, 1);
  assert.equal(result.summary.upcomingCertificationExpiryTrainCount, 1);
  assert.equal(result.summary.potentialFutureReadinessRiskTrainCount, 1);
});

test('different explicit horizons include or exclude the same recorded deadline', () => {
  const train = makeTrain({ maintenanceDueDate: '2026-12-15T00:00:00.000Z' });
  const oneWeek = monitor([train], PERIOD, 7);
  const thirtyDays = monitor([train], PERIOD, 30);
  assert.equal(oneWeek.risks.some((risk) => risk.deadlineType === 'maintenanceDueDate'), false);
  assert.equal(thirtyDays.risks.some((risk) => risk.deadlineType === 'maintenanceDueDate'), true);
});

test('selected planning-period boundaries are inclusive at start and exclusive at end', () => {
  const period = { start: '2026-12-01T08:00:00.000Z', end: '2026-12-01T09:00:00.000Z' };
  const result = monitor([
    makeTrain({ trainId: 'AT-START', maintenanceDueDate: period.start }),
    makeTrain({ trainId: 'AT-END', maintenanceDueDate: period.end }),
  ], period);
  const startRisk = result.risks.find((risk) => risk.trainId === 'AT-START' && risk.deadlineType === 'maintenanceDueDate');
  const endRisk = result.risks.find((risk) => risk.trainId === 'AT-END' && risk.deadlineType === 'maintenanceDueDate');
  assert.equal(startRisk?.deadlineFallsWithinSelectedPeriod, true);
  assert.equal(endRisk?.deadlineFallsWithinSelectedPeriod, false);
  assert.equal(startRisk?.eligibilityEvaluatorBlocksTrain, true);
  assert.equal(endRisk?.eligibilityEvaluatorBlocksTrain, false);
});

test('synthetic and verified source status is preserved on risks', () => {
  const result = monitor([
    makeTrain({
      trainId: 'SYNTHETIC',
      dataProvenance: 'SYNTHETIC_DEMO',
      verificationStatus: 'UNVERIFIED',
    }),
    makeTrain({ trainId: 'VERIFIED', verificationStatus: 'VERIFIED' }),
  ]);
  const synthetic = result.risks.find((risk) => risk.trainId === 'SYNTHETIC');
  const verified = result.risks.find((risk) => risk.trainId === 'VERIFIED');
  assert.equal(synthetic?.dataProvenance, 'SYNTHETIC_DEMO');
  assert.equal(synthetic?.verificationStatus, 'UNVERIFIED');
  assert.equal(verified?.dataProvenance, 'USER_PROVIDED');
  assert.equal(verified?.verificationStatus, 'VERIFIED');
});

test('future return-to-service remains UNKNOWN for blocked trains and provides no date', () => {
  const result = monitor([makeTrain({ maintenanceStatus: 'IN_PROGRESS' })]);
  const futureAvailability = result.futureAvailabilityByTrainId['FUTURE-101'];
  assert.equal(futureAvailability.status, 'UNKNOWN');
  assert.equal(futureAvailability.estimatedReturnToServiceAt, null);
  assert.match(futureAvailability.reason, /no supported repair start/i);
  assert.equal(result.summary.unknownFutureAvailabilityTrainCount, 1);
});

test('Task 2C readiness agrees with Task 2B and the existing evaluator', () => {
  const fleet = [makeTrain(), makeTrain({ trainId: 'BLOCKED-102', operationalStatus: 'UNAVAILABLE' })];
  const result = monitor(fleet);
  for (const train of result.readinessAssessment.trains) {
    const expected = train.needsDataReasons.length > 0
      ? 'NEEDS_DATA'
      : train.eligibility.eligibleForDeployment ? 'READY' : 'BLOCKED';
    assert.equal(train.readiness, expected);
    assert.equal(result.futureAvailabilityByTrainId[train.trainId].status,
      expected === 'READY' ? 'ELIGIBLE_FOR_SELECTED_PERIOD' : 'UNKNOWN');
  }
  assert.equal(result.summary.currentReadyTrainCount, 1);
  assert.equal(result.summary.currentBlockedTrainCount, 1);
});

test('empty fleet and invalid future period are handled explicitly', () => {
  const empty = monitor([]);
  assert.equal(empty.summary.totalTrainCount, 0);
  assert.equal(empty.summary.potentialFutureReadinessRiskTrainCount, 0);
  assert.equal(empty.summary.unknownFutureAvailabilityTrainCount, 0);
  assert.throws(() => monitor([makeTrain()], {
    start: '2026-12-02T00:00:00.000Z',
    end: '2026-12-01T00:00:00.000Z',
  }), RangeError);
});

test('monitoring does not mutate fleet or period input', () => {
  const fleet = [makeTrain()];
  const fleetBefore = structuredClone(fleet);
  const period = { ...PERIOD };
  const periodBefore = structuredClone(period);
  monitor(fleet, period);
  assert.deepEqual(fleet, fleetBefore);
  assert.deepEqual(period, periodBefore);
});
