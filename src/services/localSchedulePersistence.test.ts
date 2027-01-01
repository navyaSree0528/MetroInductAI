import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DEPOT, DEMO_OPERATING_DATE, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { runPlanningCoordinator } from './planningCoordinator';
import {
  isLocalScheduleSnapshotCurrent,
  loadLocalScheduleSnapshot,
  LOCAL_SCHEDULE_PROVENANCE,
  saveLocalScheduleProposal,
  type LocalScheduleStorage,
} from './localSchedulePersistence';

function setup() {
  const result = runPlanningCoordinator({
    snapshotId: 'local-save-test', fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE',
  });
  const values = new Map<string, string>();
  const storage: LocalScheduleStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
  return {
    result,
    storage,
    input: {
      depotId: DEFAULT_DEPOT.id,
      plan: result.plan,
      actor: { actorId: 'local-demo', actorLabel: 'Local Demo' },
      planningSnapshotKey: `${result.snapshotId}:${result.fleetSnapshotReference}`,
      currentPlanningSnapshotKey: `${result.snapshotId}:${result.fleetSnapshotReference}`,
      currentOperatingPeriod: result.plan.operatingPeriod!,
      fleetSnapshotReference: result.fleetSnapshotReference,
      source: 'RULE-BASED' as const,
      savedAt: '2026-12-01T02:31:00.000Z',
      createId: (() => { let value = 0; return () => `version-${++value}`; })(),
    },
  };
}

test('local demo save creates version 1, restores after refresh, and retains plan and fleet snapshot metadata', () => {
  const { input, storage } = setup();
  const saved = saveLocalScheduleProposal(input, storage);
  assert.equal(saved.status, 'SAVED');
  assert.equal(saved.snapshot.provenance, LOCAL_SCHEDULE_PROVENANCE);
  assert.equal(saved.snapshot.source, 'RULE-BASED');
  assert.equal(saved.snapshot.schedule.currentVersionNumber, 1);
  assert.equal(saved.snapshot.schedule.currentStatus, 'GENERATED');
  assert.equal(saved.snapshot.versions[0].action, 'GENERATED');
  assert.deepEqual(saved.snapshot.versions[0].plan.deployedTrainIds, input.plan.deployedTrainIds);
  assert.deepEqual(saved.snapshot.versions[0].plan.standbyTrainIds, input.plan.standbyTrainIds);
  assert.equal(saved.snapshot.versions[0].plan.operatingPeriod?.start, input.plan.operatingPeriod?.start);
  assert.equal(saved.snapshot.fleetSnapshotReference, input.fleetSnapshotReference);
  assert.equal(isLocalScheduleSnapshotCurrent(saved.snapshot, input.planningSnapshotKey, input.fleetSnapshotReference), true);

  const restored = loadLocalScheduleSnapshot(DEFAULT_DEPOT.id, storage);
  assert.deepEqual(restored, saved.snapshot);
});

test('same unchanged local proposal is not saved twice, while a changed proposal creates the next version', () => {
  const { input, storage } = setup();
  const first = saveLocalScheduleProposal(input, storage);
  const duplicate = saveLocalScheduleProposal({ ...input, savedAt: '2026-12-01T02:35:00.000Z' }, storage);
  assert.equal(duplicate.status, 'DUPLICATE');
  assert.equal(duplicate.snapshot.versions.length, 1);

  const revisedPlan = { ...input.plan, reward: input.plan.reward + 1 };
  const second = saveLocalScheduleProposal({
    ...input, plan: revisedPlan, savedAt: '2026-12-01T02:40:00.000Z',
  }, storage);
  assert.equal(second.status, 'SAVED');
  assert.equal(second.snapshot.schedule.currentVersionNumber, 2);
  assert.equal(second.snapshot.versions.length, 2);
  assert.equal(second.snapshot.versions[1].parentVersionId, first.snapshot.versions[0].id);
  assert.equal(second.snapshot.versions[1].action, 'REVISED');
  assert.deepEqual(second.snapshot.versions[1].changedPlanFields, ['reward']);
  const earlierProposalAgain = saveLocalScheduleProposal({
    ...input, savedAt: '2026-12-01T02:45:00.000Z',
  }, storage);
  assert.equal(earlierProposalAgain.status, 'DUPLICATE');
  assert.equal(earlierProposalAgain.snapshot.versions.length, 2);
});

test('stale planning snapshots and operating periods are rejected before local save', () => {
  const { input, storage } = setup();
  assert.throws(() => saveLocalScheduleProposal({ ...input, currentPlanningSnapshotKey: 'new-fleet-snapshot' }, storage), /stale.*planning snapshot/i);
  assert.throws(() => saveLocalScheduleProposal({
    ...input,
    currentOperatingPeriod: { ...input.currentOperatingPeriod, end: '2026-12-01T04:00:00.000Z' },
  }, storage), /stale.*operating period/i);
  assert.equal(loadLocalScheduleSnapshot(DEFAULT_DEPOT.id, storage), null);
});
