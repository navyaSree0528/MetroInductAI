import assert from 'node:assert/strict';
import test from 'node:test';
import type { DemandForecastResult, TrainSet } from '../types';
import { createHourlyOperatingPeriod } from './operatingPeriod';
import { planDemandToInduction, type DemandToInductionPlanningRequest } from './demandToInductionPlanning';

const period = createHourlyOperatingPeriod(12, '2026-12-01');

function makeForecast(predictedDemand: number): DemandForecastResult {
  return {
    predictedDemand,
    operatingPeriod: period,
    forecastTimestamp: period.start,
    method: 'HISTORICAL_BASELINE',
    modelName: 'Test forecast',
    dataProvenance: 'HISTORICAL',
    inputFeatures: {
      hour: 12,
      dayOfWeek: 'TUESDAY',
      isWeekend: false,
      isPeakPeriod: false,
      specialEvent: false,
      scenario: 'BASELINE',
      scenarioMultiplier: 1,
    },
    warnings: [],
  };
}

function makeFleet(count: number): TrainSet[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `train-${index + 1}`,
    trainId: `T-${String(index + 1).padStart(3, '0')}`,
    depotId: 'depot-test',
    trainType: 'Prototype train',
    passengerCapacity: 1000,
    mileage: 10000 + index,
    operationalStatus: 'AVAILABLE',
    maintenanceStatus: 'OK',
    maintenanceDueDate: '2027-01-01T00:00:00.000Z',
    mileageLimitKm: 50000,
    cleaningStatus: 'CLEAN',
    lastCleaningDate: '2026-11-30T20:00:00.000Z',
    fitnessCertificate: {
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2027-01-01T00:00:00.000Z',
    },
    operationalReadiness: true,
    currentAssignment: null,
    activeRestrictions: [],
    standbyEligible: true,
    currentStatus: 'DEPOT_STATIONARY',
    trackNumber: index + 1,
    lastMaintenanceDate: '2026-09-01',
    updatedAt: '2026-11-30T00:00:00.000Z',
  }));
}

function request(overrides: Partial<DemandToInductionPlanningRequest> = {}): DemandToInductionPlanningRequest {
  return {
    forecast: makeForecast(1601),
    demandMeasure: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW',
    demandScope: { type: 'ROUTE', id: 'route-test' },
    fleet: makeFleet(4),
    operatingPeriod: period,
    assumptions: {
      nominalPassengerCapacityPerTrain: 1000,
      targetLoadFactor: 0.8,
      serviceCyclesPerTrainPerWindow: 2,
      standbyTarget: 1,
    },
    ...overrides,
  };
}

test('calculates an explainable theoretical train-equivalent requirement', () => {
  const result = planDemandToInduction(request());
  assert.equal(result.status, 'READY');
  assert.equal(result.effectivePassengerCapacityPerTrainPerWindow, 1600);
  assert.equal(result.requiredTrainEquivalents, 2);
  assert.equal(result.eligibleDeploymentTrainIds.length, 4);
  assert.equal(result.eligibleStandbyTrainIds.length, 4);
  assert.equal(result.deploymentShortage, 0);
  assert.ok(result.explanation.some((line) => line.includes('ceil(1601')));
});

test('blocks station, route, and system flow counts instead of treating entries as onboard load', () => {
  const incompatibleInputs = [
    { demandMeasure: 'HOURLY_STATION_ENTRIES' as const, demandScope: { type: 'STATION' as const, id: 'station-a' } },
    { demandMeasure: 'HOURLY_ROUTE_ENTRIES' as const, demandScope: { type: 'ROUTE' as const, id: 'route-a' } },
    { demandMeasure: 'HOURLY_SYSTEM_ENTRIES' as const, demandScope: { type: 'SYSTEM' as const } },
    { demandMeasure: 'UNKNOWN' as const, demandScope: { type: 'SYSTEM' as const } },
  ];

  for (const input of incompatibleInputs) {
    const result = planDemandToInduction(request(input));
    assert.equal(result.status, 'BLOCKED', input.demandMeasure);
    assert.equal(result.effectivePassengerCapacityPerTrainPerWindow, null);
    assert.equal(result.requiredTrainEquivalents, null);
    assert.ok(result.constraintViolations.some((message) => message.includes('not directly comparable')));
    assert.ok(result.warnings.some((message) => message.includes('No train-equivalent estimate')));
  }
  const stationResult = planDemandToInduction(request(incompatibleInputs[0]));
  assert.ok(stationResult.warnings.some((message) => message.includes('one station')));
});

test('missing runtime demand measure is blocked rather than inferred', () => {
  const input = request() as unknown as Record<string, unknown>;
  delete input.demandMeasure;
  const result = planDemandToInduction(input as unknown as DemandToInductionPlanningRequest);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.requiredTrainEquivalents, null);
  assert.ok(result.constraintViolations.some((message) => message.includes('not directly comparable')));
});

test('request measure cannot override explicitly incompatible forecast measure metadata', () => {
  const result = planDemandToInduction(request({
    forecast: { ...makeForecast(1601), demandMeasure: 'HOURLY_STATION_ENTRIES' },
    demandMeasure: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW',
  }));
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.requiredTrainEquivalents, null);
  assert.ok(result.constraintViolations.some((message) => message.includes('HOURLY_STATION_ENTRIES')));
});

test('zero comparable demand needs zero deployment trains but keeps standby policy explicit', () => {
  const result = planDemandToInduction(request({ forecast: makeForecast(0) }));
  assert.equal(result.status, 'READY');
  assert.equal(result.requiredTrainEquivalents, 0);
  assert.equal(result.requiredStandbyTrains, 1);
  assert.equal(result.standbyShortage, 0);
});

test('reports insufficient deployment and standby fleet without assigning trains', () => {
  const result = planDemandToInduction(request({
    forecast: makeForecast(5000),
    fleet: makeFleet(2),
    assumptions: {
      nominalPassengerCapacityPerTrain: 1000,
      targetLoadFactor: 0.8,
      serviceCyclesPerTrainPerWindow: 1,
      standbyTarget: 2,
    },
  }));
  assert.equal(result.status, 'SHORTAGE');
  assert.equal(result.requiredTrainEquivalents, 7);
  assert.equal(result.deploymentShortage, 5);
  assert.equal(result.standbyShortage, 2);
  assert.equal('deployedTrainIds' in result, false);
});

test('reuses existing train eligibility rules and exposes ineligible trains', () => {
  const fleet = makeFleet(2).map((train, index) => index === 0
    ? { ...train, operationalStatus: 'MAINTENANCE' as const, maintenanceStatus: 'IN_PROGRESS' as const }
    : train);
  const result = planDemandToInduction(request({ fleet }));
  assert.deepEqual(result.eligibleDeploymentTrainIds, ['T-002']);
  assert.equal(result.eligibilityResults.find((item) => item.trainId === 'T-001')?.eligibleForDeployment, false);
});

test('does not fabricate a quota for invalid forecast counts', () => {
  const result = planDemandToInduction(request({ forecast: makeForecast(Number.NaN) }));
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.requiredTrainEquivalents, null);
  assert.ok(result.constraintViolations.some((message) => message.includes('finite, non-negative')));
});

test('reports a missing forecast as blocked and leaves the quota unavailable', () => {
  const result = planDemandToInduction(request({ forecast: null }));
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.demand.predictedPassengerCount, null);
  assert.equal(result.requiredTrainEquivalents, null);
  assert.ok(result.constraintViolations.some((message) => message.includes('forecast is required')));
});

test('validates prototype capacity and service assumptions', () => {
  assert.throws(() => planDemandToInduction(request({ assumptions: {
    nominalPassengerCapacityPerTrain: 0,
    targetLoadFactor: 0.8,
    serviceCyclesPerTrainPerWindow: 1,
    standbyTarget: 1,
  } })), /Nominal passenger capacity/);
  assert.throws(() => planDemandToInduction(request({ assumptions: {
    nominalPassengerCapacityPerTrain: 1000,
    targetLoadFactor: 1.1,
    serviceCyclesPerTrainPerWindow: 1,
    standbyTarget: 1,
  } })), /Target load factor/);
  assert.throws(() => planDemandToInduction(request({ assumptions: {
    nominalPassengerCapacityPerTrain: 1000,
    targetLoadFactor: 0.8,
    serviceCyclesPerTrainPerWindow: 1,
    standbyTarget: -1,
  } })), /Standby target/);
});

test('identical input produces deterministic planning results', () => {
  const input = request();
  assert.deepEqual(planDemandToInduction(input), planDemandToInduction(input));
});
