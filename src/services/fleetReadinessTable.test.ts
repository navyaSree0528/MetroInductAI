import assert from 'node:assert/strict';
import test from 'node:test';
import type { TrainSet } from '../types';
import { DEFAULT_DEPOT, DEMO_DATA_AS_OF, getDemoOperatingPeriod, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { assessFleetReadiness } from './fleetReadinessAssessment';
import { buildFleetReadinessTableRows } from './fleetReadinessTable';

function train(changes: Partial<TrainSet> = {}): TrainSet {
  return {
    ...INITIAL_DEMO_FLEET[0],
    id: 'UI-HOLD',
    trainId: 'UI-HOLD',
    depotId: DEFAULT_DEPOT.id,
    operationalStatus: 'MAINTENANCE',
    maintenanceStatus: 'IN_PROGRESS',
    operationalReadiness: false,
    activeRestrictions: [{ code: 'ACTIVE-HOLD', description: 'Hold remains active pending authorized review.', active: true, blocksDeployment: true, criticalMaintenance: true }],
    currentAssignment: null,
    ...changes,
  };
}

test('readiness table groups duplicate train IDs and repeated issue messages into one blocked row', () => {
  const first = train();
  const second = { ...first };
  const assessment = assessFleetReadiness({
    fleet: [first, second],
    operatingPeriod: getDemoOperatingPeriod(8),
    assessmentAt: DEMO_DATA_AS_OF,
    deadlineHorizonDays: 7,
  });

  const rows = buildFleetReadinessTableRows([first, second], assessment);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].trainId, 'UI-HOLD');
  assert.equal(rows[0].status, 'BLOCKED');
  assert.equal(rows[0].allocationEligibility, 'NOT_ELIGIBLE');
  assert.ok(rows[0].issues.includes('Hold remains active pending authorized review.'));
  assert.equal(rows[0].issues.filter((issue) => issue === 'Hold remains active pending authorized review.').length, 1);
  assert.equal(rows[0].assessments.length, 2);
});

test('an explicit maintenance completion event is not an input that clears a current restriction', () => {
  const heldTrain = train();
  const assessment = assessFleetReadiness({
    fleet: [heldTrain],
    operatingPeriod: getDemoOperatingPeriod(8),
    assessmentAt: DEMO_DATA_AS_OF,
    deadlineHorizonDays: 7,
  });
  const row = buildFleetReadinessTableRows([heldTrain], assessment)[0];

  assert.equal(row.status, 'BLOCKED');
  assert.equal(row.allocationEligibility, 'NOT_ELIGIBLE');
  assert.equal(row.train.activeRestrictions?.[0].active, true);
});
