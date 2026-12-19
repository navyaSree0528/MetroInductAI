import assert from 'node:assert/strict';
import test from 'node:test';
import type { FleetPdfMaintenanceFinding } from './fleetPdfMaintenanceFindings';
import {
  applyPdfMaintenanceFindingReview,
  getPdfMaintenanceFindingReview,
  isPdfMaintenanceFindingAccepted,
} from './fleetPdfMaintenanceReview';

const finding: FleetPdfMaintenanceFinding = {
  fileName: 'maintenance.pdf',
  pageNumber: 3,
  sourceText: 'T-101 Mileage: 125,000 km',
  trainId: 'T-101',
  field: 'mileage',
  value: '125,000 km',
  extractionStatus: 'EXTRACTED',
  verificationStatus: 'UNVERIFIED',
};

const reviewedAt = '2026-12-04T12:00:00.000Z';

test('accepting a finding records a local review decision without verifying it', () => {
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED', { reviewedAt });
  assert.equal(review.reviewStatus, 'ACCEPTED');
  assert.equal(review.originalExtractedValue, finding.value);
  assert.equal(review.verificationStatus, 'UNVERIFIED');
  assert.equal(isPdfMaintenanceFindingAccepted(review), true);
});

test('rejecting a finding records the rejection and timestamp', () => {
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'REJECTED', { reviewedAt });
  assert.equal(review.reviewStatus, 'REJECTED');
  assert.equal(review.reviewedAt, reviewedAt);
  assert.equal(isPdfMaintenanceFindingAccepted(review), false);
});

test('marking a finding for correction or review is not acceptance', () => {
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'NEEDS_REVIEW', { reviewedAt });
  assert.equal(review.reviewStatus, 'NEEDS_REVIEW');
  assert.equal(isPdfMaintenanceFindingAccepted(review), false);
});

test('explicit correction preserves the original value and stores the new value separately', () => {
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'CORRECTED_PENDING_REVIEW', {
    correctedValue: '125100 km',
    reviewedAt,
  });
  assert.equal(review.originalExtractedValue, '125,000 km');
  assert.equal(review.correctedValue, '125100 km');
  assert.equal(review.reviewStatus, 'CORRECTED_PENDING_REVIEW');
  assert.equal(review.verificationStatus, 'UNVERIFIED');
  assert.equal(isPdfMaintenanceFindingAccepted(review), false);
});

test('correction requires explicit non-empty user input', () => {
  assert.throws(
    () => applyPdfMaintenanceFindingReview(finding, undefined, 'CORRECTED_PENDING_REVIEW', { correctedValue: '  ' }),
    /Enter a corrected value/,
  );
});

test('records review metadata without claiming a reviewer identity', () => {
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED', { reviewedAt });
  assert.equal(review.reviewerId, null);
  assert.equal(review.reviewedAt, reviewedAt);
});

test('a finding starts unreviewed and cannot be treated as accepted by default', () => {
  const review = getPdfMaintenanceFindingReview(finding);
  assert.equal(review.reviewStatus, 'UNREVIEWED');
  assert.equal(review.reviewedAt, null);
  assert.equal(review.verificationStatus, 'UNVERIFIED');
  assert.equal(isPdfMaintenanceFindingAccepted(undefined), false);
  assert.equal(isPdfMaintenanceFindingAccepted(review), false);
});

test('preserves original file, page, and source excerpt in review metadata', () => {
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'REJECTED', { reviewedAt });
  assert.equal(review.fileName, finding.fileName);
  assert.equal(review.pageNumber, finding.pageNumber);
  assert.equal(review.sourceText, finding.sourceText);
  assert.equal(review.field, finding.field);
  assert.equal(review.trainId, finding.trainId);
});
