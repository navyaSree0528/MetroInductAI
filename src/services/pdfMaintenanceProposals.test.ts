import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_DEMO_FLEET } from './aiInductionEngine';
import type { FleetPdfMaintenanceFinding } from './fleetPdfMaintenanceFindings';
import type { PdfMaintenanceFindingReview } from './fleetPdfMaintenanceReview';
import { createAcceptedPdfMaintenanceProposals } from './pdfMaintenanceProposals';

function finding(field: FleetPdfMaintenanceFinding['field'], value: string, trainId: string | null = 'T-101', pageNumber = 1): FleetPdfMaintenanceFinding {
  return { field, value, trainId, pageNumber, fileName: 'maintenance-sample.pdf', sourceText: `${field}: ${value}`, extractionStatus: 'EXTRACTED', verificationStatus: 'UNVERIFIED' };
}

function accepted(item: FleetPdfMaintenanceFinding, correctedValue: string | null = null): PdfMaintenanceFindingReview {
  return { field: item.field, trainId: item.trainId, fileName: item.fileName, pageNumber: item.pageNumber, sourceText: item.sourceText, originalExtractedValue: item.value, correctedValue, reviewStatus: 'ACCEPTED', reviewerId: null, reviewedAt: '2026-12-20T00:00:00.000Z', verificationStatus: 'UNVERIFIED' };
}

test('only explicitly accepted, supported PDF fields become proposals and retain source references', () => {
  const mileage = finding('mileage', '41,250 km', 'T-101', 2);
  const readiness = finding('operationalReadiness', 'ready', 'T-101', 3);
  const description = finding('maintenanceDescription', 'Brake service required', 'T-101', 4);
  const reviews = { m: accepted(mileage), r: accepted(readiness), d: accepted(description) };
  const result = createAcceptedPdfMaintenanceProposals([mileage, readiness, description], reviews, INITIAL_DEMO_FLEET, (item) => item === mileage ? 'm' : item === readiness ? 'r' : item === description ? 'd' : 'none');
  assert.equal(result.proposals.length, 1);
  assert.equal(result.proposals[0].documentId, 't-101');
  assert.equal(result.proposals[0].fields.length, 1);
  assert.deepEqual(result.proposals[0].fields.find((item) => item.field === 'mileage')?.proposedValue, 41250);
  assert.deepEqual(result.proposals[0].fields.find((item) => item.field === 'mileage')?.sourceReferences, ['page 2']);
  assert.equal(result.unsupportedAcceptedFindings, 1);
});

test('unaccepted, unknown-train, and invalid enum findings are excluded', () => {
  const dirty = finding('cleaningStatus', 'DIRTY');
  const unknown = finding('mileage', '45000', 'T-999');
  const invalid = finding('cleaningStatus', 'UNKNOWN');
  const result = createAcceptedPdfMaintenanceProposals([dirty, unknown, invalid], { u: accepted(unknown), i: accepted(invalid) }, INITIAL_DEMO_FLEET, (item) => item === unknown ? 'u' : item === invalid ? 'i' : 'unreviewed');
  assert.deepEqual(result.proposals, []);
  assert.equal(result.unsupportedAcceptedFindings, 2);
});

test('conflicting accepted values for one train are not resolved automatically', () => {
  const first = finding('mileage', '41000', 'T-101', 1);
  const second = finding('mileage', '42000', 'T-101', 2);
  const result = createAcceptedPdfMaintenanceProposals([first, second], { a: accepted(first), b: accepted(second) }, INITIAL_DEMO_FLEET, (item) => item.pageNumber === 1 ? 'a' : 'b');
  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.conflictingTrainIds, ['T-101']);
});

test('an explicitly accepted correction is used without mutating the original review value', () => {
  const mileage = finding('mileage', 'not legible');
  const review = accepted(mileage, '43000');
  const result = createAcceptedPdfMaintenanceProposals([mileage], { m: review }, INITIAL_DEMO_FLEET, () => 'm');
  assert.equal(result.proposals[0].fields[0].proposedValue, 43000);
  assert.equal(review.originalExtractedValue, 'not legible');
});

test('explicitly accepted cleaning status is mapped only to an existing fleet enum', () => {
  const cleaning = finding('cleaningStatus', 'in progress');
  const result = createAcceptedPdfMaintenanceProposals([cleaning], { c: accepted(cleaning) }, INITIAL_DEMO_FLEET, () => 'c');
  assert.equal(result.proposals[0].fields[0].field, 'cleaningStatus');
  assert.equal(result.proposals[0].fields[0].proposedValue, 'IN_PROGRESS');
  assert.equal(result.proposals[0].sourceFileName, cleaning.fileName);
});
