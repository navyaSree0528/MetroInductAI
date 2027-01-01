import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReportCsv } from './reportCsv';

test('report CSV includes category metadata, units, provenance, and escaped fields', () => {
  const csv = buildReportCsv({
    title: 'RailSync report', category: 'Fleet', reportReference: 'SIM-1',
    geography: 'HYDERABAD', transportSystem: 'HYDERABAD_MMTS', dataProvenance: 'SYNTHETIC_DEMO',
    generatedAt: '2026-12-01T10:00:00.000Z', depotId: 'depot-1', operatingPeriod: '08:00–09:00', status: 'SIMULATED',
  }, [
    { section: 'Fleet', field: 'Train ID', value: 'T-1', unit: '', provenance: 'Current application fleet records' },
    { section: 'Fleet', field: 'Note', value: 'Imported, "unverified"', unit: '', provenance: 'Source, file.csv' },
  ]);

  assert.match(csv, /^"Section","Field","Value","Unit","Provenance"/);
  assert.match(csv, /"Category","Fleet"/);
  assert.match(csv, /"Operating period","08:00–09:00"/);
  assert.match(csv, /"Geographic scope","HYDERABAD"/);
  assert.match(csv, /"Transport system","HYDERABAD_MMTS"/);
  assert.match(csv, /"Data provenance","SYNTHETIC_DEMO"/);
  assert.match(csv, /"Imported, ""unverified"""/);
  assert.match(csv, /"Source, file\.csv"/);
  assert.match(csv, /"SIMULATED","","Simulated; not an operational record"/);
});
