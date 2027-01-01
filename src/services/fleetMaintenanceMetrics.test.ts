import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_DEMO_FLEET, DEFAULT_DEPOT, executeInductionPlanning } from './aiInductionEngine';
import { calculateFleetMaintenanceMetrics } from './fleetMaintenanceMetrics';

test('central maintenance metrics distinguish record statuses, mileage, eligibility blocks, and plan holding', () => {
  const decision = executeInductionPlanning(INITIAL_DEMO_FLEET, 8, DEFAULT_DEPOT);
  const metrics = calculateFleetMaintenanceMetrics(
    INITIAL_DEMO_FLEET,
    decision.eligibilityResults,
    decision.maintenanceTrainIds,
  );

  assert.deepEqual(metrics, {
    maintenanceMarkedDueCount: 2,
    maintenanceMarkedOverdueCount: 0,
    mileageThresholdReachedCount: 1,
    mileageApproachingThresholdCount: 2,
    maintenanceEligibilityBlockedCount: 3,
    maintenanceHoldingCount: 3,
  });

  const eligibility = new Map((decision.eligibilityResults ?? []).map((result) => [result.trainId, result]));
  const rejectionCodes = (trainId: string) => new Set(eligibility.get(trainId)?.rejectionReasons.map((reason) => reason.code) ?? []);
  assert.equal(eligibility.get('T-109')?.eligibleForDeployment, false);
  assert.ok(rejectionCodes('T-109').has('UNAVAILABLE'));
  assert.equal(eligibility.get('T-111')?.eligibleForDeployment, false);
  assert.ok(rejectionCodes('T-111').has('CRITICAL_MAINTENANCE'));
  assert.equal(eligibility.get('T-104')?.eligibleForDeployment, false);
  assert.ok(rejectionCodes('T-104').has('CLEANING_REQUIRED'));
  assert.ok(rejectionCodes('T-104').has('NOT_OPERATIONALLY_READY'));
  for (const trainId of ['T-102', 'T-110']) {
    assert.equal(eligibility.get(trainId)?.eligibleForDeployment, false, `${trainId} remains ineligible`);
    assert.ok(rejectionCodes(trainId).has('MAINTENANCE_DUE'), `${trainId} retains the maintenance block`);
  }
});

test('each metric counts train IDs once and does not infer maintenance from a legacy recorded status', () => {
  const train = INITIAL_DEMO_FLEET.find((candidate) => candidate.trainId === 'T-109');
  assert.ok(train);
  const result = {
    trainId: train.trainId,
    eligibleForDeployment: false,
    eligibleForStandby: false,
    rejectionReasons: [{ code: 'UNAVAILABLE' as const, message: 'Unavailable', appliesTo: 'BOTH' as const }],
    warnings: [],
  };
  const metrics = calculateFleetMaintenanceMetrics([train, { ...train }], [result, result], []);

  assert.equal(metrics.maintenanceMarkedDueCount, 0);
  assert.equal(metrics.maintenanceEligibilityBlockedCount, 0);
  assert.equal(metrics.maintenanceHoldingCount, 0);
});
