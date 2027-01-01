import assert from 'node:assert/strict';
import test from 'node:test';
import type { MaintenanceBatchTrainProposal, TrainSet } from '../types';
import { INITIAL_DEMO_FLEET } from './aiInductionEngine';
import {
  loadSyntheticDemoImportSnapshot,
  saveSyntheticDemoImportSnapshot,
  type SyntheticDemoStorage,
} from './syntheticDemoImport';
import { applyReviewedMaintenanceBatchLocally } from './localMaintenanceBatch';

class MemoryStorage implements SyntheticDemoStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

const depotId = INITIAL_DEMO_FLEET[0].depotId;
const sourceFileName = 'maintenance-preview.csv';

function proposal(train: TrainSet = INITIAL_DEMO_FLEET[0]): MaintenanceBatchTrainProposal {
  return {
    trainId: train.trainId,
    documentId: train.id,
    sourceFileName,
    fields: [
      { field: 'mileage', currentValue: train.mileage, proposedValue: train.mileage + 125, sourceReferences: ['row 2'] },
      { field: 'cleaningStatus', currentValue: train.cleaningStatus, proposedValue: train.cleaningStatus === 'CLEAN' ? 'DIRTY' : 'CLEAN', sourceReferences: ['row 2'] },
    ],
  };
}

test('applies only selected local fields and leaves the other fleet fields unchanged', () => {
  const storage = new MemoryStorage();
  const train = INITIAL_DEMO_FLEET[0];
  const input = proposal(train);
  input.fields = [input.fields[0]];

  const applied = applyReviewedMaintenanceBatchLocally({
    depotId, proposals: [input], currentFleet: INITIAL_DEMO_FLEET, maintenanceEvents: [], storage,
    now: '2026-12-31T00:00:00.000Z',
  });
  const updated = applied.fleet.find((item) => item.id === train.id);

  assert.equal(applied.results[0].status, 'SUCCESS');
  assert.deepEqual(applied.results[0].changedFields, ['mileage']);
  assert.equal(updated?.mileage, train.mileage + 125);
  assert.equal(updated?.maintenanceStatus, train.maintenanceStatus);
  assert.equal(updated?.cleaningStatus, train.cleaningStatus);
  assert.equal(updated?.operationalReadiness, train.operationalReadiness);
  assert.equal(updated?.currentStatus, train.currentStatus);
  assert.equal(updated?.dataProvenance, 'IMPORTED');
  assert.equal(updated?.verificationStatus, 'UNVERIFIED');
});

test('rejects invalid values and skips fleet changes made after preview', () => {
  const storage = new MemoryStorage();
  const train = INITIAL_DEMO_FLEET[0];
  const staleTrain = INITIAL_DEMO_FLEET[1];
  const invalid = proposal(train);
  invalid.fields = [{ field: 'operationalReadiness', currentValue: train.operationalReadiness, proposedValue: 'yes' }];
  const stale = proposal(staleTrain);
  const currentFleet = INITIAL_DEMO_FLEET.map((item) => item.id === staleTrain.id ? { ...item, mileage: item.mileage + 1 } : item);

  const applied = applyReviewedMaintenanceBatchLocally({ depotId, proposals: [invalid, stale], currentFleet, maintenanceEvents: [], storage });
  assert.deepEqual(applied.results.map(({ status }) => status), ['FAILED', 'SKIPPED_CONFLICT']);
  assert.equal(applied.fleet.find((item) => item.id === staleTrain.id)?.mileage, staleTrain.mileage + 1);
  assert.equal(loadSyntheticDemoImportSnapshot(depotId, storage), null);
});

test('persists local updates in the existing demo snapshot so they survive reload', () => {
  const storage = new MemoryStorage();
  const train = INITIAL_DEMO_FLEET[0];
  saveSyntheticDemoImportSnapshot({
    version: 1, configuredDepotId: depotId, importedAt: '2026-12-30T00:00:00.000Z',
    fleet: [...INITIAL_DEMO_FLEET], maintenanceEvents: [],
  }, storage);

  const applied = applyReviewedMaintenanceBatchLocally({
    depotId, proposals: [proposal(train)], currentFleet: INITIAL_DEMO_FLEET, maintenanceEvents: [], storage,
    now: '2026-12-31T00:00:00.000Z',
  });
  const reloaded = loadSyntheticDemoImportSnapshot(depotId, storage);

  assert.equal(applied.results[0].status, 'SUCCESS');
  assert.equal(reloaded?.fleet.find((item) => item.trainId === train.trainId)?.mileage, train.mileage + 125);
});

test('does not claim success when local storage persistence fails', () => {
  const failingStorage: SyntheticDemoStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('storage unavailable'); },
  };
  const currentFleet = [...INITIAL_DEMO_FLEET];
  const applied = applyReviewedMaintenanceBatchLocally({
    depotId, proposals: [proposal()], currentFleet, maintenanceEvents: [], storage: failingStorage,
  });

  assert.equal(applied.results[0].status, 'FAILED');
  assert.match(applied.results[0].error ?? '', /storage unavailable/);
  assert.deepEqual(applied.fleet, currentFleet);
});

test('does not mutate the fleet snapshot passed by the caller', () => {
  const storage = new MemoryStorage();
  const currentFleet = INITIAL_DEMO_FLEET.map((train) => ({ ...train })) as TrainSet[];
  const before = currentFleet.map((train) => ({ ...train }));
  applyReviewedMaintenanceBatchLocally({ depotId, proposals: [proposal(currentFleet[0])], currentFleet, maintenanceEvents: [], storage });
  assert.deepEqual(currentFleet, before);
});
