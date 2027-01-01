import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { validateFleetSnapshot } from './fleetDocumentValidation';

test('accepts complete fleet documents and preserves unrecognized source fields', () => {
  const source = { ...INITIAL_DEMO_FLEET[0], sourceExtension: { reviewedBySource: true } };
  const result = validateFleetSnapshot([{ documentId: source.id, data: source }], source.depotId);
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual((result.trains[0] as typeof source).sourceExtension, source.sourceExtension);
});

test('rejects malformed required fields and unknown enum values without coercion', () => {
  const source = { ...INITIAL_DEMO_FLEET[0], mileage: '38400', operationalStatus: 'READY' };
  const result = validateFleetSnapshot([{ documentId: source.id, data: source }], source.depotId);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.deepEqual(result.issues[0].reasons, [
      'mileage must be a finite number at least 0.',
      'operationalStatus has an unknown value.',
    ]);
  }
});

test('rejects document identity, depot mismatch, and duplicate train IDs as a whole snapshot', () => {
  const first = INITIAL_DEMO_FLEET[0];
  const second = { ...INITIAL_DEMO_FLEET[1], trainId: first.trainId };
  const result = validateFleetSnapshot([
    { documentId: first.id, data: first },
    { documentId: second.id, data: second },
    { documentId: 'wrong-document', data: { ...INITIAL_DEMO_FLEET[2], depotId: 'other-depot' } },
  ], first.depotId);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.issues.length, 2);
    assert.match(result.issues[0].reasons[0], /duplicate trainId/i);
    assert.match(result.issues[1].reasons.join(' '), /document ID does not match/i);
    assert.match(result.issues[1].reasons.join(' '), /depotId does not match/i);
  }
});

test('allows absent optional legacy fields while retaining them as unknown rather than inventing values', () => {
  const { operationalStatus: _operationalStatus, fitnessCertificate: _fitnessCertificate, ...legacyRecord } = INITIAL_DEMO_FLEET[0];
  const result = validateFleetSnapshot([{ documentId: legacyRecord.id, data: legacyRecord }], legacyRecord.depotId);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.trains[0].operationalStatus, undefined);
    assert.equal(result.trains[0].fitnessCertificate, undefined);
  }
});
