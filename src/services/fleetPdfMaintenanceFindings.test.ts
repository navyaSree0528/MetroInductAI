import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractFleetPdfTextWithLoader,
  type FleetPdfJsLoader,
  type FleetPdfTextExtractionResult,
} from './fleetPdfTextExtractor';
import { extractFleetPdfMaintenanceFindings } from './fleetPdfMaintenanceFindings';

function pdf(pages: string[]): FleetPdfTextExtractionResult {
  return {
    fileName: 'maintenance-report.pdf',
    pageCount: pages.length,
    pages: pages.map((text, index) => ({
      fileName: 'maintenance-report.pdf',
      pageNumber: index + 1,
      text,
      status: text ? 'TEXT_EXTRACTED' : 'NO_TEXT_FOUND',
    })),
    status: 'COMPLETE',
    warnings: [],
    errors: [],
  };
}

test('extracts multiple trains from one PDF without mixing their page-local fields', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf([
    'Train ID: T-101\nMileage: 48,250 km\nTrain ID: T-102\nCleaning Status: DIRTY',
  ]));
  assert.deepEqual(result.findings.filter((finding) => finding.field === 'trainId').map((finding) => finding.value), ['T-101', 'T-102']);
  assert.equal(result.findings.find((finding) => finding.field === 'mileage')?.trainId, 'T-101');
  assert.equal(result.findings.find((finding) => finding.field === 'cleaningStatus')?.trainId, 'T-102');
});

test('extracts multiple explicitly labeled findings for one train', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf([
    'T-101\nOdometer / Mileage: 48,250 km\nMaintenance Issue: Brake pad wear observed\nCleaning: CLEAN\nOperational Readiness: false',
  ]));
  const findings = result.findings.filter((finding) => finding.field !== 'trainId');
  assert.deepEqual(findings.map((finding) => finding.field), ['mileage', 'maintenanceDescription', 'cleaningStatus', 'operationalReadiness']);
  assert.ok(findings.every((finding) => finding.trainId === 'T-101' && finding.verificationStatus === 'UNVERIFIED'));
  assert.equal(findings.find((finding) => finding.field === 'maintenanceDescription')?.value, 'Brake pad wear observed');
});

test('retains field values without a train ID as needs review', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf(['Mileage: 9,200 km']));
  const mileage = result.findings.find((finding) => finding.field === 'mileage');
  assert.equal(mileage?.trainId, null);
  assert.equal(mileage?.extractionStatus, 'NEEDS_REVIEW');
  assert.match(mileage?.reviewReason ?? '', /No train ID/);
});

test('extracts mileage only from an explicit mileage or odometer label and preserves source text', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf(['T-101 Odometer Reading: 125000 km', 'T-101 distance: 500 km']));
  const mileage = result.findings.find((finding) => finding.field === 'mileage');
  assert.equal(mileage?.value, '125000 km');
  assert.equal(mileage?.sourceText, 'T-101 Odometer Reading: 125000 km');
  assert.equal(result.findings.some((finding) => finding.value === '500 km'), false);
});

test('preserves maintenance descriptions verbatim instead of mapping them to a status', () => {
  const sourceText = 'Maintenance Description: brake assembly requires inspection';
  const result = extractFleetPdfMaintenanceFindings(pdf([`T-101\n${sourceText}`]));
  const finding = result.findings.find((item) => item.field === 'maintenanceDescription');
  assert.equal(finding?.value, 'brake assembly requires inspection');
  assert.equal(finding?.sourceText, sourceText);
  assert.deepEqual(result.findings.filter((item) => item.field !== 'trainId').map((item) => item.field), ['maintenanceDescription']);
});

test('recognizes routine inspection and brake inspection text after Maintenance Status labels', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf([
    'T-101\nMaintenance Status: Routine inspection completed\n\nT-102\nMaintenance Status: Brake inspection required',
  ]));
  const descriptions = result.findings.filter((finding) => finding.field === 'maintenanceDescription');
  assert.deepEqual(descriptions.map((finding) => [finding.trainId, finding.value]), [
    ['T-101', 'Routine inspection completed'],
    ['T-102', 'Brake inspection required'],
  ]);
  assert.ok(descriptions.every((finding) => finding.extractionStatus === 'EXTRACTED' && finding.verificationStatus === 'UNVERIFIED'));
  assert.equal(result.unrecognizedText.length, 0);
});

test('recognizes Maintenance and Maintenance Issue/Description labels without mapping prose to status', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf([
    'T-101\nMaintenance: Engine inspection pending\nT-102\nMaintenance Issue: Brake replacement required\nT-103\nMaintenance Description: Periodic servicing completed',
  ]));
  const descriptions = result.findings.filter((finding) => finding.field === 'maintenanceDescription');
  assert.deepEqual(descriptions.map((finding) => finding.value), [
    'Engine inspection pending',
    'Brake replacement required',
    'Periodic servicing completed',
  ]);
  assert.deepEqual(descriptions.map((finding) => finding.trainId), ['T-101', 'T-102', 'T-103']);
  assert.equal(result.findings.some((finding) => ['OK', 'DUE', 'OVERDUE'].includes(finding.value)), false);
});

test('marks ambiguous train association and conflicting scalar values for review', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf([
    'T-101 / T-102 Mileage: 20,000 km\nT-103\nMileage: 10,000 km\nMileage: 12,000 km',
  ]));
  const ambiguous = result.findings.filter((finding) => finding.field === 'mileage' && finding.sourceText.includes('T-102'));
  assert.equal(ambiguous.length, 1);
  assert.ok(ambiguous.every((finding) => finding.trainId === null && finding.extractionStatus === 'NEEDS_REVIEW'));
  const conflicting = result.findings.filter((finding) => finding.field === 'mileage' && finding.trainId === 'T-103');
  assert.equal(conflicting.length, 2);
  assert.ok(conflicting.every((finding) => finding.extractionStatus === 'NEEDS_REVIEW' && /Conflicting/.test(finding.reviewReason ?? '')));
});

test('does not carry a train ID across page boundaries', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf(['T-101', 'Mileage: 48,250 km']));
  const mileage = result.findings.find((finding) => finding.field === 'mileage');
  assert.equal(mileage?.fileName, 'maintenance-report.pdf');
  assert.equal(mileage?.pageNumber, 2);
  assert.equal(mileage?.sourceText, 'Mileage: 48,250 km');
  assert.equal(mileage?.extractionStatus, 'NEEDS_REVIEW');
  assert.equal(mileage?.trainId, null);
});

test('resets the train association at blank lines, section headings, and unrelated prose', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf([
    'T-101\nMileage: 10,000 km\n\nCleaning Status: DIRTY\nT-102\nMileage: 20,000 km\nMaintenance Report\nCleaning Status: CLEAN\nT-103\nMileage: 30,000 km\nSupervisor: shift A\nOperational Readiness: ready',
  ]));
  const mileage = result.findings.filter((finding) => finding.field === 'mileage');
  const cleaning = result.findings.filter((finding) => finding.field === 'cleaningStatus');
  const readiness = result.findings.filter((finding) => finding.field === 'operationalReadiness');
  assert.deepEqual(mileage.map((finding) => finding.trainId), ['T-101', 'T-102', 'T-103']);
  assert.equal(cleaning[0]?.trainId, null);
  assert.equal(cleaning[0]?.extractionStatus, 'NEEDS_REVIEW');
  assert.equal(cleaning[1]?.trainId, null);
  assert.equal(readiness[0]?.trainId, null);
});

test('keeps a nearby train association within one record section and preserves source metadata', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf([
    'Train ID: T-101\nMaintenance Status: Routine inspection completed\nOdometer: 125000 km\nCleaning: CLEAN\nOperational Readiness: ready',
  ]));
  const fields = result.findings.filter((finding) => finding.field !== 'trainId');
  assert.ok(fields.every((finding) => finding.trainId === 'T-101' && finding.extractionStatus === 'EXTRACTED'));
  assert.ok(fields.every((finding) => finding.fileName === 'maintenance-report.pdf' && finding.pageNumber === 1));
  assert.ok(fields.every((finding) => finding.sourceText.length > 0 && finding.verificationStatus === 'UNVERIFIED'));
});

test('reports documents with no maintenance information without inventing findings', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf(['Depot daily report\nShift supervisor: present']));
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.unrecognizedText, []);
  assert.deepEqual(result.pagesWithoutMaintenanceFindings, [1]);
});

test('marks malformed maintenance-like text unsupported rather than guessing a value', () => {
  const result = extractFleetPdfMaintenanceFindings(pdf(['T-101\nMileage: approximately high']));
  assert.equal(result.findings.some((finding) => finding.field === 'mileage'), false);
  assert.equal(result.unrecognizedText[0]?.sourceText, 'Mileage: approximately high');
  assert.equal(result.unrecognizedText[0]?.extractionStatus, 'UNRECOGNIZED_UNSUPPORTED');
});

test('integrates extracted PDF page text with findings for T-101 and T-102', async () => {
  const sourceLines = [
    'Train ID: T-101',
    'Maintenance Description: Brake inspection required',
    'Odometer Reading: 125,000 km',
    'Cleaning Status: CLEAN',
    'Operational Readiness: ready',
    'Train ID: T-102',
    'Maintenance Issue: Door sensor fault',
    'Mileage: 98,500 km',
    'Cleaning: DIRTY',
    'Operational Readiness: not ready',
  ];
  const pdfDocument = {
    numPages: 1,
    async getPage() {
      return {
        streamTextContent: () => new ReadableStream({
          start(controller) {
            controller.enqueue({ items: sourceLines.map((str) => ({ str, hasEOL: true })) });
            controller.close();
          },
        }),
      };
    },
  };
  const loader: FleetPdfJsLoader = async () => ({
    getDocument: () => ({ promise: Promise.resolve(pdfDocument), async destroy() {} }),
    isPasswordException: () => false,
  });
  const uploadedFile = new File(['%PDF-1.7 test bytes'], 'METROINDUCTAI.pdf', { type: 'application/pdf' });
  const extractedPdf = await extractFleetPdfTextWithLoader(uploadedFile, loader);
  const result = extractFleetPdfMaintenanceFindings(extractedPdf);

  assert.equal(extractedPdf.status, 'COMPLETE');
  assert.equal(extractedPdf.pages[0]?.pageNumber, 1);
  for (const trainId of ['T-101', 'T-102']) {
    const trainFindings = result.findings.filter((finding) => finding.trainId === trainId);
    assert.ok(trainFindings.some((finding) => finding.field === 'trainId'));
    assert.ok(trainFindings.some((finding) => finding.field === 'maintenanceDescription'));
    assert.ok(trainFindings.some((finding) => finding.field === 'mileage'));
    assert.ok(trainFindings.some((finding) => finding.field === 'cleaningStatus'));
    assert.ok(trainFindings.some((finding) => finding.field === 'operationalReadiness'));
    assert.ok(trainFindings.every((finding) => finding.fileName === 'METROINDUCTAI.pdf' && finding.pageNumber === 1));
    assert.ok(trainFindings.every((finding) => finding.verificationStatus === 'UNVERIFIED'));
  }
  assert.deepEqual(result.unrecognizedText, []);
});
