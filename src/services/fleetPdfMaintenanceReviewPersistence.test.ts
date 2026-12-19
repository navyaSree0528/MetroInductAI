import assert from 'node:assert/strict';
import test from 'node:test';
import type { FleetPdfMaintenanceFinding } from './fleetPdfMaintenanceFindings';
import { applyPdfMaintenanceFindingReview } from './fleetPdfMaintenanceReview';
import {
  createPdfMaintenanceReviewPersistence,
  getPdfMaintenanceFindingId,
  getPdfMaintenanceFindingLocalKey,
  PdfMaintenanceReviewPersistenceError,
  type PdfMaintenanceReviewPersistenceAdapter,
  type PersistedPdfMaintenanceReview,
} from './fleetPdfMaintenanceReviewPersistence';

const documentHash = 'a'.repeat(64);
const reviewerId = 'firebase-user-123';
const finding: FleetPdfMaintenanceFinding = {
  fileName: 'maintenance.pdf',
  pageNumber: 2,
  sourceText: 'T-101 Mileage: 125,000 km',
  trainId: 'T-101',
  field: 'mileage',
  value: '125,000 km',
  extractionStatus: 'EXTRACTED',
  verificationStatus: 'UNVERIFIED',
};

function fakeAdapter(options: { fail?: boolean } = {}) {
  const records = new Map<string, PersistedPdfMaintenanceReview>();
  const calls = { get: 0, upsert: 0 };
  let fail = options.fail ?? false;
  const adapter: PdfMaintenanceReviewPersistenceAdapter = {
    async get(id) {
      calls.get += 1;
      if (fail) throw new Error('sensitive provider details are not returned');
      return records.get(id) ?? null;
    },
    async upsert(record) {
      calls.upsert += 1;
      if (fail) throw new Error('sensitive provider details are not returned');
      const prior = records.get(record.id);
      const saved = prior
        ? { ...prior, correctedValue: record.correctedValue, reviewStatus: record.reviewStatus, reviewedAt: record.reviewedAt, updatedAt: record.updatedAt }
        : record;
      records.set(record.id, saved);
      return saved;
    },
  };
  return { adapter, records, calls, setFail: (value: boolean) => { fail = value; } };
}

test('creates a stable finding record with source, document, reviewer, time, and unverified status', async () => {
  const fake = fakeAdapter();
  const store = createPdfMaintenanceReviewPersistence(fake.adapter, () => reviewerId, () => '2026-12-04T12:00:00.000Z');
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED', { reviewedAt: '2026-12-04T12:00:00.000Z' });
  const saved = await store.save(documentHash, finding, review);

  assert.equal(saved.id, await getPdfMaintenanceFindingId(documentHash, finding, reviewerId));
  assert.equal(saved.fileName, finding.fileName);
  assert.equal(saved.pageNumber, finding.pageNumber);
  assert.equal(saved.sourceText, finding.sourceText);
  assert.equal(saved.originalExtractedValue, finding.value);
  assert.equal(saved.reviewStatus, 'ACCEPTED');
  assert.equal(saved.reviewerId, reviewerId);
  assert.equal(saved.reviewedAt, '2026-12-04T12:00:00.000Z');
  assert.equal(saved.verificationStatus, 'UNVERIFIED');
});

test('loads prior review decisions for the same document and finding', async () => {
  const fake = fakeAdapter();
  const store = createPdfMaintenanceReviewPersistence(fake.adapter, () => reviewerId, () => '2026-12-04T12:00:00.000Z');
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'REJECTED', { reviewedAt: '2026-12-04T12:00:00.000Z' });
  await store.save(documentHash, finding, review);
  const loaded = await store.load(documentHash, [finding]);

  assert.equal(loaded[getPdfMaintenanceFindingLocalKey(finding)]?.reviewStatus, 'REJECTED');
  assert.equal(loaded[getPdfMaintenanceFindingLocalKey(finding)]?.originalExtractedValue, finding.value);
  assert.equal(fake.calls.get, 1);
});

test('duplicate uploads resolve to one record ID and subsequent actions update rather than duplicate it', async () => {
  const fake = fakeAdapter();
  const store = createPdfMaintenanceReviewPersistence(fake.adapter, () => reviewerId, () => '2026-12-04T12:00:00.000Z');
  const first = applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED');
  const second = applyPdfMaintenanceFindingReview(finding, first, 'NEEDS_REVIEW', { correctedValue: undefined });
  await store.save(documentHash, finding, first);
  const savedAgain = await store.save(documentHash, finding, second);

  assert.equal(fake.records.size, 1);
  assert.equal(fake.calls.upsert, 2);
  assert.equal(savedAgain.reviewStatus, 'NEEDS_CORRECTION');
  assert.equal(savedAgain.originalExtractedValue, '125,000 km');
});

test('corrected value is separate and original extracted value is immutable', async () => {
  const fake = fakeAdapter();
  const store = createPdfMaintenanceReviewPersistence(fake.adapter, () => reviewerId, () => '2026-12-04T12:00:00.000Z');
  const original = applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED');
  const corrected = applyPdfMaintenanceFindingReview(finding, original, 'CORRECTED_PENDING_REVIEW', { correctedValue: '125100 km' });
  await store.save(documentHash, finding, original);
  const saved = await store.save(documentHash, finding, corrected);

  assert.equal(saved.originalExtractedValue, finding.value);
  assert.equal(saved.correctedValue, '125100 km');
  assert.equal(saved.verificationStatus, 'UNVERIFIED');
});

test('finding identity is source-based, stable, and independent of array position', async () => {
  const idOne = await getPdfMaintenanceFindingId(documentHash, finding, reviewerId);
  const idRepeated = await getPdfMaintenanceFindingId(documentHash, { ...finding }, reviewerId);
  const idChangedExcerpt = await getPdfMaintenanceFindingId(documentHash, { ...finding, sourceText: 'different source' }, reviewerId);
  const idOtherReviewer = await getPdfMaintenanceFindingId(documentHash, finding, 'another-user');
  const idRenamed = await getPdfMaintenanceFindingId(documentHash, { ...finding, fileName: 'renamed.pdf' }, reviewerId);
  assert.equal(idOne, idRepeated);
  assert.equal(idOne, idRenamed);
  assert.notEqual(idOne, idChangedExcerpt);
  assert.notEqual(idOne, idOtherReviewer);
});

test('does not create a record or invent reviewer identity for demo-role sessions', async () => {
  const fake = fakeAdapter();
  const store = createPdfMaintenanceReviewPersistence(fake.adapter, () => null);
  await assert.rejects(store.save(documentHash, finding, applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED')), PdfMaintenanceReviewPersistenceError);
  await assert.rejects(store.load(documentHash, [finding]), /Sign in with Google/);
  assert.equal(fake.calls.upsert, 0);
  assert.equal(fake.records.size, 0);
});

test('Firestore read and write failures remain explicit and safe', async () => {
  const fake = fakeAdapter({ fail: true });
  const store = createPdfMaintenanceReviewPersistence(fake.adapter, () => reviewerId);
  await assert.rejects(store.load(documentHash, [finding]), /could not be loaded/);
  await assert.rejects(store.save(documentHash, finding, applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED')), /not confirmed as saved/);
});

test('a failed save can be retried and returns success only after the adapter confirms it', async () => {
  const fake = fakeAdapter({ fail: true });
  const store = createPdfMaintenanceReviewPersistence(fake.adapter, () => reviewerId, () => '2026-12-04T12:00:00.000Z');
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED');
  await assert.rejects(store.save(documentHash, finding, review), /not confirmed as saved/);
  assert.equal(fake.records.size, 0);

  fake.setFail(false);
  const saved = await store.save(documentHash, finding, review);
  assert.equal(saved.reviewStatus, 'ACCEPTED');
  assert.equal(fake.records.size, 1);
});

test('persistent review records contain no fleet update or schedule fields', async () => {
  const fake = fakeAdapter();
  const store = createPdfMaintenanceReviewPersistence(fake.adapter, () => reviewerId);
  const saved = await store.save(documentHash, finding, applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED'));
  assert.deepEqual(Object.keys(saved).sort(), [
    'correctedValue', 'createdAt', 'documentHash', 'field', 'fileName', 'id', 'originalExtractedValue',
    'pageNumber', 'reviewStatus', 'reviewedAt', 'reviewerId', 'sourceText', 'trainId', 'updatedAt', 'verificationStatus',
  ].sort());
  assert.equal(saved.verificationStatus, 'UNVERIFIED');
});
