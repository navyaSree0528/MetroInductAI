import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAINTENANCE_HISTORY_HEADERS,
  persistMaintenanceHistoryBatch,
  previewMaintenanceHistoryCsv,
  type MaintenanceHistoryEvent,
} from './maintenanceHistoryImport';

const fleet = Array.from({ length: 12 }, (_, index) => ({ trainId: `T-${101 + index}`, depotId: 'D-1' }));
const row = (overrides: Partial<Record<(typeof MAINTENANCE_HISTORY_HEADERS)[number], string>> = {}) => ({
  maintenance_event_id: 'M-001', trainset_id: 'T-101', depot_id: 'D-1', maintenance_type: 'INSPECTION',
  inspection_date: '2025-02-10', maintenance_start_date: '2025-02-10', maintenance_completion_date: '2025-02-11',
  odometer_km: '12450', inspection_result: 'PASS', finding_or_description: 'Routine inspection',
  action_taken: 'Recorded only', next_due_date: '2025-08-10', data_provenance: 'SYNTHETIC_DEMO',
  source_reference: 'synthetic-fixture.csv', validation_status: 'VALID', ...overrides,
});
const csv = (...rows: Array<ReturnType<typeof row>>) => `${MAINTENANCE_HISTORY_HEADERS.join(',')}\n${rows.map((item) => MAINTENANCE_HISTORY_HEADERS.map((header) => item[header]).join(',')).join('\n')}`;
const preview = (content: string, existingEventIds?: ReadonlySet<string>) => previewMaintenanceHistoryCsv({ csvText: content, fileName: 'history.csv', depotId: 'D-1', trainsets: fleet, existingEventIds });

test('valid history CSV yields a reviewable event and preserves all supplied fields', () => {
  const result = preview(csv(row()));
  assert.equal(result.validRecords, 1);
  assert.equal(result.matchedTrainsets, 1);
  assert.deepEqual(result.rows[0].event, {
    eventId: 'M-001', trainsetId: 'T-101', depotId: 'D-1', maintenanceType: 'INSPECTION',
    inspectionDate: '2025-02-10', maintenanceStartDate: '2025-02-10', maintenanceCompletionDate: '2025-02-11',
    odometerKm: 12450, inspectionResult: 'PASS', findingOrDescription: 'Routine inspection', actionTaken: 'Recorded only',
    nextDueDate: '2025-08-10', dataProvenance: 'SYNTHETIC_DEMO', sourceReference: 'synthetic-fixture.csv', validationStatus: 'VALID',
  });
});

test('missing columns, invalid dates and inconsistent completion dates are visible as row errors', () => {
  const invalidDate = preview(csv(row({ inspection_date: '2025-02-30', maintenance_completion_date: '2025-02-09' })));
  assert.equal(invalidDate.invalidRecords, 1);
  assert.match(invalidDate.rows[0].errors.join(' '), /real YYYY-MM-DD/);
  assert.match(invalidDate.rows[0].errors.join(' '), /cannot precede/);
  const missing = preview('maintenance_event_id,trainset_id\nM-001,T-101');
  assert.ok(missing.missingColumns.includes('inspection_date'));
  assert.equal(missing.rows[0].status, 'INVALID');
});

test('unknown trainsets, invalid mileage, type and inspection result are not importable', () => {
  const result = preview(csv(row({ trainset_id: 'T-999', odometer_km: '-5', maintenance_type: 'MAGIC', inspection_result: 'UNKNOWN' })));
  assert.equal(result.validRecords, 0);
  assert.deepEqual(result.unknownTrainsetIds, ['T-999']);
  assert.match(result.rows[0].errors.join(' '), /Unknown trainset/);
  assert.match(result.rows[0].errors.join(' '), /Odometer/);
});

test('event IDs duplicated in a file or already present in history are flagged', () => {
  const inFile = preview(csv(row(), row({ trainset_id: 'T-102' })));
  assert.equal(inFile.duplicateEvents, 2);
  assert.equal(inFile.validRecords, 0);
  const repeated = preview(csv(row()), new Set(['M-001']));
  assert.equal(repeated.duplicateEvents, 1);
  assert.equal(repeated.rows[0].status, 'DUPLICATE');
});

test('duplicate or unsupported CSV columns are rejected instead of silently ignored', () => {
  const headers = [...MAINTENANCE_HISTORY_HEADERS, 'unused_column'];
  const content = `${headers.join(',')}\n${headers.map((header) => row()[header as keyof ReturnType<typeof row>] ?? 'discard-me').join(',')}`;
  const result = preview(content);
  assert.deepEqual(result.unexpectedColumns, ['unused_column']);
  assert.equal(result.validRecords, 0);
  const duplicateHeader = `${MAINTENANCE_HISTORY_HEADERS.join(',')},trainset_id\n${[...MAINTENANCE_HISTORY_HEADERS.map((header) => row()[header]), 'T-102'].join(',')}`;
  assert.deepEqual(preview(duplicateHeader).duplicateColumns, ['trainset_id']);
});

test('successful persistence is reported and event payload is not mutated', async () => {
  const event = preview(csv(row())).rows[0].event!;
  const before = structuredClone(event);
  const stored = new Map<string, MaintenanceHistoryEvent>();
  const results = await persistMaintenanceHistoryBatch([event], { async create(value) { stored.set(value.eventId, value); } });
  assert.equal(results[0].status, 'SUCCESS');
  assert.deepEqual(event, before);
  assert.equal(stored.size, 1);
});

test('repeated import cannot overwrite an already created event', async () => {
  const event = preview(csv(row())).rows[0].event!;
  const stored = new Set<string>();
  const writer = { async create(value: MaintenanceHistoryEvent) { if (stored.has(value.eventId)) throw new Error('event already exists'); stored.add(value.eventId); } };
  assert.equal((await persistMaintenanceHistoryBatch([event], writer))[0].status, 'SUCCESS');
  const second = await persistMaintenanceHistoryBatch([event], writer);
  assert.equal(second[0].status, 'DUPLICATE');
  assert.equal(stored.size, 1);
});

test('permission and persistence failures are returned per event without claiming success', async () => {
  const first = preview(csv(row())).rows[0].event!;
  const second = { ...first, eventId: 'M-002' };
  const permissionFailure = await persistMaintenanceHistoryBatch([first], { async create() { throw new Error('trusted depot write claim required'); } });
  assert.equal(permissionFailure[0].status, 'FAILED');
  assert.match(permissionFailure[0].error ?? '', /trusted depot write claim/);
  const partial = await persistMaintenanceHistoryBatch([first, second], { async create(value) { if (value.eventId === second.eventId) throw new Error('Firestore unavailable'); } });
  assert.deepEqual(partial.map((item) => item.status), ['SUCCESS', 'FAILED']);
});

test('demo data source provenance remains source-declared, and invalid values are skipped', async () => {
  const event = preview(csv(row({ data_provenance: 'SYNTHETIC_DEMO' }))).rows[0].event!;
  const invalid = { ...event, eventId: '', inspectionDate: '' };
  let writes = 0;
  const results = await persistMaintenanceHistoryBatch([invalid], { async create() { writes += 1; } });
  assert.equal(event.dataProvenance, 'SYNTHETIC_DEMO');
  assert.equal(results[0].status, 'SKIPPED_INVALID');
  assert.equal(writes, 0);
});
