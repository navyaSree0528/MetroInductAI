import assert from 'node:assert/strict';
import test from 'node:test';
import { validateGeographicProvenance, validateMmtsScope, type GeographicProvenance } from '../types/geographicProvenance';

const mmts = (overrides: Partial<GeographicProvenance> = {}): GeographicProvenance => ({
  datasetId: 'mmts-fixture', geography: 'HYDERABAD', transportSystem: 'HYDERABAD_MMTS',
  origin: 'OBSERVED', verification: 'VERIFIED', useScope: 'MMTS_RESEARCH',
  sourceReference: 'fixture-only', sourceSha256: null, ...overrides,
});

test('rejects source-system and geography mismatches, including BMRCL and MTA contamination', () => {
  for (const value of [
    mmts({ transportSystem: 'BMRCL', geography: 'HYDERABAD' }),
    mmts({ transportSystem: 'MTA_NYC_SUBWAY', geography: 'HYDERABAD' }),
    mmts({ transportSystem: 'HMRL', geography: 'BENGALURU' }),
  ]) assert.equal(validateGeographicProvenance(value).valid, false);
  assert.equal(validateMmtsScope(mmts({ transportSystem: 'BMRCL', geography: 'BENGALURU' })).valid, false);
  assert.equal(validateMmtsScope(mmts({ transportSystem: 'MTA_NYC_SUBWAY', geography: 'NEW_YORK' })).valid, false);
});

test('keeps HMRL separate and permits only Hyderabad MMTS in the MMTS research scope', () => {
  assert.equal(validateMmtsScope(mmts()).valid, true);
  assert.equal(validateMmtsScope(mmts({ transportSystem: 'HMRL', useScope: 'HMRL_NETWORK_ONLY' })).valid, false);
});

test('synthetic data is restricted to demonstration/test and cannot pass operational validation', () => {
  const synthetic = mmts({ transportSystem: 'SYNTHETIC_SCENARIO', origin: 'SYNTHETIC', verification: 'NOT_APPLICABLE', useScope: 'DEMONSTRATION_ONLY' });
  assert.equal(validateGeographicProvenance(synthetic).valid, true);
  assert.equal(validateMmtsScope(synthetic).valid, false);
  assert.equal(validateGeographicProvenance({ ...synthetic, useScope: 'MMTS_RESEARCH' }).valid, false);
  assert.equal(validateMmtsScope(mmts({ verification: 'UNVERIFIED' }), true).valid, false);
});

test('requires stable identity and correctly formatted optional source hash', () => {
  assert.ok(validateGeographicProvenance(mmts({ datasetId: ' ' })).issues.some((item) => item.code === 'DATASET_ID_MISSING'));
  assert.ok(validateGeographicProvenance(mmts({ sourceSha256: 'not-a-hash' })).issues.some((item) => item.code === 'SOURCE_HASH_INVALID'));
  assert.equal(validateGeographicProvenance(mmts({ sourceSha256: 'a'.repeat(64) })).valid, true);
});
