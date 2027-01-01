import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DEPOT, DEMO_OPERATING_DATE, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { runPlanningCoordinator } from './planningCoordinator';
import { adaptDemandForecastForAllocation } from './demandAllocationAdapter';
import { createGeneratedScheduleVersion } from './scheduleLifecycle';
import { applyReviewedMaintenanceBatchLocally } from './localMaintenanceBatch';
import type { SyntheticDemoStorage } from './syntheticDemoImport';

class MemoryStorage implements SyntheticDemoStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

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

test('an explicitly accepted maintenance update recalculates eligibility before allocation and schedule generation', () => {
  const train = INITIAL_DEMO_FLEET.find((item) => item.trainId === 'T-101');
  assert.ok(train);
  const applied = applyReviewedMaintenanceBatchLocally({
    depotId: DEFAULT_DEPOT.id,
    currentFleet: INITIAL_DEMO_FLEET,
    maintenanceEvents: [],
    storage: new MemoryStorage(),
    now: '2026-12-01T00:00:00.000Z',
    proposals: [{
      trainId: train.trainId,
      documentId: train.id,
      sourceFileName: 'accepted-maintenance-preview.csv',
      fields: [{ field: 'maintenanceStatus', currentValue: train.maintenanceStatus, proposedValue: 'DUE', sourceReferences: ['row 2'] }],
    }],
  });
  assert.equal(applied.results[0].status, 'SUCCESS');

  const result = runPlanningCoordinator({
    snapshotId: `integration-maintenance:${DEFAULT_DEPOT.id}:${DEMO_OPERATING_DATE}:08:BASELINE`,
    fleet: applied.fleet,
    depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE,
    selectedHour: 8,
    scenario: 'BASELINE',
  });
  assert.equal(result.fleet.result.eligibilityResults.find((item) => item.trainId === train.trainId)?.eligibleForDeployment, false);
  assert.ok(!result.plan.deployedTrainIds.includes(train.trainId));
  assert.ok(!result.plan.standbyTrainIds.includes(train.trainId));

  const schedule = createGeneratedScheduleVersion(
    'schedule-maintenance-integration-test', result.plan.depotId, result.plan,
    { actorId: 'demo-reviewer', actorLabel: 'Demo reviewer' },
    'schedule-version-maintenance-integration-test', '2026-12-01T00:00:00.000Z',
  );
  assert.ok(!schedule.plan.deployedTrainIds.includes(train.trainId));
  assert.ok(!schedule.plan.standbyTrainIds.includes(train.trainId));
});
