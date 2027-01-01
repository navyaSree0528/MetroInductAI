import assert from 'node:assert/strict';
import test from 'node:test';
import { METROINDUCT_API_URL } from './agentApi';
import { DatasetValidationApiError, parseBackendDatasetValidation, validateDemandDatasetWithBackend } from './demandDatasetValidationApi';

const validResponse = {
  dataset_id: 'ephemeral-report-id',
  dataset_status: 'VALID',
  quality_gate: { status: 'NEEDS_REVIEW', minimum_coverage_percent: 80, reasons: ['Small sample'], operational_use_eligible: false },
  report: {
    total_rows_read: 2, accepted_rows: 2, rejected_rows: 0, duplicate_count: 0,
    observed_hourly_coverage_percent: 100, missing_hourly_intervals: 0,
    validation_warnings: [], validation_errors: [],
  },
};

async function withFetch(mock: typeof fetch, action: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try { await action(); } finally { globalThis.fetch = original; }
}

test('dataset validation client sends the original file and mapped local-time fields', async () => {
  await withFetch((async (input, init) => {
    assert.equal(String(input), `${METROINDUCT_API_URL}/api/v1/datasets/validate`);
    assert.equal(init?.method, 'POST');
    assert.equal(init?.credentials, 'omit');
    assert.ok(init?.body instanceof FormData);
    const form = init.body as FormData;
    assert.equal((form.get('file') as File).name, 'sample.csv');
    assert.deepEqual(JSON.parse(String(form.get('column_mapping'))), {
      date: 'Date', hour: 'Hour', passenger_count: 'Ridership', station_id: 'Station', station_level: true,
    });
    assert.equal(form.get('timezone_offset_minutes'), '330');
    assert.equal(form.get('interval_minutes'), '60');
    return new Response(JSON.stringify(validResponse), { status: 200 });
  }) as typeof fetch, async () => {
    const result = await validateDemandDatasetWithBackend(
      new File(['raw,csv'], 'sample.csv', { type: 'text/csv' }),
      { date: 'Date', hour: 'Hour', passengerCount: 'Ridership', stationId: 'Station' },
    );
    assert.equal(result.dataset_status, 'VALID');
    assert.equal(result.quality_gate.operational_use_eligible, false);
    assert.equal(result.quality_gate.exploratory_analysis_eligible, false); // missing capability metadata fails closed
    assert.equal(result.quality_gate.baseline_forecast_eligible, false);
    assert.equal(result.quality_gate.prototype_training_eligible, false);
    assert.equal(result.report.accepted_rows, 2);
  });
});

test('dataset validation response parser rejects unsafe readiness claims and malformed counts', () => {
  assert.throws(() => parseBackendDatasetValidation({
    ...validResponse,
    quality_gate: { ...validResponse.quality_gate, operational_use_eligible: true },
  }), DatasetValidationApiError);
  assert.throws(() => parseBackendDatasetValidation({
    ...validResponse,
    report: { ...validResponse.report, accepted_rows: 3 },
  }), DatasetValidationApiError);
});

test('backend validation errors are surfaced with their HTTP status', async () => {
  await withFetch((async () => new Response(JSON.stringify({ detail: 'CSV exceeds limit.' }), { status: 413 })) as typeof fetch, async () => {
    await assert.rejects(
      validateDemandDatasetWithBackend(new File(['x'], 'large.csv'), { date: 'Date', hour: 'Hour', passengerCount: 'Count' }),
      (error: unknown) => error instanceof DatasetValidationApiError && error.statusCode === 413 && error.message.includes('CSV exceeds limit'),
    );
  });
});
