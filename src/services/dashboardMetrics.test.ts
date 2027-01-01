import assert from 'node:assert/strict';
import test from 'node:test';
import type { DepotConfig, HourlyDemandCycle, InductionDecisionPlan, TrainSet } from '../types';
import { calculateDashboardMetrics } from './dashboardMetrics';

const depot: DepotConfig = {
  id: 'depot-a', code: 'A', name: 'A', location: 'A', totalTracks: 4,
  totalCapacity: 4, nominalTrainCapacity: 1000, comfortFactor: 0.75, minStandbyBuffer: 1,
};

const makeTrain = (trainId: string): TrainSet => ({ trainId, id: trainId } as TrainSet);
const makeCycle = (hour: number, demand = 1000, capacity = 750): HourlyDemandCycle => ({
  hour, predictedDemand: demand, carryingCapacity: capacity, satisfactionRate: 75,
  isPeak: hour === 8,
} as HourlyDemandCycle);
const makeDecision = (eligibleIds: string[], deployedTrainIds = ['T-1'], fleetIds = eligibleIds): InductionDecisionPlan => ({
  deployedTrainIds,
  standbyTrainIds: [],
  maintenanceTrainIds: [],
  eligibilityResults: fleetIds.map((trainId) => ({ trainId, eligibleForDeployment: eligibleIds.includes(trainId) })),
} as unknown as InductionDecisionPlan);

test('deployment count and capacity projection use the same eligibility snapshot', () => {
  const metrics = calculateDashboardMetrics(
    [makeTrain('T-1'), makeTrain('T-2'), makeTrain('T-3')],
    [makeCycle(8, 2000)],
    makeDecision(['T-1', 'T-2'], ['T-1'], ['T-1', 'T-2', 'T-3']),
    depot,
    8,
  );
  assert.equal(metrics.activeDeployedCount, 1);
  assert.equal(metrics.eligibleTrainCount, 2);
  assert.equal(metrics.availableCapacity, 1500);
  assert.equal(metrics.projectedPeakSatisfaction, 75);
  assert.equal(metrics.currentHourSatisfaction, 75);
});

test('empty fleet does not render unavailable values as zero', () => {
  const metrics = calculateDashboardMetrics([], [makeCycle(8)], makeDecision([]), depot, 8);
  assert.equal(metrics.hasOperationalSnapshot, false);
  assert.equal(metrics.totalFleetCount, null);
  assert.equal(metrics.activeDeployedCount, null);
  assert.equal(metrics.eligibleTrainCount, null);
  assert.equal(metrics.availableCapacity, null);
  assert.equal(metrics.projectedPeakSatisfaction, null);
  assert.equal(metrics.dailyDemandSatisfaction, null);
});

test('missing eligibility evidence fails closed instead of using a weaker readiness filter', () => {
  const metrics = calculateDashboardMetrics(
    [makeTrain('T-1')], [makeCycle(8)], makeDecision([]), depot, 8,
  );
  assert.equal(metrics.hasOperationalSnapshot, false);
  assert.equal(metrics.eligibleTrainCount, null);
  assert.equal(metrics.availableCapacity, null);
});

test('zero or missing demand denominator is unavailable rather than zero percent', () => {
  const metrics = calculateDashboardMetrics(
    [makeTrain('T-1')], [makeCycle(8, 0)], makeDecision(['T-1']), depot, 8,
  );
  assert.equal(metrics.projectedPeakSatisfaction, null);
  assert.equal(metrics.dailyDemandSatisfaction, null);
});
