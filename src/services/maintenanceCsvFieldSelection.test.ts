import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMaintenanceCsvFieldAccepted,
  updateMaintenanceCsvFieldSelection,
  type MaintenanceCsvFieldSelection,
} from './maintenanceCsvFieldSelection';

test('accepts and deselects a field without changing other train or field choices', () => {
  let selection: MaintenanceCsvFieldSelection = {};

  for (let trainNumber = 101; trainNumber <= 106; trainNumber += 1) {
    const trainId = `T-${trainNumber}`;
    selection = updateMaintenanceCsvFieldSelection(selection, trainId, 'mileage', true);
    selection = updateMaintenanceCsvFieldSelection(selection, trainId, 'maintenanceStatus', true);
  }
  assert.equal(Object.values(selection).filter(Boolean).length, 12);

  selection = updateMaintenanceCsvFieldSelection(selection, 'T-103', 'mileage', false);

  for (let trainNumber = 101; trainNumber <= 106; trainNumber += 1) {
    const trainId = `T-${trainNumber}`;
    assert.equal(isMaintenanceCsvFieldAccepted(selection, trainId, 'maintenanceStatus'), true);
    assert.equal(isMaintenanceCsvFieldAccepted(selection, trainId, 'mileage'), trainId !== 'T-103');
  }
  assert.equal(Object.keys(selection).length, 12);
  assert.equal(Object.values(selection).filter(Boolean).length, 11);
});

test('deselecting an unchecked field is idempotent and does not mutate previous state', () => {
  const original: MaintenanceCsvFieldSelection = { 'T-101:mileage': true };
  const updated = updateMaintenanceCsvFieldSelection(original, 'T-102', 'cleaningStatus', false);

  assert.equal(original['T-102:cleaningStatus'], undefined);
  assert.equal(updated['T-102:cleaningStatus'], false);
  assert.equal(isMaintenanceCsvFieldAccepted(updated, 'T-101', 'mileage'), true);
});
