import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMmtsImportMetadataRecord } from './mmtsImportMetadata';
import type { MmtsImportPreview } from '../types/mmtsRailwayData';

const preview: MmtsImportPreview = {
  datasetKind: 'stations',
  fileName: 'stations.csv',
  status: 'NEEDS_REVIEW',
  totalRows: 3,
  validRows: 2,
  invalidRows: 0,
  needsReviewRows: 1,
  missingHeaders: [],
  unexpectedHeaders: [],
  rows: [],
  validatedRecords: [],
  rejectedReportCsv: '',
  persisted: false,
  contentSha256: 'a'.repeat(64),
  provenance: {
    sourceSystem: 'HYDERABAD_MMTS',
    sourceSnapshotIds: ['scr-snapshot-2021'],
    sourceReferences: ['https://example.invalid/source'],
    declaredVerificationStatuses: ['VERIFIED'],
    receivedAt: '2026-12-01T10:00:00.000Z',
    effectiveVerificationStatus: 'UNVERIFIED',
  },
};

test('builds metadata-only import record and preserves unverified provenance', () => {
  const record = buildMmtsImportMetadataRecord(preview, 'depot-a', 'firebase-user', '2026-12-01T11:00:00.000Z');
  assert.equal(record.id, `mmtsimp_stations_${'a'.repeat(64)}`);
  assert.equal(record.validationStatus, 'NEEDS_REVIEW');
  assert.equal(record.validRows, 2);
  assert.equal(record.invalidRows, 0);
  assert.equal(record.needsReviewRows, 1);
  assert.equal(record.dataProvenance, 'IMPORTED');
  assert.equal(record.verificationStatus, 'UNVERIFIED');
  assert.equal(record.availableForPlanning, false);
  assert.equal(record.sourceSystem, 'HYDERABAD_MMTS');
});

test('stable content identity makes a repeated file detectable without overwriting metadata', () => {
  const first = buildMmtsImportMetadataRecord(preview, 'depot-a', 'firebase-user', '2026-12-01T11:00:00.000Z');
  const repeat = buildMmtsImportMetadataRecord(preview, 'depot-a', 'firebase-user-2', '2026-12-02T11:00:00.000Z');
  assert.equal(first.id, repeat.id);
});

test('rejects malformed hash, timestamps, and counts before persistence', () => {
  assert.throws(() => buildMmtsImportMetadataRecord({ ...preview, contentSha256: 'not-a-hash' }, 'depot-a', 'user'));
  assert.throws(() => buildMmtsImportMetadataRecord({ ...preview, totalRows: -1 }, 'depot-a', 'user'));
  assert.throws(() => buildMmtsImportMetadataRecord({ ...preview, provenance: { ...preview.provenance, receivedAt: 'unknown' } }, 'depot-a', 'user'));
});
