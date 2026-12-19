import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { previewLegacyTrainMigration } from './trainDataMigration';

function legacyTrain(index: number) {
  return {
    ...INITIAL_DEMO_FLEET[index],
    operationalStatus: undefined,
    fitnessCertificate: undefined,
    mileageLimitKm: undefined,
    maintenanceDueDate: undefined,
  };
}

test('legacy maintenance status maps directly but missing safety fields require review', () => {
  const preview = previewLegacyTrainMigration(legacyTrain(1));
  assert.equal(preview.proposedOperationalStatus, 'MAINTENANCE');
  assert.equal(preview.requiresReview, true);
  assert.ok(preview.unresolvedFields.includes('fitnessCertificate'));
  assert.ok(preview.unresolvedFields.includes('mileageLimitKm'));
  assert.ok(preview.unresolvedFields.includes('maintenanceDueDate'));
});

test('legacy deployed status is conservatively previewed as unavailable pending review', () => {
  const preview = previewLegacyTrainMigration(legacyTrain(0));
  assert.equal(preview.proposedOperationalStatus, 'UNAVAILABLE');
  assert.equal(preview.requiresReview, true);
  assert.ok(preview.unresolvedFields.includes('currentAssignment'));
});

test('migration preview does not modify its input train', () => {
  const train = legacyTrain(0);
  const before = structuredClone(train);
  previewLegacyTrainMigration(train);
  assert.deepEqual(train, before);
});
