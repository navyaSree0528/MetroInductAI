import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DemandForecastApiError,
  parseDemandForecastRunResult,
  runDemandForecast,
} from './demandForecastApi';

function response(overrides: Record<string, unknown> = {}) {
  return {
    status: 'FORECASTED_NEEDS_REVIEW',
    prediction_run_id: 'prediction_test',
    run_created_at_utc: '2026-12-01T00:00:00Z',
    source: {
      source_filename: 'bmrcl.csv',
      source_sha256: 'a'.repeat(64),
      dataset_designation: 'Bengaluru BMRCL proxy (project designation)',
      dataset_identity_verified_by_pipeline: false,
      validation_status: 'NEEDS_REVIEW',
      quality_gate: {
        status: 'NEEDS_REVIEW', minimum_coverage_percent: 80,
        reasons: ['Coverage is incomplete.'], operational_use_eligible: false,
      },
      total_rows_read: 100, accepted_rows: 90, rejected_rows: 10,
      missing_passenger_counts: 10, observed_hourly_coverage_percent: 75,
      missing_hourly_intervals: 20, suspicious_count: 1, timezone_offset_minutes: 330,
      validation_warnings: ['Source requires review.'],
    },
    model: { run_id: 'run_test', artifact: 'model.json', feature_schema_version: 'v1', timezone_offset_minutes: 330 },
    model_evaluation: {
      model_run_id: 'run_test', source_filename: 'bmrcl.csv', source_sha256: 'a'.repeat(64),
      source_validation_status: 'NEEDS_REVIEW', feature_schema_version: 'v1',
      test_period_start_timestamp_utc: '2025-09-23T13:30:00.000Z',
      test_period_end_timestamp_utc: '2025-09-30T17:30:00.000Z',
      test_unique_timestamp_count: 173, test_row_count: 13_667,
      same_rows_for_both_predictors: true,
      baseline_method: 'station_route_specific_hour_of_week_mean',
      baseline_metrics: {
        evaluation_row_count: 13_667, mae: 43.84, rmse: 93.16, wape_percent: 12.64,
        mape_percent: 18.53, mape_zero_target_exclusion_count: 2586, mape_evaluation_row_count: 11081,
      },
      xgboost_metrics: {
        evaluation_row_count: 13_667, mae: 36.98, rmse: 74.02, wape_percent: 10.66,
        mape_percent: 21.07, mape_zero_target_exclusion_count: 2586, mape_evaluation_row_count: 11081,
      },
      actual_prediction_pairs_included: false,
    },
    prediction_scope: 'single next-hour prediction per station/route series; no recursion',
    demand_measure: 'PREDICTED_PASSENGER_ENTRIES_PER_STATION_ROUTE_SERIES_PER_HOUR',
    demand_scope: 'STATION_ROUTE_SERIES',
    series_discovered: 1, series_predicted: 1, series_skipped: 0,
    forecasts: [{
      station_id: 'Attiguppe', route_id: null,
      latest_observed_timestamp_utc: '2025-08-01T00:00:00Z',
      predicted_timestamp_utc: '2025-08-01T01:00:00Z', predicted_passenger_entries: 42,
    }],
    forecasts_truncated: false,
    warnings: ['Source requires review.'],
    limitations: ['This is not train onboard occupancy.'],
    ...overrides,
  };
}

test('parses a forecast result without treating quality review as readiness', () => {
  const parsed = parseDemandForecastRunResult(response());
  assert.equal(parsed.status, 'FORECASTED_NEEDS_REVIEW');
  assert.equal(parsed.source.quality_gate.status, 'NEEDS_REVIEW');
  assert.equal(parsed.source.quality_gate.operational_use_eligible, false);
  assert.equal(parsed.demand_scope, 'STATION_ROUTE_SERIES');
  assert.equal(parsed.forecasts[0].predicted_passenger_entries, 42);
  assert.equal(parsed.model_evaluation?.xgboost_metrics.mae, 36.98);
  assert.equal(parsed.model_evaluation?.same_rows_for_both_predictors, true);
});

test('rejects backend responses that imply an incompatible demand measure', () => {
  assert.throws(
    () => parseDemandForecastRunResult(response({ demand_measure: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW' })),
    DemandForecastApiError,
  );
});

test('rejects incomplete backend metadata before it reaches forecast rendering', () => {
  const invalidSource = { ...response(), source: { ...response().source, observed_hourly_coverage_percent: undefined } };
  assert.throws(() => parseDemandForecastRunResult(invalidSource), DemandForecastApiError);
});

test('rejects inconsistent saved-model evaluation metrics', () => {
  const invalid = response({
    model_evaluation: {
      ...response().model_evaluation as Record<string, unknown>,
      test_row_count: 100,
    },
  });
  assert.throws(() => parseDemandForecastRunResult(invalid), DemandForecastApiError);
});

test('accepts a forecast response when saved evaluation metadata is unavailable', () => {
  const { model_evaluation: _omitted, ...withoutEvaluation } = response();
  const parsed = parseDemandForecastRunResult(withoutEvaluation);
  assert.equal(parsed.model_evaluation, undefined);
});

test('uploads the selected original CSV and maps timeout and backend errors safely', async () => {
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const file = new File(['Date,Hour,Station,Ridership\n'], 'bmrcl.csv', { type: 'text/csv' });
  let requestBody: BodyInit | null | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    requestBody = init?.body;
    return new Response(JSON.stringify(response()), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const result = await runDemandForecast(file, {
      date: 'Date', hour: 'Hour', passenger_count: 'Ridership', station_id: 'Station', station_level: true,
    });
    assert.equal(result.source.source_filename, 'bmrcl.csv');
    assert.ok(requestBody instanceof FormData);
    assert.equal((requestBody.get('file') as File).name, 'bmrcl.csv');
    assert.equal(requestBody.get('timezone_offset_minutes'), '330');

    globalThis.fetch = (async () => new Response(JSON.stringify({ detail: 'No saved XGBoost model run was found.' }), { status: 503 })) as typeof fetch;
    await assert.rejects(runDemandForecast(file, {
      date: 'Date', hour: 'Hour', passenger_count: 'Ridership', station_id: 'Station', station_level: true,
    }), /No saved XGBoost model run was found/);

    globalThis.fetch = (async () => { throw new TypeError('network error'); }) as typeof fetch;
    await assert.rejects(runDemandForecast(file, {
      date: 'Date', hour: 'Hour', passenger_count: 'Ridership', station_id: 'Station', station_level: true,
    }), /forecasting backend is unavailable/);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});
