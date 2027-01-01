import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DEPOT, DEMO_OPERATING_DATE, generate24HourCycles, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { adaptDemandForecastForAllocation } from './demandAllocationAdapter';

const cycles = generate24HourCycles(INITIAL_DEMO_FLEET, DEFAULT_DEPOT, { operatingDate: DEMO_OPERATING_DATE });
const forecast = cycles[8].demandForecast;
if (!forecast) throw new Error('Expected synthetic planning forecast fixture.');

test('accepts the period-matched synthetic train-load-window forecast', () => {
  const adapted = adaptDemandForecastForAllocation(forecast, forecast.operatingPeriod);
  assert.equal(adapted.status, 'READY');
  assert.equal(adapted.forecast, forecast);
  assert.match(adapted.warnings.join(' '), /synthetic train-load-window/);
});

test('rejects station-entry demand without converting it to train load', () => {
  const adapted = adaptDemandForecastForAllocation({
    ...forecast,
    demandMeasure: 'HOURLY_STATION_ENTRIES',
  }, forecast.operatingPeriod);
  assert.equal(adapted.status, 'BLOCKED');
  assert.match(adapted.blockingReasons.join(' '), /Station and route entry counts are not converted/);
});

test('rejects mismatched periods and invalid demand values', () => {
  const otherPeriod = { ...forecast.operatingPeriod, start: '2026-12-01T09:00:00.000Z', end: '2026-12-01T10:00:00.000Z' };
  assert.equal(adaptDemandForecastForAllocation(forecast, otherPeriod).status, 'BLOCKED');
  assert.equal(adaptDemandForecastForAllocation({ ...forecast, predictedDemand: Number.NaN }, forecast.operatingPeriod).status, 'BLOCKED');
});
