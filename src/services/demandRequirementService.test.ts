import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemandForecastRequest, syntheticBaselineForecaster } from './demandForecastService';
import { calculateDemandTrainRequirement } from './demandRequirementService';
import { createHourlyOperatingPeriod } from './operatingPeriod';
import type { DemandForecastResult } from '../types';

function forecastWithDemand(passengerCount: number): DemandForecastResult {
  const period = createHourlyOperatingPeriod(12);
  const request = createDemandForecastRequest(period);
  return { ...syntheticBaselineForecaster.forecast(request), predictedDemand: passengerCount };
}

test('required deployment trains use ceiling of demand divided by rounded effective capacity', () => {
  const result = calculateDemandTrainRequirement(forecastWithDemand(1200), {
    nominalPassengerCapacityPerTrain: 1000,
    comfortFactor: 0.85,
    standbyTarget: 2,
  });
  assert.equal(result.effectivePassengerCapacityPerTrain, 850);
  assert.equal(result.requiredDeploymentTrains, 2);
  assert.equal(result.configuredStandbyTrains, 2);
  assert.equal(result.totalRequiredTrains, 4);
});

test('capacity assumptions are configurable', () => {
  const result = calculateDemandTrainRequirement(forecastWithDemand(801), {
    nominalPassengerCapacityPerTrain: 500,
    comfortFactor: 0.8,
    standbyTarget: 1,
  });
  assert.equal(result.effectivePassengerCapacityPerTrain, 400);
  assert.equal(result.requiredDeploymentTrains, 3);
  assert.equal(result.totalRequiredTrains, 4);
});

test('eligible fleet count produces deployment and total fleet shortage values without selecting trains', () => {
  const result = calculateDemandTrainRequirement(forecastWithDemand(1200), {
    nominalPassengerCapacityPerTrain: 1000,
    comfortFactor: 0.85,
    standbyTarget: 2,
  }, 3);
  assert.equal(result.eligibleTrainCount, 3);
  assert.equal(result.deploymentShortage, 0);
  assert.equal(result.totalFleetShortage, 1);
  assert.equal('deployedTrainIds' in result, false);
});

test('deployment shortage is reported when eligible fleet is below the quota', () => {
  const result = calculateDemandTrainRequirement(forecastWithDemand(3000), {
    nominalPassengerCapacityPerTrain: 1000,
    comfortFactor: 0.85,
    standbyTarget: 2,
  }, 2);
  assert.equal(result.requiredDeploymentTrains, 4);
  assert.equal(result.deploymentShortage, 2);
  assert.equal(result.totalFleetShortage, 4);
});

test('zero demand requires no deployment trains while configured standby remains explicit', () => {
  const result = calculateDemandTrainRequirement(forecastWithDemand(0), {
    nominalPassengerCapacityPerTrain: 1000,
    comfortFactor: 0.85,
    standbyTarget: 2,
  }, 0);
  assert.equal(result.requiredDeploymentTrains, 0);
  assert.equal(result.totalRequiredTrains, 2);
  assert.equal(result.totalFleetShortage, 2);
});

test('missing or incompatible forecast measure is rejected without estimating train requirements', () => {
  const forecast = forecastWithDemand(1200);
  const config = { nominalPassengerCapacityPerTrain: 1000, comfortFactor: 0.85, standbyTarget: 1 };
  const measures = ['HOURLY_STATION_ENTRIES', 'HOURLY_ROUTE_ENTRIES', 'HOURLY_SYSTEM_ENTRIES', 'UNKNOWN'] as const;

  assert.equal(forecast.demandMeasure, 'PASSENGERS_PER_TRAIN_LOAD_WINDOW');
  assert.throws(
    () => calculateDemandTrainRequirement({ ...forecast, demandMeasure: undefined }, config),
    /MISSING_OR_UNKNOWN.*No train requirement was calculated/
  );
  for (const demandMeasure of measures) {
    assert.throws(
      () => calculateDemandTrainRequirement({ ...forecast, demandMeasure }, config),
      new RegExp(`${demandMeasure}.*No train requirement was calculated`)
    );
  }
});

test('invalid capacity, comfort, standby, and demand inputs are rejected', () => {
  const forecast = forecastWithDemand(10);
  const validConfig = { nominalPassengerCapacityPerTrain: 1000, comfortFactor: 0.85, standbyTarget: 2 };
  assert.throws(() => calculateDemandTrainRequirement(forecast, { ...validConfig, nominalPassengerCapacityPerTrain: 0 }), RangeError);
  assert.throws(() => calculateDemandTrainRequirement(forecast, { ...validConfig, comfortFactor: 1.1 }), RangeError);
  assert.throws(() => calculateDemandTrainRequirement(forecast, { ...validConfig, standbyTarget: -1 }), RangeError);
  assert.throws(() => calculateDemandTrainRequirement({ ...forecast, predictedDemand: -1 }, validConfig), RangeError);
});
