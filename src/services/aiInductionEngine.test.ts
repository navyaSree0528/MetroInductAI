import assert from 'node:assert/strict';
import test from 'node:test';
import type { DemandForecaster, TrainSet } from '../types';
import {
  DEFAULT_DEPOT,
  DEMO_OPERATING_DATE,
  executeInductionPlanning,
  generate24HourCycles,
  INITIAL_DEMO_FLEET,
} from './aiInductionEngine';
import { getFleetDataStatus } from './fleetDataStatus';
import { syntheticBaselineForecaster } from './demandForecastService';

function makeEligibleFleet(source: TrainSet[] = INITIAL_DEMO_FLEET): TrainSet[] {
  return source.map((train, index) => ({
    ...train,
    mileage: 20000 + index * 1000,
    mileageLimitKm: 50000,
    operationalStatus: 'AVAILABLE',
    maintenanceStatus: 'OK',
    maintenanceDueDate: '2027-01-01T00:00:00.000Z',
    cleaningStatus: 'CLEAN',
    lastCleaningDate: '2026-11-30T20:00:00.000Z',
    fitnessCertificate: {
      certificateId: `TEST-CERT-${train.trainId}`,
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2027-01-01T00:00:00.000Z',
    },
    operationalReadiness: true,
    currentAssignment: null,
    activeRestrictions: [],
    standbyEligible: true,
  }));
}

function allocation(fleet: TrainSet[], hour = 12) {
  return executeInductionPlanning(fleet, hour, DEFAULT_DEPOT, { operatingDate: DEMO_OPERATING_DATE });
}

test('initial fleet records are explicitly synthetic and unverified', () => {
  assert.equal(getFleetDataStatus(INITIAL_DEMO_FLEET), 'DEMO');
  assert.ok(INITIAL_DEMO_FLEET.every((train) =>
    train.dataProvenance === 'SYNTHETIC_DEMO' && train.verificationStatus === 'UNVERIFIED'
  ));
});

test('all-eligible demo fleet satisfies deployment and standby targets when feasible', () => {
  const plan = allocation(makeEligibleFleet());
  assert.equal(plan.allocationShortage?.status, 'FEASIBLE');
  assert.equal(plan.deployedTrainIds.length, plan.requiredTrains);
  assert.equal(plan.standbyTrainIds.length, DEFAULT_DEPOT.minStandbyBuffer);
  assert.equal(plan.unassignedTrainIds?.length, INITIAL_DEMO_FLEET.length - plan.requiredTrains - DEFAULT_DEPOT.minStandbyBuffer);
  assert.equal(plan.eligibilityResults?.every((result) => result.eligibleForDeployment && result.eligibleForStandby), true);
});

test('mixed synthetic demo fleet excludes unsafe trains and exposes their reasons', () => {
  const plan = allocation(INITIAL_DEMO_FLEET, 8);
  const byId = new Map(plan.eligibilityResults?.map((result) => [result.trainId, result]));
  assert.equal(byId.get('T-102')?.eligibleForDeployment, false);
  assert.equal(byId.get('T-108')?.eligibleForStandby, false);
  assert.equal(byId.get('T-110')?.eligibleForDeployment, false);
  assert.equal(byId.get('T-104')?.eligibleForDeployment, false);
  assert.equal(byId.get('T-109')?.eligibleForDeployment, false);
  assert.ok(byId.get('T-102')?.rejectionReasons.some((reason) => reason.code === 'UNDER_MAINTENANCE' || reason.code === 'MAINTENANCE_DUE'));
  assert.ok(byId.get('T-108')?.rejectionReasons.some((reason) => reason.code === 'CERTIFICATE_EXPIRED'));
  assert.ok(byId.get('T-110')?.rejectionReasons.some((reason) => reason.code === 'MILEAGE_LIMIT_EXCEEDED'));
  assert.ok(byId.get('T-104')?.rejectionReasons.some((reason) => reason.code === 'CLEANING_REQUIRED'));
  assert.ok(byId.get('T-109')?.rejectionReasons.some((reason) => reason.code === 'UNAVAILABLE'));
});

test('maintenance trains are never deployed or assigned standby', () => {
  const plan = allocation(makeEligibleFleet().map((train, index) => index === 0
    ? { ...train, operationalStatus: 'MAINTENANCE', maintenanceStatus: 'IN_PROGRESS' }
    : train));
  assert.ok(!plan.deployedTrainIds.includes(INITIAL_DEMO_FLEET[0].trainId));
  assert.ok(!plan.standbyTrainIds.includes(INITIAL_DEMO_FLEET[0].trainId));
  assert.ok(plan.maintenanceTrainIds.includes(INITIAL_DEMO_FLEET[0].trainId));
});

test('expired certificates are excluded from deployment and standby', () => {
  const fleet = makeEligibleFleet().map((train, index) => index === 0
    ? { ...train, fitnessCertificate: { ...train.fitnessCertificate!, status: 'EXPIRED' as const } }
    : train);
  const plan = allocation(fleet);
  assert.ok(!plan.deployedTrainIds.includes(fleet[0].trainId));
  assert.ok(!plan.standbyTrainIds.includes(fleet[0].trainId));
});

test('mileage-limit trains are excluded from deployment and standby', () => {
  const fleet = makeEligibleFleet().map((train, index) => index === 0 ? { ...train, mileage: 50001 } : train);
  const plan = allocation(fleet);
  assert.ok(!plan.deployedTrainIds.includes(fleet[0].trainId));
  assert.ok(!plan.standbyTrainIds.includes(fleet[0].trainId));
});

test('dirty trains are excluded from deployment and standby', () => {
  const fleet = makeEligibleFleet().map((train, index) => index === 0 ? { ...train, cleaningStatus: 'DIRTY' as const } : train);
  const plan = allocation(fleet);
  assert.ok(!plan.deployedTrainIds.includes(fleet[0].trainId));
  assert.ok(!plan.standbyTrainIds.includes(fleet[0].trainId));
});

test('unavailable trains are excluded from deployment and standby', () => {
  const fleet = makeEligibleFleet().map((train, index) => index === 0 ? { ...train, operationalStatus: 'UNAVAILABLE' as const } : train);
  const plan = allocation(fleet);
  assert.ok(!plan.deployedTrainIds.includes(fleet[0].trainId));
  assert.ok(!plan.standbyTrainIds.includes(fleet[0].trainId));
});

test('ineligible trains never appear in either allocation list', () => {
  const plan = allocation(INITIAL_DEMO_FLEET, 8);
  const ineligibleIds = plan.eligibilityResults?.filter((result) => !result.eligibleForDeployment).map((result) => result.trainId) ?? [];
  for (const trainId of ineligibleIds) {
    assert.ok(!plan.deployedTrainIds.includes(trainId), `${trainId} must not be deployed`);
    assert.ok(!plan.standbyTrainIds.includes(trainId), `${trainId} must not be standby`);
  }
});

test('a demo assignment blocks its overlapping hour but not the adjacent hour', () => {
  const atEight = allocation(INITIAL_DEMO_FLEET, 8);
  const atNine = allocation(INITIAL_DEMO_FLEET, 9);
  const resultAtEight = atEight.eligibilityResults?.find((result) => result.trainId === 'T-112');
  const resultAtNine = atNine.eligibilityResults?.find((result) => result.trainId === 'T-112');
  assert.equal(resultAtEight?.eligibleForDeployment, false);
  assert.ok(resultAtEight?.rejectionReasons.some((reason) => reason.code === 'CONFLICTING_SCHEDULE_ASSIGNMENT'));
  assert.equal(resultAtNine?.eligibleForDeployment, true);
});

test('deployment quota is met when enough eligible trains exist', () => {
  const plan = allocation(makeEligibleFleet());
  assert.equal(plan.deployedTrainIds.length, plan.requiredTrains);
  assert.equal(plan.allocationShortage?.missingDeploymentTrains, 0);
});

test('shortage is explicit when eligible fleet cannot meet demand', () => {
  const plan = allocation(makeEligibleFleet().slice(0, 2), 8);
  assert.equal(plan.deployedTrainIds.length, 2);
  assert.ok((plan.allocationShortage?.missingDeploymentTrains ?? 0) > 0);
  assert.equal(plan.allocationShortage?.status, 'SHORTAGE');
});

test('identical input data produces identical allocations and reasons', () => {
  const fleet = makeEligibleFleet();
  const first = allocation(fleet);
  const second = allocation(fleet);
  assert.deepEqual(first.deployedTrainIds, second.deployedTrainIds);
  assert.deepEqual(first.standbyTrainIds, second.standbyTrainIds);
  assert.deepEqual(first.maintenanceTrainIds, second.maintenanceTrainIds);
  assert.deepEqual(first.unassignedTrainIds, second.unassignedTrainIds);
  assert.deepEqual(first.eligibilityResults, second.eligibilityResults);
});

test('allocator uses the exact forecast cycle supplied by the demand view', () => {
  const demandCycles = generate24HourCycles(INITIAL_DEMO_FLEET, DEFAULT_DEPOT, {
    operatingDate: DEMO_OPERATING_DATE,
    scenario: 'SURGE',
  });
  const plan = executeInductionPlanning(INITIAL_DEMO_FLEET, 8, DEFAULT_DEPOT, {
    operatingDate: DEMO_OPERATING_DATE,
    demandCycles,
  });
  assert.deepEqual(plan.demandForecast, demandCycles[8].demandForecast);
  assert.deepEqual(plan.trainRequirement, demandCycles[8].trainRequirement);
  assert.equal(plan.predictedDemand, demandCycles[8].predictedDemand);
  assert.equal(plan.requiredTrains, demandCycles[8].requiredTrains);
});

test('23:00 look-ahead forecasts midnight on the next operating date', () => {
  const forecaster: DemandForecaster = {
    method: 'SYNTHETIC_BASELINE',
    forecast: (request) => ({
      ...syntheticBaselineForecaster.forecast(request),
      predictedDemand: request.operatingPeriod.operatingDate === '2026-12-02' ? 2_550 : 0,
    }),
  };
  const plan = executeInductionPlanning(makeEligibleFleet().slice(0, 1), 23, DEFAULT_DEPOT, {
    operatingDate: '2026-12-01',
    forecaster,
  });

  assert.equal(plan.operatingPeriod?.operatingDate, '2026-12-01');
  assert.equal(plan.requiredTrains, 0);
  assert.equal(plan.standbyTrainIds.length, 1);
  assert.equal(plan.lookaheadProjectedDeficit, 2);
});

test('incompatible station forecast cannot produce induction cycles or an allocation', () => {
  const stationEntryForecaster: DemandForecaster = {
    method: 'HISTORICAL_BASELINE',
    forecast: (request) => ({
      ...syntheticBaselineForecaster.forecast(request),
      method: 'HISTORICAL_BASELINE',
      dataProvenance: 'HISTORICAL',
      demandMeasure: 'HOURLY_STATION_ENTRIES',
    }),
  };

  assert.throws(
    () => executeInductionPlanning(makeEligibleFleet(), 8, DEFAULT_DEPOT, {
      operatingDate: DEMO_OPERATING_DATE,
      forecaster: stationEntryForecaster,
    }),
    /HOURLY_STATION_ENTRIES.*No train requirement was calculated/
  );
});

test('compatible mileage-first ordering uses train ID to break equal-mileage ties', () => {
  const fleet = makeEligibleFleet().map((train) => ({ ...train, mileage: 25000 }));
  const plan = allocation(fleet);
  const expected = [...fleet].sort((a, b) => a.trainId.localeCompare(b.trainId))
    .slice(0, plan.requiredTrains)
    .map((train) => train.trainId);
  assert.deepEqual(plan.deployedTrainIds, expected);
});
