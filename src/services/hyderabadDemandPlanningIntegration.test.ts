import assert from 'node:assert/strict';
import test from 'node:test';
import type { HyderabadForecastRun, HyderabadForecastStatus } from './hyderabadForecastApi';
import { assessHyderabadDemandPlanningIntegration } from './hyderabadDemandPlanningIntegration';

const snapshot = 'hyderabad-mmts-snapshot-fixture';

function status(overrides: Partial<HyderabadForecastStatus> = {}): HyderabadForecastStatus {
  return {
    status: 'TRAINED', training_status: 'TRAINED', target_measurement: 'STATION_ENTRIES', geography: 'HYDERABAD', transport_system: 'HYDERABAD_MMTS', timezone: 'Asia/Kolkata',
    forecast_horizon: 'one hour ahead per station/route series; no recursion', operational_use_eligible: false,
    evaluation_status: 'VALIDATED', message: 'Validated station-entry model.', model_run_id: 'hyderabad_run_1',
    source_dataset_id: 'hyd-demand-1', source_filename: 'station_entries.csv', source_sha256: 'abc123',
    source_verification_status: 'VERIFIED', network_snapshot_reference: snapshot, dataset_validation_status: 'VALID',
    quality_gate_status: 'QUALITY_CHECKS_PASSED', quality_gate_reasons: [], observed_hourly_coverage_percent: 95,
    accepted_rows: 1200, rejected_rows: 0, suspicious_rows: 0, training_period_start_utc: null,
    training_period_end_utc: null, test_metrics: null, evaluation_report: null, test_prediction_samples: [], warnings: [],
    ...overrides,
  };
}

function run(overrides: Partial<HyderabadForecastRun> = {}): HyderabadForecastRun {
  return {
    status: 'FORECASTED', prediction_run_id: 'hyd-pred-1', model_run_id: 'hyderabad_run_1', model_artifact: 'xgboost.json',
    feature_schema_version: 'v1', target_measurement: 'PREDICTED_STATION_ENTRIES',
    unit: 'passenger entries per station/route series per hour',
    forecast_horizon: 'one hour ahead per station/route series; no recursion', timezone: 'Asia/Kolkata',
    input_sha256: 'input-hash', validation_status: 'VALID', quality_gate: { prototype_training_eligible: true },
    series_discovered: 1, series_predicted: 1, series_skipped: 0,
    forecasts: [{ station_id: 'MMTS-01', route_id: 'MMTS-RED', latest_observed_timestamp_utc: '2026-01-01T00:00:00Z', predicted_timestamp_utc: '2026-01-01T01:00:00Z', predicted_station_entries: 123 }],
    warnings: [], limitations: [],
    ...overrides,
  };
}

test('missing, insufficient, untrained, and unevaluated forecast states stay explicit and preserve synthetic fallback', () => {
  assert.equal(assessHyderabadDemandPlanningIntegration(null, null, snapshot).forecastState, 'NEEDS_REVIEW');
  assert.equal(assessHyderabadDemandPlanningIntegration(status({ status: 'INSUFFICIENT_DATA', training_status: 'NOT_TRAINED' }), null, snapshot).forecastState, 'INSUFFICIENT_DATA');
  assert.equal(assessHyderabadDemandPlanningIntegration(status({ status: 'NOT_TRAINED', training_status: 'NOT_TRAINED' }), null, snapshot).forecastState, 'NOT_TRAINED');
  assert.equal(assessHyderabadDemandPlanningIntegration(status({ evaluation_status: 'NOT_EVALUATED' }), null, snapshot).forecastState, 'NOT_EVALUATED');
  assert.equal(assessHyderabadDemandPlanningIntegration(null, null, snapshot).activePlanningSource, 'EXISTING_SYNTHETIC_BASELINE');
});

test('validated model without an inference run is not represented as an available forecast', () => {
  const result = assessHyderabadDemandPlanningIntegration(status(), null, snapshot);
  assert.equal(result.forecastState, 'VALIDATED');
  assert.equal(result.contract, null);
  assert.equal(result.integrationState, 'INTEGRATION_BLOCKED');
});

test('valid station-entry result preserves provenance and remains blocked from train-load allocation', () => {
  const result = assessHyderabadDemandPlanningIntegration(status(), run(), snapshot);
  assert.equal(result.forecastState, 'FORECAST_AVAILABLE');
  assert.equal(result.integrationState, 'INTEGRATION_BLOCKED');
  assert.equal(result.contract?.measurement, 'STATION_ENTRIES');
  assert.equal(result.contract?.series[0]?.predictedStationEntries, 123);
  assert.equal(result.contract?.series[0]?.directionId, null);
  assert.equal(result.contract?.confidence, null);
  assert.match(result.reasons[0] ?? '', /not train-load-window/);
});

test('unverified provenance, quality, model, network, invalid predictions, and result status fail closed', () => {
  const cases = [
    [status({ source_verification_status: 'UNVERIFIED' }), run(), snapshot],
    [status({ quality_gate_status: 'NEEDS_REVIEW' }), run(), snapshot],
    [status({ evaluation_status: 'NEEDS_REVIEW' }), run(), snapshot],
    [status(), run({ model_run_id: 'other-run' }), snapshot],
    [status(), run(), 'other-snapshot'],
    [status(), run({ validation_status: 'NEEDS_REVIEW' }), snapshot],
    [status(), run({ forecasts: [{ station_id: '', route_id: null, latest_observed_timestamp_utc: 'bad', predicted_timestamp_utc: 'bad', predicted_station_entries: -1 }] }), snapshot],
  ] as const;
  for (const [modelStatus, forecastRun, expectedSnapshot] of cases) {
    const result = assessHyderabadDemandPlanningIntegration(modelStatus, forecastRun, expectedSnapshot);
    assert.equal(result.forecastState, 'NEEDS_REVIEW');
    assert.equal(result.contract, null);
    assert.equal(result.integrationState, 'INTEGRATION_BLOCKED');
  }
});
