import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DEPOT, DEMO_OPERATING_DATE, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { runPlanningCoordinator } from './planningCoordinator';
import { createMappoDecisionPlan, createMappoDemandCycle, type MappoInferenceResult } from './mappoInferenceApi';
import { calculatePlanningSummary } from './planningSummary';
import { createGeneratedScheduleVersion } from './scheduleLifecycle';

test('MAPPO proposal conversion preserves eligibility evidence and uses actual simulator selections', () => {
  const coordinated = runPlanningCoordinator({
    snapshotId: 'mappo-plan-test', fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE',
  });
  const base = coordinated.plan;
  const result = {
    status: 'COMPLETED', algorithm: 'MAPPO', simulated: true, operationalValidation: false,
    xgboostUsed: false,
    checkpoint: { runId: 'checkpoint-test', episode: 1, environmentVersion: '1.3.0', policyContractVersion: 'mappo-policy-v4', sha256: 'sha256-test' },
    demandIntegration: {
      sourceDatasetId: 'DATASET_03', sourceFile: 'synthetic_od_demand.csv', sourceSha256: 'a'.repeat(64),
      routeSectionsSha256: 'b'.repeat(64), provenance: 'SYNTHETIC', measurement: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW',
      sourceMeasure: 'OD_JOURNEYS_SIMULATED', selectedOperatingDate: DEMO_OPERATING_DATE, selectedHour: 8,
      matchingSyntheticDayCount: 100, peakConcurrentSyntheticPassengerCount: 500, peakRouteId: 'MMTS-R1',
      peakSectionId: 'MMTS-R1-S1', peakSectionMeanPassengerCount: 499.4, routeSectionLoads: [],
      aggregationMethod: 'OD journeys to sections then peak section', assumption: 'Synthetic demonstration only.',
      sourceRows: 10, operationalValidation: false,
    },
    serviceAction: 'KEEP_REQUIREMENT', fleetActions: [], reward: null, excludedMaintenanceTrainIds: ['T-111'], eligibilityViolations: 0,
    completedStep: {
      environmentVersion: '1.3.0', simulationId: 'sim-test', periodIndex: 0,
      operatingPeriod: base.operatingPeriod!, scenario: 'BASELINE', demandSource: 'synthetic:test',
      demandMeasure: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW', demandProvenance: 'SYNTHETIC', demandQualityStatus: 'NOT_APPLICABLE',
      serviceRequest: {} as MappoInferenceResult['completedStep']['serviceRequest'], fleetFeasibilityResponse: {} as MappoInferenceResult['completedStep']['fleetFeasibilityResponse'],
      forecastedDemand: 500, demandShortfall: 0, demandCoverageRatio: 1, baselineRequiredDeploymentTrainCount: 1,
      requestedDeploymentTrainCount: 1, actualDeploymentTrainCount: 1, deploymentShortage: 0, baselineDeploymentShortage: 0,
      requestedStandbyCount: 1, actualStandbyCount: 1, standbyShortage: 0, deployedTrainIds: ['T-103'], standbyTrainIds: ['T-106'],
      eligibleDeploymentCandidateIds: ['T-103', 'T-106'], eligibleStandbyCandidateIds: ['T-103', 'T-106'],
      eligibilityResults: base.eligibilityResults!, selectedTrainWithEligibilityWarningsCount: 0, selectedTrainCount: 2,
      maintenanceTrainIds: ['T-111'], unassignedTrainIds: INITIAL_DEMO_FLEET.map((train) => train.trainId).filter((trainId) => !['T-103', 'T-106', 'T-111'].includes(trainId)), effectivePassengerCapacityPerTrain: 850,
      requestWasClamped: false, fleetConditionsChanged: false,
      deterministicBaseline: { requiredDeploymentTrainCount: 1, deployedTrainIds: ['T-101'], standbyTrainIds: ['T-103'], deploymentShortage: 0, standbyShortage: 0 }, simulated: true,
    },
  } satisfies MappoInferenceResult;
  const plan = createMappoDecisionPlan(base, result);
  const cycle = createMappoDemandCycle(coordinated.activeCycle, result);
  assert.deepEqual(plan.deployedTrainIds, ['T-103']);
  assert.deepEqual(plan.standbyTrainIds, ['T-106']);
  assert.deepEqual(plan.maintenanceTrainIds, ['T-111']);
  assert.deepEqual(plan.eligibilityResults, base.eligibilityResults);
  assert.match(plan.rationale['T-103'] ?? '', /MAPPO/);
  assert.match(plan.rationale['T-111'] ?? '', /critical maintenance/i);
  assert.equal(plan.allocationShortage?.status, 'FEASIBLE');
  assert.equal(cycle.requiredTrains, plan.requiredTrains);
  assert.equal(calculatePlanningSummary(INITIAL_DEMO_FLEET, coordinated.demandCycles, cycle, plan, DEFAULT_DEPOT).hasConsistentSnapshot, true);
  const schedule = createGeneratedScheduleVersion(
    'mappo-schedule-test', plan.depotId, plan,
    { actorId: 'demo-reviewer', actorLabel: 'Demo reviewer' },
    'mappo-schedule-version-test', '2026-12-01T00:00:00.000Z',
  );
  assert.deepEqual(schedule.plan.deployedTrainIds, ['T-103']);
  assert.deepEqual(schedule.plan.standbyTrainIds, ['T-106']);
});
