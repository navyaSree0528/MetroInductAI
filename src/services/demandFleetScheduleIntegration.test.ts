import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DEPOT, DEMO_OPERATING_DATE, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { runPlanningCoordinator } from './planningCoordinator';
import { adaptDemandForecastForAllocation } from './demandAllocationAdapter';
import { createGeneratedScheduleVersion } from './scheduleLifecycle';

function planAtEight() {
  return runPlanningCoordinator({
    snapshotId: `integration:${DEFAULT_DEPOT.id}:${DEMO_OPERATING_DATE}:08:BASELINE`,
    fleet: INITIAL_DEMO_FLEET,
    depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE,
    selectedHour: 8,
    scenario: 'BASELINE',
  });
}

test('shared synthetic forecast flows through readiness, deterministic allocation, and simulated schedule', () => {
  const result = planAtEight();
  assert.equal(result.activeCycle.hour, 8);
  assert.ok(result.activeCycle.demandForecast);
  assert.equal(adaptDemandForecastForAllocation(result.activeCycle.demandForecast ?? null, result.activeCycle.demandForecast!.operatingPeriod).status, 'READY');

  const selectedTrainIds = [...result.plan.deployedTrainIds, ...result.plan.standbyTrainIds];
  const eligibleIds = new Set(result.fleet.result.eligibleTrainIds);
  assert.ok(selectedTrainIds.every((trainId) => eligibleIds.has(trainId)));
  assert.ok(!selectedTrainIds.includes('T-109'));
  assert.ok(!selectedTrainIds.includes('T-111'));
  assert.ok(!result.plan.deployedTrainIds.includes('T-102'));
  assert.ok(!result.plan.deployedTrainIds.includes('T-110'));

  const schedule = createGeneratedScheduleVersion(
    'schedule-integration-test', result.plan.depotId, result.plan,
    { actorId: 'demo-reviewer', actorLabel: 'Demo reviewer' },
    'schedule-version-integration-test', '2026-12-01T00:00:00.000Z',
  );
  assert.deepEqual(schedule.plan.deployedTrainIds, result.plan.deployedTrainIds);
  assert.deepEqual(schedule.plan.standbyTrainIds, result.plan.standbyTrainIds);
  assert.equal(schedule.simulated, true);
  assert.equal(schedule.plan.operatingPeriod?.start, result.activeCycle.demandForecast?.operatingPeriod.start);
});

test('identical period, fleet, and scenario produce the same train assignments on repeat', () => {
  const first = planAtEight();
  const second = planAtEight();
  assert.deepEqual(first.plan.deployedTrainIds, second.plan.deployedTrainIds);
  assert.deepEqual(first.plan.standbyTrainIds, second.plan.standbyTrainIds);
  assert.equal(first.plan.requiredTrains, second.plan.requiredTrains);
  assert.equal(first.plan.predictedDemand, second.plan.predictedDemand);
});
