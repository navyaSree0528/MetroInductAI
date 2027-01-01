import assert from 'node:assert/strict';
import test from 'node:test';
import type { InductionDecisionPlan, ScheduleActorMetadata } from '../types';
import {
  createGeneratedScheduleVersion,
  createScheduleTransitionVersion,
  parseInductionScheduleRecord,
  parseInductionScheduleVersion,
  runScheduleWrite,
  ScheduleLifecycleError,
  SchedulePersistenceError,
} from './scheduleLifecycle';

const actor: ScheduleActorMetadata = { actorId: 'demo-user', actorLabel: 'Demo Reviewer' };
const plan: InductionDecisionPlan = {
  id: 'decision-1', depotId: 'depot-demo', timePeriod: '08:00 - 09:00', timestamp: '2026-12-01T02:30:00Z',
  predictedDemand: 1000, requiredTrains: 2, deployedTrainIds: ['T-1', 'T-2'], standbyTrainIds: ['T-3'],
  maintenanceTrainIds: [], lookaheadScore: 90, lookaheadProjectedDeficit: 0, futureReserveMargin: 1,
  reward: 50, rationale: { 'T-1': 'Eligible' },
};

function generated() {
  return createGeneratedScheduleVersion('schedule-1', plan.depotId, plan, actor, 'version-1', '2026-12-01T02:31:00Z');
}

function transition(current: ReturnType<typeof generated>, action: Parameters<typeof createScheduleTransitionVersion>[1]['action'], overrides: Partial<Parameters<typeof createScheduleTransitionVersion>[1]> = {}) {
  return createScheduleTransitionVersion(current, {
    action, actor, versionId: `version-${current.versionNumber + 1}`,
    createdAt: `2026-12-01T02:3${current.versionNumber + 2}:00Z`, ...overrides,
  });
}

test('allows generated submission and approval with immutable full plan snapshots', () => {
  const initial = generated();
  const review = transition(initial, 'SUBMIT_FOR_REVIEW', { reviewNote: 'Please review assumptions.' });
  const approved = transition(review, 'APPROVE', { reviewNote: 'Prototype review complete.' });
  assert.deepEqual(review.plan, plan);
  assert.deepEqual(approved.plan, plan);
  assert.equal(initial.status, 'GENERATED');
  assert.equal(review.status, 'UNDER_REVIEW');
  assert.equal(approved.status, 'APPROVED');
  assert.equal(approved.parentVersionId, review.id);
  assert.equal(approved.simulated, true);
});

test('requires review before approval or rejection and rejects invalid transitions', () => {
  const initial = generated();
  assert.throws(() => transition(initial, 'APPROVE'), ScheduleLifecycleError);
  assert.throws(() => transition(initial, 'REJECT', { rejectionReason: 'No' }), ScheduleLifecycleError);
  const review = transition(initial, 'SUBMIT_FOR_REVIEW');
  assert.throws(() => transition(review, 'SUBMIT_FOR_REVIEW'), ScheduleLifecycleError);
  const approved = transition(review, 'APPROVE');
  assert.throws(() => transition(approved, 'REVISE', { revisedPlan: plan }), ScheduleLifecycleError);
});

test('rejects a blank reason and records a supplied reason on a rejected snapshot', () => {
  const review = transition(generated(), 'SUBMIT_FOR_REVIEW');
  assert.throws(() => transition(review, 'REJECT', { rejectionReason: '   ' }), /non-empty rejection reason/);
  const rejected = transition(review, 'REJECT', { rejectionReason: 'Insufficient standby reserve.' });
  assert.equal(rejected.status, 'REJECTED');
  assert.equal(rejected.rejectionReason, 'Insufficient standby reserve.');
});

test('rejected revisions create a new generated snapshot and preserve the rejection history', () => {
  const initial = generated();
  const review = transition(initial, 'SUBMIT_FOR_REVIEW');
  const rejected = transition(review, 'REJECT', { rejectionReason: 'Revise the simulated demand period.' });
  const revisedPlan = { ...plan, predictedDemand: 1200, requiredTrains: 3 };
  const revised = transition(rejected, 'REVISE', { revisedPlan });
  const history = [initial, review, rejected, revised];

  assert.deepEqual(history.map((version) => version.status), ['GENERATED', 'UNDER_REVIEW', 'REJECTED', 'GENERATED']);
  assert.equal(history[2].rejectionReason, 'Revise the simulated demand period.');
  assert.deepEqual(history[0].plan, plan);
  assert.deepEqual(history[2].plan, plan);
  assert.deepEqual(revised.plan, revisedPlan);
  assert.equal(revised.parentVersionId, rejected.id);
  assert.deepEqual(revised.changedPlanFields, ['predictedDemand', 'requiredTrains']);
});

test('failed persistence does not return a successful lifecycle result', async () => {
  await assert.rejects(
    runScheduleWrite(async () => { throw new Error('private Firebase failure detail'); }),
    (error: unknown) => error instanceof SchedulePersistenceError && !error.message.includes('private Firebase'),
  );
  assert.equal(await runScheduleWrite(async () => 'committed'), 'committed');
});

test('Firestore schedule boundaries accept valid simulated records and reject malformed or cross-depot data', () => {
  const version = generated();
  const schedule = {
    id: 'schedule-1', depotId: plan.depotId, currentVersionId: version.id, currentVersionNumber: 1,
    currentStatus: 'GENERATED', createdAt: version.createdAt, updatedAt: version.createdAt, createdBy: actor, simulated: true,
  };
  assert.deepEqual(parseInductionScheduleRecord(schedule, plan.depotId), schedule);
  assert.equal(parseInductionScheduleRecord({ ...schedule, depotId: 'other-depot' }, plan.depotId), null);
  assert.equal(parseInductionScheduleRecord({ ...schedule, currentVersionNumber: '1' }, plan.depotId), null);
  assert.deepEqual(parseInductionScheduleVersion(version, plan.depotId, 'schedule-1'), version);
  assert.equal(parseInductionScheduleVersion({ ...version, plan: { ...plan, predictedDemand: Number.NaN } }, plan.depotId, 'schedule-1'), null);
  assert.equal(parseInductionScheduleVersion({ ...version, scheduleId: 'other-schedule' }, plan.depotId, 'schedule-1'), null);
});
