import assert from 'node:assert/strict';
import test from 'node:test';
import { auth } from '../firebase';
import { INITIAL_DEMO_FLEET } from './aiInductionEngine';
import {
  createSimulatedSchedule,
  recordAuditLog,
  subscribeToFleet,
  subscribeToLatestSimulatedSchedule,
  subscribeToScheduleVersions,
  applyReviewedMaintenanceTrainUpdate,
  updateTrainState,
} from './dataService';

test('unauthenticated startup uses the local fleet without creating a Firestore fleet listener', async () => {
  await auth.authStateReady();
  assert.equal(auth.currentUser, null, 'this isolated test must not carry a Firebase identity');
  let fleet: typeof INITIAL_DEMO_FLEET | undefined;
  const unsubscribe = subscribeToFleet('depot-central-01', 'demo-role-user', (value) => { fleet = value; });
  unsubscribe();
  assert.equal(fleet, INITIAL_DEMO_FLEET);
});

test('unauthenticated schedule subscriptions return empty local state without Firestore access', async () => {
  await auth.authStateReady();
  assert.equal(auth.currentUser, null);
  let schedule: unknown = 'unset';
  let versions: unknown = 'unset';
  subscribeToLatestSimulatedSchedule('depot-central-01', 'demo-role-user', (value) => { schedule = value; });
  subscribeToScheduleVersions('depot-central-01', 'schedule-demo', 'demo-role-user', (value) => { versions = value; });
  assert.equal(schedule, null);
  assert.deepEqual(versions, []);
});

test('demo profile identifiers cannot authorize protected writes', async () => {
  await auth.authStateReady();
  assert.equal(auth.currentUser, null);
  const testTrain = { ...INITIAL_DEMO_FLEET[0] };
  await assert.rejects(updateTrainState('depot-central-01', testTrain), /Firebase-authenticated user is required/);
  await assert.rejects(applyReviewedMaintenanceTrainUpdate('depot-central-01', 'local-demo-user', {
    trainId: testTrain.trainId,
    documentId: testTrain.id,
    sourceFileName: 'maintenance-preview.csv',
    fields: [{ field: 'mileage', currentValue: testTrain.mileage, proposedValue: testTrain.mileage + 1 }],
  }), /Firebase-authenticated user is required/);
  await assert.rejects(createSimulatedSchedule('depot-central-01', { depotId: 'depot-central-01' } as never, {
    actorId: 'mgr-central-01', actorLabel: 'Demo depot manager',
  }), /Firebase-authenticated user is required/);
  assert.equal(await recordAuditLog({
    id: 'demo-audit-only', userId: 'mgr-central-01', depotId: 'depot-central-01',
    action: 'SIMULATED_PERIOD_ADVANCED', details: 'Local demo only', timestamp: new Date().toISOString(),
  }), false);
});
