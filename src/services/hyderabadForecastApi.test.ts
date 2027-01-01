import assert from 'node:assert/strict';
import test from 'node:test';
import { HyderabadForecastApiError, parseHyderabadForecastStatus } from './hyderabadForecastApi';

test('parses an explicit untrained Hyderabad status without treating it as a forecast', () => {
  const status = parseHyderabadForecastStatus({
    status: 'INSUFFICIENT_DATA', training_status: 'NOT_TRAINED', target_measurement: 'STATION_ENTRIES',
    geography: 'HYDERABAD', transport_system: 'HYDERABAD_MMTS',
    timezone: 'Asia/Kolkata', forecast_horizon: 'one hour ahead per station/route series; no recursion',
    operational_use_eligible: false,
    evaluation_status: 'INSUFFICIENT_DATA',
    message: 'No verified Hyderabad passenger dataset or Hyderabad-specific model is currently available.',
    model_run_id: null, source_dataset_id: null, source_filename: null, source_sha256: null,
    source_verification_status: null, network_snapshot_reference: null, training_period_start_utc: null,
    training_period_end_utc: null, test_metrics: null, warnings: ['No fallback prediction was generated.'],
    quality_gate_reasons: [], evaluation_report: null, test_prediction_samples: [],
  });
  assert.equal(status.training_status, 'NOT_TRAINED');
  assert.equal(status.operational_use_eligible, false);
  assert.equal(status.model_run_id, null);
});

test('rejects status payloads that imply an incompatible measure or operational eligibility', () => {
  assert.throws(() => parseHyderabadForecastStatus({ status: 'TRAINED', target_measurement: 'TRAIN_OCCUPANCY' }), HyderabadForecastApiError);
  assert.throws(() => parseHyderabadForecastStatus({
    status: 'TRAINED', training_status: 'TRAINED', target_measurement: 'STATION_ENTRIES',
    geography: 'HYDERABAD', transport_system: 'HYDERABAD_MMTS',
    timezone: 'Asia/Kolkata', forecast_horizon: 'one hour ahead per station/route series; no recursion',
    operational_use_eligible: true, message: 'incorrect', warnings: [],
  }), HyderabadForecastApiError);
});
