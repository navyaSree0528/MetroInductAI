import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDemandForecastRequest,
  syntheticBaselineForecaster,
  SYNTHETIC_DEMAND_PROFILE,
} from './demandForecastService';
import { addOperatingDays, createHourlyOperatingPeriod, DEMO_OPERATING_DATE } from './operatingPeriod';

function forecast(hour: number, date = DEMO_OPERATING_DATE, options: Parameters<typeof createDemandForecastRequest>[1] = {}) {
  const period = createHourlyOperatingPeriod(hour, date);
  return syntheticBaselineForecaster.forecast(createDemandForecastRequest(period, options));
}

test('baseline forecast returns a valid synthetic result with an explicit disclaimer', () => {
  const result = forecast(8);
  assert.ok(result.predictedDemand > 0);
  assert.equal(result.method, 'SYNTHETIC_BASELINE');
  assert.equal(result.dataProvenance, 'SYNTHETIC');
  assert.equal(result.demandMeasure, 'PASSENGERS_PER_TRAIN_LOAD_WINDOW');
  assert.equal(result.modelName, 'Synthetic hourly profile');
  assert.equal(result.forecastTimestamp, result.operatingPeriod.start);
  assert.ok(result.warnings.some((warning) => warning.includes('not measured')));
  assert.ok(result.warnings.some((warning) => warning.includes('not converted from station entries')));
  assert.equal(result.inputFeatures.hour, 8);
});

test('identical request inputs produce identical forecast results', () => {
  const period = createHourlyOperatingPeriod(8);
  const request = createDemandForecastRequest(period, { forecastAsOf: period.start });
  assert.deepEqual(
    syntheticBaselineForecaster.forecast(request),
    syntheticBaselineForecaster.forecast(request)
  );
});

test('different operating hours produce different baseline estimates', () => {
  assert.notEqual(forecast(8).predictedDemand, forecast(14).predictedDemand);
});

test('weekend and weekday use distinct illustrative profile factors', () => {
  const weekday = forecast(8, '2026-12-01');
  const saturday = forecast(8, '2026-12-05');
  assert.equal(weekday.inputFeatures.isWeekend, false);
  assert.equal(saturday.inputFeatures.isWeekend, true);
  assert.equal(saturday.predictedDemand, Math.round(weekday.predictedDemand * SYNTHETIC_DEMAND_PROFILE.weekendMultiplier));
});

test('peak hours forecast higher than off-peak hours for the same weekday', () => {
  const peak = forecast(8);
  const offPeak = forecast(14);
  assert.equal(peak.inputFeatures.isPeakPeriod, true);
  assert.equal(offPeak.inputFeatures.isPeakPeriod, false);
  assert.ok(peak.predictedDemand > offPeak.predictedDemand);
});

test('surge scenario applies the configured synthetic multiplier', () => {
  const baseline = forecast(8);
  const surge = forecast(8, DEMO_OPERATING_DATE, { scenario: 'SURGE' });
  assert.equal(surge.inputFeatures.scenarioMultiplier, SYNTHETIC_DEMAND_PROFILE.demonstrationSurgeMultiplier);
  assert.equal(surge.predictedDemand, Math.round(baseline.predictedDemand * 1.3));
});

test('special event input is represented and affects the baseline deterministically', () => {
  const baseline = forecast(8);
  const event = forecast(8, DEMO_OPERATING_DATE, { specialEvent: true });
  assert.equal(event.inputFeatures.specialEvent, true);
  assert.equal(event.predictedDemand, Math.round(baseline.predictedDemand * SYNTHETIC_DEMAND_PROFILE.specialEventMultiplier));
});

test('operating periods handle local midnight and the end-of-day boundary in Asia/Kolkata', () => {
  const midnight = createHourlyOperatingPeriod(0, '2026-12-01');
  const finalHour = createHourlyOperatingPeriod(23, '2026-12-01');
  assert.equal(midnight.start, '2026-11-30T18:30:00.000Z');
  assert.equal(midnight.end, '2026-11-30T19:30:00.000Z');
  assert.equal(finalHour.start, '2026-12-01T17:30:00.000Z');
  assert.equal(finalHour.end, '2026-12-01T18:30:00.000Z');
  assert.equal(finalHour.operatingDate, '2026-12-01');
  assert.equal(addOperatingDays('2026-12-01', 1), '2026-12-02');
  assert.equal(addOperatingDays('2026-12-01', -1), '2026-11-30');
});

test('invalid dates, hours, period widths, and multipliers are rejected', () => {
  assert.throws(() => createHourlyOperatingPeriod(24), RangeError);
  assert.throws(() => createHourlyOperatingPeriod(8, '2026-02-30'), RangeError);
  assert.throws(() => createDemandForecastRequest(createHourlyOperatingPeriod(8), { scenarioMultiplier: 0 }), RangeError);
  const period = createHourlyOperatingPeriod(8);
  const request = createDemandForecastRequest(period);
  assert.throws(() => syntheticBaselineForecaster.forecast({ ...request, forecastHorizonHours: 2 }), RangeError);
  assert.throws(() => syntheticBaselineForecaster.forecast({
    ...request,
    features: { ...request.features, hour: 9 },
  }), RangeError);
});
