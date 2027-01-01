import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFleetDocumentCsv } from './fleetDocumentParser';

test('parses permitted train fields and retains source filename, row, and raw values', () => {
  const result = parseFleetDocumentCsv(
    'trainId,mileage,maintenanceStatus,cleaningStatus,operationalReadiness\r\nT-101,125000,OK,CLEAN,true\r\nT-102,0,IN_PROGRESS,DIRTY,false',
    'maintenance.csv',
    ['T-101'],
  );

  assert.equal(result.errors.length, 0);
  assert.equal(result.records.length, 2);
  assert.deepEqual(result.records[0].updates, {
    mileage: 125000, maintenanceStatus: 'OK', cleaningStatus: 'CLEAN', operationalReadiness: true,
  });
  assert.equal(result.records[1].updates.mileage, 0);
  assert.equal(result.records[0].sourceReference.fileName, 'maintenance.csv');
  assert.equal(result.records[0].sourceReference.sourceRow, 2);
  assert.equal(result.records[0].sourceReference.rawValues.mileage, '125000');
  assert.equal(result.findings[0].rawValue, '125000');
  assert.equal(result.findings[0].sourceReference.sourceRow, 2);
  assert.equal(result.warnings[0].code, 'UNKNOWN_TRAIN_ID');
  assert.equal(result.warnings[0].sourceRow, 3);
});

test('parses case-insensitive Boolean readiness values after trimming whitespace', () => {
  const result = parseFleetDocumentCsv(
    'trainId,operationalReadiness\nT-101,true\nT-102,false\nT-103,TRUE\nT-104,FALSE\nT-105,  true  \nT-106,  FALSE  ',
    'boolean-values.csv',
  );

  assert.equal(result.errors.length, 0);
  assert.deepEqual(result.records.map((record) => record.updates.operationalReadiness), [true, false, true, false, true, false]);
  assert.ok(result.records.every((record) => typeof record.updates.operationalReadiness === 'boolean'));
});

test('continues rejecting invalid operationalReadiness Boolean values', () => {
  const result = parseFleetDocumentCsv(
    'trainId,operationalReadiness\nT-101,yes\nT-102,1\nT-103,READY\nT-104,',
    'invalid-boolean-values.csv',
  );

  assert.equal(result.records.length, 0);
  assert.deepEqual(result.errors.filter((item) => item.column === 'operationalReadiness').map((item) => item.rawValue), ['yes', '1', 'READY']);
  assert.equal(result.errors.filter((item) => item.code === 'INVALID_FIELD_VALUE').length, 3);
  assert.ok(result.errors.some((item) => item.code === 'MISSING_UPDATE_FIELDS' && item.sourceRow === 5));
});

test('handles quoted values, quoted commas, escaped quotes, and Unix line endings', () => {
  const result = parseFleetDocumentCsv(
    'trainId,mileage\n"T-101, East",125.5\n"T-10""2",126',
    'quoted.csv',
  );
  assert.equal(result.errors.length, 0);
  assert.equal(result.records[0].trainId, 'T-101, East');
  assert.equal(result.records[0].sourceReference.rawValues.trainId, 'T-101, East');
  assert.equal(result.records[1].trainId, 'T-10"2');
  assert.equal(result.records[1].sourceReference.sourceRow, 3);
});

test('tracks physical source lines through newlines inside quoted fields', () => {
  const result = parseFleetDocumentCsv('trainId,mileage\n"T-\n101",10\nT-102,20', 'multiline.csv');
  assert.equal(result.records[0].sourceReference.sourceRow, 2);
  assert.equal(result.records[1].sourceReference.sourceRow, 4);
});

test('rejects empty input and a missing required trainId header', () => {
  assert.equal(parseFleetDocumentCsv(' \r\n', 'empty.csv').errors[0].code, 'EMPTY_FILE');
  const missingHeader = parseFleetDocumentCsv('mileage,cleaningStatus\n10,CLEAN', 'missing.csv');
  assert.ok(missingHeader.errors.some((item) => item.code === 'MISSING_TRAIN_ID_HEADER'));
  assert.equal(missingHeader.records.length, 0);
});

test('requires at least one supported update column and rejects unknown columns', () => {
  const noUpdates = parseFleetDocumentCsv('trainId\nT-101', 'no-updates.csv');
  assert.ok(noUpdates.errors.some((item) => item.code === 'MISSING_UPDATE_HEADER'));
  const unknownColumn = parseFleetDocumentCsv('trainId,mileage,track\nT-101,10,2', 'unknown.csv');
  assert.ok(unknownColumn.errors.some((item) => item.code === 'UNSUPPORTED_COLUMN' && item.column === 'track'));
  assert.equal(unknownColumn.records.length, 0);
});

test('rejects missing train IDs and rows without any update values', () => {
  const result = parseFleetDocumentCsv('trainId,mileage,cleaningStatus\n,100,CLEAN\nT-101,,', 'missing-values.csv');
  assert.ok(result.errors.some((item) => item.code === 'MISSING_TRAIN_ID' && item.sourceRow === 2));
  assert.ok(result.errors.some((item) => item.code === 'MISSING_UPDATE_FIELDS' && item.sourceRow === 3));
  assert.equal(result.records.length, 0);
});

test('rejects negative, malformed, and non-finite mileage without coercing it', () => {
  const result = parseFleetDocumentCsv('trainId,mileage\nT-1,-1\nT-2,"1,000"\nT-3,Infinity', 'mileage.csv');
  assert.equal(result.errors.filter((item) => item.code === 'INVALID_FIELD_VALUE').length, 3);
  assert.equal(result.records.length, 0);
  assert.deepEqual(result.errors.map((item) => item.rawValue), ['-1', '1,000', 'Infinity']);
});

test('validates values against existing maintenance and cleaning enums and strict booleans', () => {
  const result = parseFleetDocumentCsv(
    'trainId,maintenanceStatus,cleaningStatus,operationalReadiness\nT-1,READY,CLEAN,true\nT-2,INVALID,NEEDS_CLEANING,NOT_READY',
    'enums.csv',
  );
  assert.equal(result.records.length, 0);
  assert.equal(result.errors.filter((item) => item.code === 'INVALID_FIELD_VALUE').length, 4);
});

test('retains duplicate train rows for fleet-aware review without discarding source rows', () => {
  const result = parseFleetDocumentCsv('trainId,mileage\nT-101,10\nt-101,11', 'duplicates.csv');
  assert.equal(result.errors.length, 0);
  assert.equal(result.records.length, 2);
  assert.deepEqual(result.records.map((record) => record.sourceReference.sourceRow), [2, 3]);
  assert.deepEqual(result.records.map((record) => record.trainId), ['T-101', 't-101']);
});

test('reports malformed column counts and malformed quoting with source rows', () => {
  const rowError = parseFleetDocumentCsv('trainId,mileage\nT-1,10,extra', 'row.csv');
  assert.equal(rowError.errors[0].code, 'MALFORMED_ROW');
  assert.equal(rowError.errors[0].sourceRow, 2);
  assert.deepEqual(rowError.errors[0].sourceReference?.rawValues, { trainId: 'T-1', mileage: '10', 'column 3': 'extra' });
  const quoteError = parseFleetDocumentCsv('trainId,mileage\nT-1,"10', 'quotes.csv');
  assert.equal(quoteError.errors[0].code, 'MALFORMED_CSV');
  assert.equal(quoteError.errors[0].sourceRow, 2);
});

test('surfaces unknown current-fleet IDs as warnings rather than silently dropping them', () => {
  const result = parseFleetDocumentCsv('trainId,mileage\nT-999,10', 'unknown-train.csv', ['T-101']);
  assert.equal(result.records.length, 1);
  assert.equal(result.warnings[0].code, 'UNKNOWN_TRAIN_ID');
  assert.equal(result.warnings[0].rawValue, 'T-999');
  assert.equal(result.warnings[0].sourceRow, 2);
});

test('flags invalid UTF-like text markers rather than returning partial findings', () => {
  const result = parseFleetDocumentCsv('trainId,mileage\nT-1,10\u0000', 'binary.csv');
  assert.equal(result.errors[0].code, 'INVALID_TEXT_ENCODING');
  assert.equal(result.records.length, 0);
});
