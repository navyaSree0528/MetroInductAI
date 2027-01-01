import assert from 'node:assert/strict';
import test from 'node:test';
import { MMTS_CSV_HEADERS, previewMmtsCsv } from './mmtsRailwayDataImport';
import type { MmtsDatasetKind } from '../types/mmtsRailwayData';

const provenance = ['HYDERABAD_MMTS', 'snapshot-illustrative', 'https://example.invalid/source', 'UNVERIFIED'];
const csv = (kind: MmtsDatasetKind, records: Array<Record<string, string>>): string => {
  const headers = [...MMTS_CSV_HEADERS[kind]];
  return [headers.join(','), ...records.map((record) => headers.map((key) => quote(record[key] ?? '')).join(','))].join('\n');
};
const quote = (value: string): string => value.includes(',') || value.includes('"') || value.includes('\n') ? `"${value.replaceAll('"', '""')}"` : value;
const station = (overrides: Record<string, string> = {}) => Object.fromEntries([
  ...provenance.map((value, index) => [['source_system', 'source_snapshot_id', 'source_reference', 'verification_status'][index], value] as const),
  ['source_station_id', 'ILL-STN-01'], ['station_name', 'Illustrative station'], ['latitude', '17.4'], ['longitude', '78.4'],
  ...Object.entries(overrides),
]);
const serviceStop = (overrides: Record<string, string> = {}) => Object.fromEntries([
  ...provenance.map((value, index) => [['source_system', 'source_snapshot_id', 'source_reference', 'verification_status'][index], value] as const),
  ['service_id', 'ILL-SVC-01'], ['service_date', '2026-01-15'], ['route_or_section_id', 'ILL-SEC-1'], ['direction_id', 'ILL-DIR-1'], ['stop_sequence', '1'], ['station_id', 'ILL-STN-01'],
  ['planned_arrival_local', '2026-01-15 08:00'], ['planned_departure_local', '2026-01-15 08:02'], ['time_zone', 'Asia/Kolkata'], ['trainset_id', ''], ...Object.entries(overrides),
]);

test('parses valid station CSV and preserves unverified provenance without inventing verified data', async () => {
  const result = await previewMmtsCsv(csv('stations', [station()]), { datasetKind: 'stations', fileName: 'stations.csv', receivedAt: '2026-12-30T00:00:00Z' });
  assert.equal(result.status, 'VALID', JSON.stringify(result.rows[0]?.issues));
  assert.equal(result.validRows, 1);
  assert.equal(result.provenance.effectiveVerificationStatus, 'UNVERIFIED');
  assert.equal(result.provenance.declaredVerificationStatuses[0], 'UNVERIFIED');
  assert.equal(result.persisted, false);
});

test('reports missing headers and required values instead of dropping records', async () => {
  const result = await previewMmtsCsv('source_system,source_snapshot_id\nHYDERABAD_MMTS,snap', { datasetKind: 'stations', fileName: 'partial.csv' });
  assert.equal(result.status, 'INVALID');
  assert.ok(result.missingHeaders.includes('source_station_id'));
  assert.equal(result.totalRows, 1);
  assert.equal(result.rows.length, 1);
});

test('marks duplicate station identifiers invalid and includes rows in rejected report', async () => {
  const result = await previewMmtsCsv(csv('stations', [station(), station({ station_name: 'Duplicate illustrative record' })]), { datasetKind: 'stations', fileName: 'stations.csv' });
  assert.equal(result.invalidRows, 2);
  assert.ok(result.rows.every((row) => row.issues.some((item) => item.code === 'DUPLICATE_RECORD')));
  assert.match(result.rejectedReportCsv, /DUPLICATE_RECORD/);
});

test('checks external references when a reference snapshot is provided and requests review when absent', async () => {
  const text = csv('services_timetable', [serviceStop()]);
  const unchecked = await previewMmtsCsv(text, { datasetKind: 'services_timetable', fileName: 'services.csv' });
  assert.equal(unchecked.needsReviewRows, 1);
  assert.ok(unchecked.rows[0].issues.some((item) => item.code === 'REFERENCE_NOT_CHECKED'));
  const checked = await previewMmtsCsv(text, { datasetKind: 'services_timetable', fileName: 'services.csv', references: { sourceSnapshotId: 'snapshot-illustrative', stationIds: new Set(['ILL-STN-01']), routeOrSectionIds: new Set(['ILL-SEC-1']), trainsetIds: new Set() } });
  assert.equal(checked.status, 'VALID');
  const mismatched = await previewMmtsCsv(text, { datasetKind: 'services_timetable', fileName: 'services.csv', references: { sourceSnapshotId: 'other-snapshot', stationIds: new Set(['ILL-STN-01']), routeOrSectionIds: new Set(['ILL-SEC-1']) } });
  assert.equal(mismatched.needsReviewRows, 1);
  assert.ok(mismatched.rows[0].issues.some((item) => item.code === 'REFERENCE_SNAPSHOT_MISMATCH'));
});

test('rejects HMRL, BMRCL, MTA, unknown and synthetic source labels rather than relabelling them as MMTS', async () => {
  for (const source of ['HMRL', 'BMRCL', 'MTA_NYC_SUBWAY', 'OTHER_RAILWAY', 'SYNTHETIC_DEMO']) {
    const result = await previewMmtsCsv(csv('stations', [station({ source_system: source })]), { datasetKind: 'stations', fileName: 'other-source.csv' });
    assert.equal(result.status, 'INVALID');
    assert.ok(result.rows[0].issues.some((item) => item.code === 'SOURCE_SYSTEM_MISMATCH'));
  }
});

test('validates local timestamps, timezone and duplicate timetable sequence', async () => {
  const records = [serviceStop(), serviceStop()];
  const result = await previewMmtsCsv(csv('services_timetable', records), { datasetKind: 'services_timetable', fileName: 'schedule.csv', references: { sourceSnapshotId: 'snapshot-illustrative', stationIds: new Set(['ILL-STN-01']), routeOrSectionIds: new Set(['ILL-SEC-1']) } });
  assert.equal(result.invalidRows, 2);
  assert.ok(result.rows.every((row) => row.issues.some((item) => item.code === 'DUPLICATE_RECORD')));
  const badTime = await previewMmtsCsv(csv('services_timetable', [serviceStop({ planned_arrival_local: '2026-01-15 25:00', time_zone: 'Not/AZone' })]), { datasetKind: 'services_timetable', fileName: 'bad-time.csv', references: { sourceSnapshotId: 'snapshot-illustrative', stationIds: new Set(['ILL-STN-01']), routeOrSectionIds: new Set(['ILL-SEC-1']) } });
  assert.equal(badTime.invalidRows, 1);
  assert.ok(badTime.rows[0].issues.some((item) => item.code === 'TIMEZONE_INVALID'));
  assert.ok(badTime.rows[0].issues.some((item) => item.code === 'LOCAL_TIMESTAMP_INVALID'));
});

test('flags DST nonexistent and repeated local times using supplied timezone', async () => {
  const nonexistent = serviceStop({ service_date: '2026-03-08', planned_arrival_local: '2026-03-08 02:30', planned_departure_local: '2026-03-08 03:10', time_zone: 'America/New_York' });
  const gap = await previewMmtsCsv(csv('services_timetable', [nonexistent]), { datasetKind: 'services_timetable', fileName: 'dst-gap.csv', references: { sourceSnapshotId: 'snapshot-illustrative', stationIds: new Set(['ILL-STN-01']), routeOrSectionIds: new Set(['ILL-SEC-1']) } });
  assert.ok(gap.rows[0].issues.some((item) => item.code === 'LOCAL_TIME_NONEXISTENT'));
  const repeated = serviceStop({ service_date: '2026-11-01', planned_arrival_local: '2026-11-01 01:30', planned_departure_local: '2026-11-01 01:45', time_zone: 'America/New_York' });
  const fold = await previewMmtsCsv(csv('services_timetable', [repeated]), { datasetKind: 'services_timetable', fileName: 'dst-fold.csv', references: { sourceSnapshotId: 'snapshot-illustrative', stationIds: new Set(['ILL-STN-01']), routeOrSectionIds: new Set(['ILL-SEC-1']) } });
  assert.ok(fold.rows[0].issues.some((item) => item.code === 'LOCAL_TIME_AMBIGUOUS'));
});

test('rejects negative passenger counts and does not convert missing counts to zero', async () => {
  const headers = [...provenance.map((value, index) => [['source_system', 'source_snapshot_id', 'source_reference', 'verification_status'][index], value] as const),
    ['record_id', 'ILL-OBS-1'], ['measure', 'STATION_ENTRIES'], ['station_id', 'ILL-STN-01'], ['interval_start_local', '2026-01-15 08:00'], ['interval_end_local', '2026-01-15 09:00'], ['time_zone', 'Asia/Kolkata'], ['passenger_count', '-1'], ['missingness_status', 'OBSERVED']];
  const negative = await previewMmtsCsv(csv('passenger_observations', [Object.fromEntries(headers)]), { datasetKind: 'passenger_observations', fileName: 'negative.csv', references: { sourceSnapshotId: 'snapshot-illustrative', stationIds: new Set(['ILL-STN-01']) } });
  assert.equal(negative.status, 'INVALID');
  const missing = await previewMmtsCsv(csv('passenger_observations', [Object.fromEntries([...headers.filter(([key]) => key !== 'passenger_count'), ['missingness_status', 'MISSING']])]), { datasetKind: 'passenger_observations', fileName: 'missing.csv', references: { sourceSnapshotId: 'snapshot-illustrative', stationIds: new Set(['ILL-STN-01']) } });
  assert.equal(missing.status, 'VALID');
  assert.equal(missing.rows[0].raw.passenger_count, '');
  const fractional = await previewMmtsCsv(csv('passenger_observations', [Object.fromEntries([...headers.filter(([key]) => key !== 'passenger_count'), ['passenger_count', '1.5']])]), { datasetKind: 'passenger_observations', fileName: 'fractional.csv', references: { sourceSnapshotId: 'snapshot-illustrative', stationIds: new Set(['ILL-STN-01']) } });
  assert.equal(fractional.status, 'VALID');
  assert.equal(fractional.validatedRecords[0].kind, 'passenger_observations');
});

test('validates maintenance dates independently and never treats due as completion', async () => {
  const fields = Object.fromEntries([...provenance.map((value, index) => [['source_system', 'source_snapshot_id', 'source_reference', 'verification_status'][index], value] as const), ['event_id', 'ILL-EVENT-1'], ['trainset_id', 'ILL-RAKE-1'], ['event_type', 'ILLUSTRATIVE'], ['recorded_at', '2026-01-01T00:00:00Z'], ['due_at', '2026-02-01T00:00:00Z'], ['completed_at', ''], ['status', 'ILLUSTRATIVE_OPEN'], ['mileage_km', '']]);
  const result = await previewMmtsCsv(csv('maintenance_events', [fields]), { datasetKind: 'maintenance_events', fileName: 'events.csv', references: { sourceSnapshotId: 'snapshot-illustrative', trainsetIds: new Set(['ILL-RAKE-1']) } });
  assert.equal(result.status, 'VALID', JSON.stringify(result.rows[0]?.issues));
  assert.equal(result.rows[0].raw.completed_at, '');
  const bad = await previewMmtsCsv(csv('maintenance_events', [{ ...fields, completed_at: '2025-12-01T00:00:00Z' }]), { datasetKind: 'maintenance_events', fileName: 'bad-events.csv', references: { sourceSnapshotId: 'snapshot-illustrative', trainsetIds: new Set(['ILL-RAKE-1']) } });
  assert.ok(bad.rows[0].issues.some((item) => item.code === 'COMPLETED_BEFORE_RECORDED'));
});

test('malformed quoted CSV becomes a structured invalid preview', async () => {
  const result = await previewMmtsCsv('"unterminated', { datasetKind: 'stations', fileName: 'broken.csv' });
  assert.equal(result.status, 'INVALID');
  assert.equal(result.rows[0].issues[0].code, 'CSV_PARSE_ERROR');
});
