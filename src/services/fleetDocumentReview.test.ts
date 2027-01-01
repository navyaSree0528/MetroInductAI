import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { TrainSet } from '../types';
import { parseFleetDocumentCsv } from './fleetDocumentParser';
import { compareFleetDocumentToCurrentFleet } from './fleetDocumentReview';

function train(trainId: string, updates: Partial<Pick<TrainSet, 'mileage' | 'maintenanceStatus' | 'cleaningStatus' | 'operationalReadiness'>> = {}): TrainSet {
  return {
    id: `id-${trainId}`,
    trainId,
    depotId: 'DEPOT-1',
    trainType: 'Demo train type',
    passengerCapacity: 1000,
    mileage: 125000,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'STANDBY',
    trackNumber: 1,
    lastMaintenanceDate: '2026-01-01',
    updatedAt: '2026-01-02T00:00:00.000Z',
    ...updates,
  };
}

function review(csv: string, fleet: readonly TrainSet[]) {
  return compareFleetDocumentToCurrentFleet(parseFleetDocumentCsv(csv, 'review.csv'), fleet);
}

test('marks an existing train with changed mileage and keeps its CSV source reference', () => {
  const result = review('trainId,mileage\nT-101,130000', [train('T-101')]);
  assert.equal(result.changedRecords.length, 1);
  assert.equal(result.changedRecords[0].fields[0].field, 'mileage');
  assert.equal(result.changedRecords[0].fields[0].currentValue, 125000);
  assert.equal(result.changedRecords[0].fields[0].proposedValue, 130000);
  assert.equal(result.changedRecords[0].sourceReferences[0].fileName, 'review.csv');
  assert.equal(result.changedRecords[0].sourceReferences[0].sourceRow, 2);
});

test('marks an existing train with changed maintenance status', () => {
  const result = review('trainId,maintenanceStatus\nT-101,DUE', [train('T-101')]);
  assert.equal(result.changedRecords[0].fields[0].currentValue, 'OK');
  assert.equal(result.changedRecords[0].fields[0].proposedValue, 'DUE');
});

test('classifies identical supplied values as unchanged', () => {
  const result = review('trainId,mileage,maintenanceStatus\nT-101,125000,OK', [train('T-101')]);
  assert.equal(result.unchangedRecords.length, 1);
  assert.equal(result.unchangedRecords[0].fields.length, 2);
  assert.ok(result.unchangedRecords[0].fields.every((field) => Object.is(field.currentValue, field.proposedValue)));
});

test('does not compare fields omitted from the CSV', () => {
  const result = review('trainId,mileage\nT-101,125000', [train('T-101', { maintenanceStatus: 'OVERDUE', cleaningStatus: 'DIRTY', operationalReadiness: false })]);
  assert.equal(result.unchangedRecords.length, 1);
  assert.deepEqual(result.unchangedRecords[0].fields.map((field) => field.field), ['mileage']);
});

test('keeps unknown train IDs out of matched categories', () => {
  const result = review('trainId,mileage\nT-999,200', [train('T-101')]);
  assert.equal(result.unknownRecords.length, 1);
  assert.equal(result.unknownRecords[0].trainId, 'T-999');
  assert.deepEqual(result.unknownRecords[0].proposedFields.map((field) => field.proposedValue), [200]);
  assert.equal(result.summary.matchedRecords, 0);
});

test('separates mixed changed, unchanged, unknown, and invalid rows with accurate counts', () => {
  const parsed = parseFleetDocumentCsv(
    'trainId,mileage,maintenanceStatus\nT-101,130000,OK\nT-102,125000,OK\nT-999,100,DUE\nT-103,-5,OK',
    'mixed.csv',
  );
  const result = compareFleetDocumentToCurrentFleet(parsed, [train('T-101'), train('T-102')]);
  assert.equal(result.changedRecords.length, 1);
  assert.equal(result.unchangedRecords.length, 1);
  assert.equal(result.unknownRecords.length, 1);
  assert.equal(result.invalidRecords.length, 1);
  assert.equal(result.summary.matchedRecords, 2);
  assert.equal(result.summary.recordsWithChanges, 1);
  assert.equal(result.summary.unchangedRecords, 1);
  assert.equal(result.summary.unknownTrainIds, 1);
  assert.equal(result.summary.invalidRows, 1);
  assert.equal(result.invalidRecords[0].sourceReference?.rawValues.mileage, '-5');
});

test('compares typed project values without string coercion', () => {
  const result = review(
    'trainId,mileage,operationalReadiness,cleaningStatus\nT-101,125000,true,CLEAN\nT-102,125000,false,DIRTY',
    [train('T-101'), train('T-102', { operationalReadiness: false, cleaningStatus: 'DIRTY' })],
  );
  assert.equal(result.unchangedRecords.length, 2);
  assert.equal(typeof result.unchangedRecords[0].fields.find((field) => field.field === 'operationalReadiness')?.currentValue, 'boolean');
  assert.equal(typeof result.unchangedRecords[0].fields.find((field) => field.field === 'mileage')?.currentValue, 'number');
  assert.equal(result.unchangedRecords[1].fields.find((field) => field.field === 'cleaningStatus')?.currentValue, 'DIRTY');
});

test('matches train IDs case-insensitively while preserving uploaded spelling', () => {
  const result = review('trainId,mileage\nt-101,130000', [train('T-101')]);
  assert.equal(result.changedRecords.length, 1);
  assert.equal(result.changedRecords[0].trainId, 't-101');
});

test('preview matches all 12 train IDs from the supplied synthetic fleet dataset and keeps readiness values typed', () => {
  const fleetCsv = readFileSync(new URL('../../data/imports/synthetic/railsync_synthetic_fleet_12_trainsets.csv', import.meta.url), 'utf8');
  const [header, ...lines] = fleetCsv.trim().split(/\r?\n/);
  const trainIdColumn = header.split(',').indexOf('trainset_id');
  assert.notEqual(trainIdColumn, -1);
  const trainIds = lines.map((line) => line.split(',')[trainIdColumn]).filter(Boolean);
  assert.equal(trainIds.length, 12);
  assert.equal(new Set(trainIds).size, 12);

  const updateCsv = `trainId,operationalReadiness\n${trainIds.map((trainId, index) => `${trainId},${index % 2 === 0 ? 'TRUE' : ' FALSE '}`).join('\n')}`;
  const currentFleet = trainIds.map((trainId, index) => train(trainId, { operationalReadiness: index % 2 !== 0 }));
  const originalFleet = structuredClone(currentFleet);
  const result = compareFleetDocumentToCurrentFleet(parseFleetDocumentCsv(updateCsv, 'railsync_maintenance_update_demo.csv'), currentFleet);

  assert.equal(result.invalidRecords.length, 0);
  assert.equal(result.unknownRecords.length, 0);
  assert.equal(result.summary.matchedRecords, 12);
  assert.equal(result.changedRecords.length, 12);
  assert.deepEqual(result.changedRecords.map((record) => record.trainId).sort(), [...trainIds].sort());
  assert.ok(result.changedRecords.every((record) => typeof record.fields[0].proposedValue === 'boolean'));
  assert.deepEqual(currentFleet, originalFleet, 'preview must not mutate the current fleet');
});

test('groups duplicate train IDs with identical values as one compatible matched record', () => {
  const result = review('trainId,mileage\nT-101,130000\nt-101,130000', [train('T-101')]);
  assert.equal(result.changedRecords.length, 1);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(result.changedRecords[0].sourceReferences.map((source) => source.sourceRow), [2, 3]);
  assert.deepEqual(result.changedRecords[0].fields[0].proposals.map((proposal) => proposal.sourceReference.sourceRow), [2, 3]);
});

test('classifies duplicate mileage proposals with different values as a conflict', () => {
  const result = review('trainId,mileage\nT-101,130000\nT-101,135000', [train('T-101')]);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].conflictingFields[0].field, 'mileage');
  assert.deepEqual(result.conflicts[0].conflictingFields[0].proposals.map((proposal) => proposal.proposedValue), [130000, 135000]);
  assert.deepEqual(result.conflicts[0].conflictingFields[0].proposals.map((proposal) => proposal.sourceReferences[0].sourceRow), [2, 3]);
  assert.equal(result.changedRecords.length + result.unchangedRecords.length, 0);
});

test('classifies conflicting maintenance status proposals without choosing a winner', () => {
  const result = review('trainId,maintenanceStatus\nT-101,DUE\nT-101,OVERDUE', [train('T-101')]);
  const conflict = result.conflicts[0].conflictingFields[0];
  assert.equal(conflict.field, 'maintenanceStatus');
  assert.deepEqual(conflict.proposals.map((proposal) => proposal.proposedValue), ['DUE', 'OVERDUE']);
  assert.equal(conflict.proposals[0].sourceReferences[0].sourceRow, 2);
  assert.equal(conflict.proposals[1].sourceReferences[0].sourceRow, 3);
});

test('combines compatible partial updates across duplicate rows and retains field-level sources', () => {
  const result = review('trainId,mileage,cleaningStatus\nT-101,130000,\nT-101,,DIRTY', [train('T-101')]);
  assert.equal(result.changedRecords.length, 1);
  const record = result.changedRecords[0];
  assert.deepEqual(record.fields.map((field) => field.field), ['mileage', 'cleaningStatus']);
  assert.equal(record.fields[0].proposedValue, 130000);
  assert.equal(record.fields[1].proposedValue, 'DIRTY');
  assert.deepEqual(record.fields[0].proposals.map((proposal) => proposal.sourceReference.sourceRow), [2]);
  assert.deepEqual(record.fields[1].proposals.map((proposal) => proposal.sourceReference.sourceRow), [3]);
  assert.deepEqual(record.sourceReferences.map((source) => source.sourceRow), [2, 3]);
});

test('reports multiple conflicting fields for one train', () => {
  const result = review(
    'trainId,mileage,maintenanceStatus\nT-101,130000,DUE\nT-101,135000,OVERDUE',
    [train('T-101')],
  );
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.conflicts[0].conflictingFields.map((field) => field.field), ['mileage', 'maintenanceStatus']);
  assert.ok(result.conflicts[0].conflictingFields.every((field) => field.proposals.length === 2));
});

test('groups unknown train duplicates and preserves every source row', () => {
  const result = review('trainId,mileage\nT-999,200\nt-999,200', [train('T-101')]);
  assert.equal(result.unknownRecords.length, 1);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(result.unknownRecords[0].sourceReferences.map((source) => source.sourceRow), [2, 3]);
  assert.deepEqual(result.unknownRecords[0].proposedFields[0].proposals.map((proposal) => proposal.sourceReference.sourceRow), [2, 3]);
});

test('marks conflicting unknown duplicates as conflict and indicates no fleet match', () => {
  const result = review('trainId,mileage\nT-999,200\nT-999,300', [train('T-101')]);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].trainExists, false);
  assert.equal(result.unknownRecords.length, 0);
  assert.deepEqual(result.conflicts[0].sourceReferences.map((source) => source.sourceRow), [2, 3]);
});

test('keeps mixed outcome summary counts exclusive by grouped train and counts invalid source rows separately', () => {
  const parsed = parseFleetDocumentCsv(
    'trainId,mileage,maintenanceStatus\nT-101,130000,OK\nT-101,130000,OK\nT-102,125000,OK\nT-999,100,DUE\nT-999,100,DUE\nT-104,150,DUE\nT-104,160,DUE\nT-103,-5,OK',
    'mixed.csv',
  );
  const result = compareFleetDocumentToCurrentFleet(parsed, [train('T-101'), train('T-102')]);
  assert.equal(result.changedRecords.length, 1);
  assert.equal(result.unchangedRecords.length, 1);
  assert.equal(result.unknownRecords.length, 1);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.invalidRecords.length, 1);
  assert.deepEqual(result.summary, {
    matchedRecords: 2,
    recordsWithChanges: 1,
    unchangedRecords: 1,
    unknownTrainIds: 1,
    conflicts: 1,
    invalidRows: 1,
  });
  assert.equal(result.summary.matchedRecords + result.summary.unknownTrainIds + result.summary.conflicts, 4);
});
