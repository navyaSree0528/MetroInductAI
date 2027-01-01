import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_DEPOT, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import {
  applySyntheticDemoImportLocally,
  loadSyntheticDemoImportSnapshot,
  previewSyntheticDemoImport,
  saveSyntheticDemoImportSnapshot,
  type SyntheticDemoStorage,
  type SyntheticDemoImportSnapshot,
} from './syntheticDemoImport';
import { evaluateTrainEligibility } from './trainEligibility';

const fleetFileName = 'railsync_synthetic_fleet_12_trainsets.csv';
const maintenanceFileName = 'railsync_synthetic_maintenance_events.csv';
const fleetCsvText = readFileSync('data/imports/synthetic/railsync_synthetic_fleet_12_trainsets.csv', 'utf8');
const maintenanceCsvText = readFileSync('data/imports/synthetic/railsync_synthetic_maintenance_events.csv', 'utf8');

function preview(currentFleet = INITIAL_DEMO_FLEET, existingMaintenanceEvents: Array<{ eventId: string }> = []) {
  return previewSyntheticDemoImport({
    fleetCsvText, maintenanceCsvText, fleetFileName, maintenanceFileName,
    depot: DEFAULT_DEPOT, currentFleet, existingMaintenanceEvents,
  });
}

test('validates all exact supplied fleet and maintenance rows with explicit demo depot mappings', () => {
  const result = preview();
  assert.equal(result.summary.fleetTotal, 12);
  assert.equal(result.summary.fleetReady + result.summary.fleetUnchanged, 12);
  assert.equal(result.summary.fleetConflicts, 0);
  assert.equal(result.summary.fleetInvalid, 0);
  assert.equal(result.summary.maintenanceTotal, 14);
  assert.equal(result.summary.maintenanceReady, 14);
  assert.equal(result.summary.maintenanceInvalid, 0);
  assert.deepEqual(result.mapping.map((item) => item.sourceDepotId).sort(), ['SIM-DEPOT-A', 'SIM-DEPOT-B']);
  assert.equal(result.fleetRows[0].sourceFields.induction_eligible, 'True');
  assert.equal(result.fleetRows[0].mappedTrain?.syntheticImportSource?.sourceFields.rake_number, 'SIM-RK-101');
  assert.equal(result.maintenanceRows[0].event?.sourceInspectionResult, 'PASSED');
  assert.equal(result.maintenanceRows[0].event?.sourceReference, 'RailSync simulated development scenario; not an SCR record');
  assert.deepEqual(result.maintenanceRows.map((row) => row.eventId), Array.from({ length: 14 }, (_, index) => `ME-${String(index + 1).padStart(3, '0')}`));
  assert.equal(result.maintenanceRows[9].event?.maintenanceCompletionDate, null);
  assert.equal(result.maintenanceRows[12].event?.maintenanceStartDate, null);
});

test('local import updates existing synthetic train records and appends separate maintenance history', () => {
  const before = INITIAL_DEMO_FLEET.map((train) => ({ ...train }));
  const result = applySyntheticDemoImportLocally({ preview: preview(), currentFleet: before, existingEvents: [], importedAt: '2026-12-01T00:00:00.000Z' });
  assert.equal(result.fleet.length, 12);
  assert.equal(result.maintenanceEvents.length, 14);
  assert.equal(result.maintenanceEvents.every((event) => result.fleet.some((train) => train.trainId === event.trainsetId)), true);
  assert.equal(result.results.filter((item) => item.status === 'SUCCESS').length, 26);
  assert.ok(result.fleet.every((train) => train.dataProvenance === 'SYNTHETIC_DEMO' && train.verificationStatus === 'UNVERIFIED'));
  assert.equal(result.maintenanceEvents.every((event) => event.provenance === 'SYNTHETIC_DEMO' && event.verificationStatus === 'UNVERIFIED'), true);
  assert.equal(result.maintenanceEvents.find((event) => event.eventId === 'ME-010')?.sourceDepotId, 'SIM-DEPOT-B');
  // Event import is separate: fleet status/readiness only reflects the supplied fleet file mapping.
  const t102Before = before.find((train) => train.trainId === 'T-102');
  const t102After = result.fleet.find((train) => train.trainId === 'T-102');
  assert.equal(t102After?.operationalReadiness, false);
  assert.equal(t102After?.maintenanceStatus, 'DUE');
  assert.equal(t102After?.operationalReadiness, t102Before?.operationalReadiness === false ? false : false);
});

test('repeated import does not duplicate trainsets or maintenance event IDs', () => {
  const first = applySyntheticDemoImportLocally({ preview: preview(), currentFleet: INITIAL_DEMO_FLEET, existingEvents: [] });
  const repeatedPreview = preview(first.fleet, first.maintenanceEvents);
  assert.equal(repeatedPreview.summary.fleetUnchanged, 12);
  assert.equal(repeatedPreview.summary.fleetReady, 0);
  assert.equal(repeatedPreview.summary.maintenanceDuplicates, 14);
  const repeated = applySyntheticDemoImportLocally({ preview: repeatedPreview, currentFleet: first.fleet, existingEvents: first.maintenanceEvents });
  assert.equal(repeated.fleet.length, 12);
  assert.equal(repeated.maintenanceEvents.length, 14);
  assert.equal(repeated.results.filter((item) => item.status === 'DUPLICATE').length, 14);
});

test('preview confirmation accepts unchanged fleet after a local snapshot timestamp refresh and preserves duplicate events', () => {
  const existingEvents = applySyntheticDemoImportLocally({
    preview: preview(), currentFleet: INITIAL_DEMO_FLEET, existingEvents: [],
    importedAt: '2026-12-01T00:00:00.000Z',
  }).maintenanceEvents;
  const reviewed = preview(INITIAL_DEMO_FLEET, existingEvents);
  assert.equal(reviewed.summary.fleetReady, 12);
  assert.equal(reviewed.summary.maintenanceDuplicates, 14);

  // The app can rehydrate/reconstitute the same local fleet between preview and confirm,
  // yielding fresh record-write timestamps without changing any reviewed fleet values.
  const rehydratedFleet = INITIAL_DEMO_FLEET.map((train) => ({
    ...train,
    updatedAt: '2026-12-01T00:01:00.000Z',
  }));
  const applied = applySyntheticDemoImportLocally({
    preview: reviewed, currentFleet: rehydratedFleet, existingEvents,
    importedAt: '2026-12-01T00:02:00.000Z',
  });
  assert.equal(applied.results.filter((item) => item.category === 'FLEET' && item.status === 'SUCCESS').length, 12);
  assert.equal(applied.results.filter((item) => item.category === 'MAINTENANCE' && item.status === 'DUPLICATE').length, 14);
  assert.equal(applied.fleet.length, 12);
  assert.equal(applied.maintenanceEvents.length, 14);

  const storageValues = new Map<string, string>();
  const storage: SyntheticDemoStorage = { getItem: (key) => storageValues.get(key) ?? null, setItem: (key, value) => { storageValues.set(key, value); } };
  saveSyntheticDemoImportSnapshot({
    version: 1, configuredDepotId: DEFAULT_DEPOT.id, importedAt: '2026-12-01T00:02:00.000Z',
    fleet: applied.fleet, maintenanceEvents: applied.maintenanceEvents,
  }, storage);
  const restored = loadSyntheticDemoImportSnapshot(DEFAULT_DEPOT.id, storage);
  assert.deepEqual(restored?.fleet, applied.fleet);
  assert.equal(restored?.maintenanceEvents.length, 14);
});

test('a fleet change after preview is skipped as a conflict without overwriting the latest record', () => {
  const reviewed = preview();
  const changedFleet = INITIAL_DEMO_FLEET.map((train) => train.trainId === 'T-101' ? { ...train, mileage: train.mileage + 1 } : train);
  const result = applySyntheticDemoImportLocally({ preview: reviewed, currentFleet: changedFleet, existingEvents: [] });
  const conflict = result.results.find((item) => item.category === 'FLEET' && item.recordId === 'T-101');
  assert.equal(conflict?.status, 'SKIPPED_CONFLICT');
  assert.equal(result.fleet.find((train) => train.trainId === 'T-101')?.mileage, changedFleet.find((train) => train.trainId === 'T-101')?.mileage);
});

test('local snapshot survives a storage reload and preserves synthetic provenance', () => {
  const values = new Map<string, string>();
  const storage: SyntheticDemoStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
  const applied = applySyntheticDemoImportLocally({ preview: preview(), currentFleet: INITIAL_DEMO_FLEET, existingEvents: [], importedAt: '2026-12-01T00:00:00.000Z' });
  const snapshot: SyntheticDemoImportSnapshot = { version: 1, configuredDepotId: DEFAULT_DEPOT.id, importedAt: '2026-12-01T00:00:00.000Z', fleet: applied.fleet, maintenanceEvents: applied.maintenanceEvents };
  saveSyntheticDemoImportSnapshot(snapshot, storage);
  const reloaded = loadSyntheticDemoImportSnapshot(DEFAULT_DEPOT.id, storage);
  assert.equal(reloaded?.fleet.length, 12);
  assert.equal(reloaded?.maintenanceEvents.length, 14);
  assert.equal(reloaded?.fleet.every((train) => train.dataProvenance === 'SYNTHETIC_DEMO'), true);
});

test('duplicate source rows and malformed optional dates are reported rather than discarded', () => {
  const duplicateFleetCsv = `${fleetCsvText.trimEnd()}\n${fleetCsvText.split(/\r?\n/)[1]}`;
  const duplicate = previewSyntheticDemoImport({ fleetCsvText: duplicateFleetCsv, maintenanceCsvText, fleetFileName, maintenanceFileName, depot: DEFAULT_DEPOT, currentFleet: INITIAL_DEMO_FLEET, existingMaintenanceEvents: [] });
  assert.ok(duplicate.fleetRows.filter((row) => row.trainId === 'T-101').every((row) => row.status === 'INVALID'));
  const invalidOptionalDateCsv = maintenanceCsvText.replace('2026-11-18,2026-11-18,2026-11-18,38400', '2026-11-18,not-a-date,2026-11-18,38400');
  const invalidDate = previewSyntheticDemoImport({ fleetCsvText, maintenanceCsvText: invalidOptionalDateCsv, fleetFileName, maintenanceFileName, depot: DEFAULT_DEPOT, currentFleet: INITIAL_DEMO_FLEET, existingMaintenanceEvents: [] });
  assert.equal(invalidDate.maintenanceRows[0].status, 'INVALID');
});

test('fleet source eligibility remains distinct from maintenance history records', () => {
  const imported = applySyntheticDemoImportLocally({ preview: preview(), currentFleet: INITIAL_DEMO_FLEET, existingEvents: [] });
  assert.equal(imported.maintenanceEvents.length, 14);
  const period = { start: '2026-12-01T08:00:00.000Z', end: '2026-12-01T09:00:00.000Z' };
  const assessment = imported.fleet.map((train) => evaluateTrainEligibility(train, period));
  const repeatedAssessment = imported.fleet.map((train) => evaluateTrainEligibility(train, period));
  assert.deepEqual(repeatedAssessment, assessment);
  assert.equal(assessment.find((item) => item.trainId === 'T-102')?.eligibleForDeployment, false);
  assert.equal(imported.maintenanceEvents.find((event) => event.eventId === 'ME-002')?.sourceInspectionResult, 'DUE');
});
