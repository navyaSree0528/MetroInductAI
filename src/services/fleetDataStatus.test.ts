import assert from 'node:assert/strict';
import test from 'node:test';
import type { TrainSet } from '../types';
import {
  getFleetDataStatus,
  getFleetDataStatusLabel,
  getFleetDataStatusNotice,
} from './fleetDataStatus';

const demoRecord: Pick<TrainSet, 'dataProvenance' | 'verificationStatus'> = {
  dataProvenance: 'SYNTHETIC_DEMO',
  verificationStatus: 'UNVERIFIED',
};

test('empty and seeded demo fleets are identified without treating demo values as verified', () => {
  assert.equal(getFleetDataStatus([]), 'EMPTY');
  assert.equal(getFleetDataStatus([demoRecord, demoRecord]), 'DEMO');
  assert.match(getFleetDataStatusLabel('DEMO'), /synthetic, unverified/i);
  assert.match(getFleetDataStatusNotice('DEMO'), /illustrative only, not a railway deployment decision/i);
});

test('imported or legacy records remain unverified unless explicitly marked verified', () => {
  assert.equal(getFleetDataStatus([{ dataProvenance: 'IMPORTED' }]), 'UNVERIFIED');
  assert.equal(getFleetDataStatus([{ dataProvenance: 'USER_PROVIDED', verificationStatus: 'VERIFIED' }]), 'VERIFIED');
  assert.equal(getFleetDataStatus([{ dataProvenance: 'UNKNOWN', verificationStatus: 'VERIFIED' }]), 'UNVERIFIED');
});

test('mixed demo and reviewed records are not reported as a fully verified fleet', () => {
  assert.equal(getFleetDataStatus([
    demoRecord,
    { dataProvenance: 'IMPORTED', verificationStatus: 'VERIFIED' },
  ]), 'MIXED');
  assert.equal(getFleetDataStatus([
    { dataProvenance: 'IMPORTED', verificationStatus: 'VERIFIED' },
    { dataProvenance: 'IMPORTED' },
  ]), 'MIXED');
});
