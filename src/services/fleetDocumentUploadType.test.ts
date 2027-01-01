import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyFleetDocumentUpload } from './fleetDocumentUploadType';

const pdfHeader = new TextEncoder().encode('%PDF-1.7');

test('routes a PDF by extension to the PDF extractor for content validation', () => {
  assert.equal(classifyFleetDocumentUpload('report.pdf', new Uint8Array()), 'PDF');
});

test('routes PDF content with a misleading CSV extension away from the CSV parser', () => {
  assert.equal(classifyFleetDocumentUpload('report.csv', pdfHeader), 'PDF');
});

test('routes CSV files to the CSV parser', () => {
  assert.equal(classifyFleetDocumentUpload('maintenance.CSV', new TextEncoder().encode('trainId,mileage')), 'CSV');
});

test('keeps images and Excel unsupported', () => {
  assert.equal(classifyFleetDocumentUpload('scan.png', new Uint8Array()), 'UNSUPPORTED');
  assert.equal(classifyFleetDocumentUpload('workbook.xlsx', new Uint8Array()), 'UNSUPPORTED');
});
