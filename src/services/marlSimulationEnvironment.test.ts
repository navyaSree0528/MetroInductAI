import assert from 'node:assert/strict';
import test from 'node:test';
import type { SimulationRewardWeights } from './marlSimulationEnvironment';
import {
  calculateSimulationReward,
  DeterministicMarlSimulationEnvironment,
  MARL_SIMULATION_HORIZON_HOURS,
  validateSimulationRewardWeights,
} from './marlSimulationEnvironment';
import { DEFAULT_DEPOT, DEMO_OPERATING_DATE, INITIAL_DEMO_FLEET, getDemoOperatingPeriod } from './aiInductionEngine';
import type { TrainSet } from '../types';

function createEnvironment(fleetSnapshot: readonly TrainSet[] = INITIAL_DEMO_FLEET, hour = 8) {
  const environment = new DeterministicMarlSimulationEnvironment();
  const result = environment.reset({
    scenario: 'BASELINE',
    fleetSnapshot,
    fleetSource: 'SYNTHETIC_DEMO',
    operatingPeriod: getDemoOperatingPeriod(hour, DEMO_OPERATING_DATE),
    randomSeed: 73,
  });
  return { environment, result };
}

function finishCurrentPeriod(environment: DeterministicMarlSimulationEnvironment) {
  let result = environment.step({ type: 'SERVICE', action: 'KEEP_REQUIREMENT' });
  while (!result.completedStep && !result.terminated) {
    const observation = result.fleetObservation;
    assert.ok(observation);
    const target = observation.phase === 'DEPLOYMENT'
      ? observation.requestedDeploymentTrainCount
      : observation.requestedStandbyCount;
    const selected = observation.phase === 'DEPLOYMENT'
      ? observation.selectedDeploymentTrainIds.length
      : observation.selectedStandbyTrainIds.length;
    const trainId = selected < target ? observation.legalTrainIds[0] ?? null : null;
    result = environment.step({ type: 'FLEET_SELECT', phase: observation.phase, trainId });
  }
  assert.ok(result.completedStep);
  return result;
}

const rewardWeights: SimulationRewardWeights = {
  version: 'marl-reward-v2',
  service: { demandCoverage: 0.35, deploymentShortageAvoidance: 0.25, standbyShortageAvoidance: 0.1,
    requestEfficiency: 0.2, periodToPeriodStability: 0.1 },
  fleet: {
    deploymentFulfillment: 0.4, standbyFulfillment: 0.2,
    eligibilityWarningAvoidance: 0.2, lowerMileageSelectionPreference: 0.2,
  },
  shared: { demandCoverage: 0.3, deploymentFulfillment: 0.2, standbyFulfillment: 0.1, requestEfficiency: 0.15,
    eligibilityWarningAvoidance: 0.15, lowerMileageSelectionPreference: 0.1 },
  creditAssignment: { version: 'marl-credit-v1', serviceSharedRewardWeight: 0.5, fleetSharedRewardWeight: 0.5,
    marginalContributionWeight: 0.2 },
};

test('reset is deterministic, offline, records seed and leaves the source fleet unchanged', () => {
  const source = structuredClone(INITIAL_DEMO_FLEET);
  const first = createEnvironment(source);
  const second = createEnvironment(source);
  assert.equal(first.result.state.environmentVersion, '1.3.0');
  assert.equal(first.result.state.randomSeed, 73);
  assert.equal(first.result.state.randomnessUsed, false);
  assert.equal(first.result.state.fleetSource, 'SYNTHETIC_DEMO');
  assert.deepEqual(first.result, second.result);
  assert.deepEqual(source, INITIAL_DEMO_FLEET);
  assert.ok(first.result.serviceObservation);
  assert.equal(first.result.serviceObservation.demand.provenance, 'SYNTHETIC');
  assert.equal(first.result.serviceObservation.demand.demandMeasure, 'PASSENGERS_PER_TRAIN_LOAD_WINDOW');
  assert.equal(first.result.serviceObservation.totalFleetCount, source.length);
});

test('Service actions retain the existing requirement and are bounded by depot capacity', () => {
  const environment = new DeterministicMarlSimulationEnvironment({ ...DEFAULT_DEPOT, totalCapacity: 4 });
  const reset = environment.reset({
    scenario: 'BASELINE', fleetSnapshot: INITIAL_DEMO_FLEET, fleetSource: 'SYNTHETIC_DEMO',
    operatingPeriod: getDemoOperatingPeriod(8, DEMO_OPERATING_DATE), randomSeed: 1,
  });
  const observation = reset.serviceObservation;
  assert.ok(observation);
  const response = environment.step({ type: 'SERVICE', action: 'REQUEST_ONE_MORE' });
  assert.equal(response.fleetObservation?.requestedDeploymentTrainCount, 4);
  assert.equal(response.fleetObservation?.serviceRequest.result?.requestedDeploymentTrainCount, 4);
  assert.equal(response.fleetObservation?.feasibilityResponse.result?.requestMessageId,
    response.fleetObservation?.serviceRequest.messageId);
  assert.equal(response.state.currentBaselineRequirement?.requiredDeploymentTrains, observation.baselineRequirement.requiredDeploymentTrains);
  assert.equal(response.state.currentRequestedDeploymentTrainCount, 4);
  assert.equal(response.state.completedSteps.length, 0);
});

test('Fleet action masks exclude ineligible trains and selection rejects invalid or duplicate IDs', () => {
  const { environment, result } = createEnvironment();
  assert.ok(result.serviceObservation);
  const fleetResult = environment.step({ type: 'SERVICE', action: 'KEEP_REQUIREMENT' });
  const observation = fleetResult.fleetObservation;
  assert.ok(observation);
  for (const trainId of ['T-102', 'T-104', 'T-108', 'T-109', 'T-110', 'T-111', 'T-112']) {
    assert.ok(!observation.legalTrainIds.includes(trainId), `${trainId} must be masked`);
  }
  assert.throws(() => environment.step({ type: 'FLEET_SELECT', phase: 'DEPLOYMENT', trainId: 'T-109' }), /not legal/);
  const first = observation.legalTrainIds[0];
  assert.ok(first);
  const selected = environment.step({ type: 'FLEET_SELECT', phase: 'DEPLOYMENT', trainId: first });
  assert.ok(!selected.fleetObservation?.legalTrainIds.includes(first));
  assert.throws(() => environment.step({ type: 'FLEET_SELECT', phase: 'DEPLOYMENT', trainId: first }), /not legal/);
});

test('Fleet observation exposes complete candidate context while retaining a legal-only action mask', () => {
  const { environment } = createEnvironment();
  const response = environment.step({ type: 'SERVICE', action: 'KEEP_REQUIREMENT' });
  const observation = response.fleetObservation;
  assert.ok(observation);
  assert.equal(observation.candidates.length, INITIAL_DEMO_FLEET.length);
  assert.ok(observation.candidates.some((candidate) => !candidate.eligibleForDeployment));
  assert.ok(observation.legalTrainIds.every((trainId) => observation.candidates.some((candidate) => candidate.trainId === trainId)));
  assert.ok(observation.candidates.every((candidate) => candidate.eligibilityReasonCodes.length >= 0));
});

test('a completed hour reconciles requirements and shortages and exposes the deterministic baseline', () => {
  const { environment } = createEnvironment();
  const { completedStep, state } = finishCurrentPeriod(environment);
  assert.ok(completedStep);
  assert.equal(completedStep.periodIndex, 0);
  assert.equal(completedStep.baselineRequiredDeploymentTrainCount, completedStep.deterministicBaseline.requiredDeploymentTrainCount);
  assert.equal(completedStep.deploymentShortage,
    Math.max(0, completedStep.requestedDeploymentTrainCount - completedStep.actualDeploymentTrainCount));
  assert.equal(completedStep.baselineDeploymentShortage,
    Math.max(0, completedStep.baselineRequiredDeploymentTrainCount - completedStep.actualDeploymentTrainCount));
  assert.equal(completedStep.standbyShortage,
    Math.max(0, completedStep.requestedStandbyCount - completedStep.actualStandbyCount));
  assert.equal(completedStep.demandShortfall,
    Math.max(0, (completedStep.forecastedDemand ?? 0)
      - completedStep.actualDeploymentTrainCount * completedStep.effectivePassengerCapacityPerTrain));
  assert.equal(completedStep.fleetConditionsChanged, false);
  assert.equal(state.phase, 'SERVICE');
  assert.equal(state.periodIndex, 1);
  assert.equal(state.currentOperatingPeriod.hour, 9);
  assert.deepEqual(state.previousAssignments?.deployedTrainIds, completedStep.deployedTrainIds);
});

test('the episode advances across midnight and terminates exactly after 24 hourly steps', () => {
  const { environment } = createEnvironment(INITIAL_DEMO_FLEET, 23);
  let next = finishCurrentPeriod(environment);
  assert.equal(next.state.currentOperatingPeriod.hour, 0);
  assert.equal(next.state.currentOperatingPeriod.operatingDate, '2026-12-02');
  for (let index = 1; index < MARL_SIMULATION_HORIZON_HOURS; index += 1) {
    next = finishCurrentPeriod(environment);
  }
  assert.equal(next.state.completedSteps.length, MARL_SIMULATION_HORIZON_HOURS);
  assert.equal(next.terminated, true);
  assert.equal(next.state.phase, 'TERMINATED');
  assert.throws(() => environment.step({ type: 'SERVICE', action: 'KEEP_REQUIREMENT' }), /terminated/);
});

test('invalid reset inputs and out-of-order actions fail without advancing the episode', () => {
  const environment = new DeterministicMarlSimulationEnvironment();
  assert.throws(() => environment.reset({
    scenario: 'BASELINE', fleetSnapshot: INITIAL_DEMO_FLEET, fleetSource: 'SYNTHETIC_DEMO',
    operatingPeriod: { ...getDemoOperatingPeriod(8), end: getDemoOperatingPeriod(8).start }, randomSeed: 1,
  }), /one-hour/);
  assert.throws(() => environment.reset({
    scenario: 'BASELINE', fleetSnapshot: INITIAL_DEMO_FLEET, fleetSource: 'SYNTHETIC_DEMO',
    operatingPeriod: getDemoOperatingPeriod(8), randomSeed: -1,
  }), /unsigned 32-bit/);
  const duplicateFleet = [INITIAL_DEMO_FLEET[0], { ...INITIAL_DEMO_FLEET[1], trainId: INITIAL_DEMO_FLEET[0].trainId }];
  assert.throws(() => environment.reset({
    scenario: 'BASELINE', fleetSnapshot: duplicateFleet, fleetSource: 'SYNTHETIC_DEMO',
    operatingPeriod: getDemoOperatingPeriod(8), randomSeed: 1,
  }), /duplicate|unique/i);
  const reset = environment.reset({
    scenario: 'BASELINE', fleetSnapshot: INITIAL_DEMO_FLEET, fleetSource: 'SYNTHETIC_DEMO',
    operatingPeriod: getDemoOperatingPeriod(8), randomSeed: 1,
  });
  const before = reset.state;
  assert.throws(() => environment.step({ type: 'FLEET_SELECT', phase: 'DEPLOYMENT', trainId: 'T-101' }), /Service action must precede/);
  assert.deepEqual(environment.getState(), before);
  assert.throws(() => environment.step({ type: 'SERVICE', action: 'invalid' as never }), /Unsupported Service action/);
  assert.deepEqual(environment.getState(), before);
});

test('synthetic OD demand override becomes the period train-load-window demand without summing route sections', () => {
  const period = getDemoOperatingPeriod(8, DEMO_OPERATING_DATE);
  const environment = new DeterministicMarlSimulationEnvironment();
  const reset = environment.reset({
    scenario: 'BASELINE', fleetSnapshot: INITIAL_DEMO_FLEET, fleetSource: 'SYNTHETIC_DEMO',
    operatingPeriod: period, randomSeed: 1,
    demandOverride: {
      datasetId: 'DATASET_03', sourceReference: 'DATASET_03:profile', sourceSha256: 'a'.repeat(64),
      operatingDate: period.operatingDate!, hour: period.hour!, predictedPassengersPerTrainLoadWindow: 247,
      peakRouteId: 'MMTS-R1', peakSectionId: 'SEC-1',
      aggregationMethod: 'peak section, not route-summed', assumption: 'synthetic demonstration only',
    },
  });
  assert.equal(reset.serviceObservation?.demand.predictedDemand, 247);
  assert.equal(reset.serviceObservation?.demand.demandMeasure, 'PASSENGERS_PER_TRAIN_LOAD_WINDOW');
  assert.equal(reset.serviceObservation?.demand.provenance, 'SYNTHETIC');
  assert.equal(reset.serviceObservation?.baselineRequirement.predictedDemand, 247);

  assert.throws(() => environment.reset({
    scenario: 'BASELINE', fleetSnapshot: INITIAL_DEMO_FLEET, fleetSource: 'SYNTHETIC_DEMO',
    operatingPeriod: period, randomSeed: 1,
    demandOverride: {
      datasetId: 'DATASET_03', sourceReference: 'DATASET_03:profile', sourceSha256: 'a'.repeat(64),
      operatingDate: '2024-01-01', hour: 9, predictedPassengersPerTrainLoadWindow: 247,
      peakRouteId: 'MMTS-R1', peakSectionId: 'SEC-1',
      aggregationMethod: 'peak section', assumption: 'synthetic demonstration only',
    },
  }), /must match the selected period/);
});

test('reward foundation keeps demand shortage separate from train-count shortage', () => {
  const { environment } = createEnvironment();
  const { completedStep } = finishCurrentPeriod(environment);
  assert.ok(completedStep);
  const reward = calculateSimulationReward(completedStep, null, INITIAL_DEMO_FLEET, DEFAULT_DEPOT.totalCapacity, rewardWeights);
  assert.equal(reward.rewardVersion, 'marl-reward-v2');
  assert.equal(reward.components.service.demandCoverage, completedStep.demandCoverageRatio);
  assert.equal(reward.components.service.deploymentShortageAvoidance,
    completedStep.requestedDeploymentTrainCount === 0 ? 1
      : 1 - Math.min(1, completedStep.deploymentShortage / completedStep.requestedDeploymentTrainCount));
  assert.equal(reward.components.fleet.deploymentFulfillment,
    Math.min(1, completedStep.actualDeploymentTrainCount / completedStep.requestedDeploymentTrainCount));
  assert.equal('scheduleFeasibility' in reward.components.shared, false);
  assert.equal(reward.components.service.standbyShortageAvoidance,
    completedStep.requestedStandbyCount === 0 ? 1
      : 1 - Math.min(1, completedStep.standbyShortage / completedStep.requestedStandbyCount));
  assert.equal(reward.components.service.requestEfficiency, 1);
  assert.equal(reward.components.shared.requestEfficiency, 1);
  assert.ok(Math.abs(Object.values(reward.weightedContributions.shared).reduce<number>((sum, value) => sum + (value ?? 0), 0)
    - (reward.sharedReward ?? 0)) < 1e-12);
  assert.ok(reward.serviceReward !== null);
  assert.ok(reward.fleetReward !== null);
  assert.ok(reward.sharedReward !== null);

  const incompatible = calculateSimulationReward({ ...completedStep, demandMeasure: 'HOURLY_STATION_ENTRIES' }, null,
    INITIAL_DEMO_FLEET, DEFAULT_DEPOT.totalCapacity, rewardWeights);
  assert.equal(incompatible.components.service.demandCoverage, null);
  assert.ok(incompatible.sharedReward !== null);
  assert.equal(incompatible.effectiveWeights.shared.demandCoverage, 0);
});

test('reward components respond to passenger shortfall, deployment and standby shortages, and excess requests', () => {
  const { environment } = createEnvironment();
  const { completedStep } = finishCurrentPeriod(environment);
  assert.ok(completedStep);
  const baseline = calculateSimulationReward(completedStep, null, INITIAL_DEMO_FLEET, DEFAULT_DEPOT.totalCapacity, rewardWeights);
  const degradedStep = {
    ...completedStep,
    demandCoverageRatio: 0.5,
    demandShortfall: 500,
    baselineRequiredDeploymentTrainCount: 2,
    requestedDeploymentTrainCount: 4,
    actualDeploymentTrainCount: 2,
    deploymentShortage: 2,
    requestedStandbyCount: 2,
    actualStandbyCount: 1,
    standbyShortage: 1,
  };
  const degraded = calculateSimulationReward(degradedStep, null, INITIAL_DEMO_FLEET, DEFAULT_DEPOT.totalCapacity, rewardWeights);
  assert.equal(degraded.components.service.demandCoverage, 0.5);
  assert.equal(degraded.components.service.deploymentShortageAvoidance, 0.5);
  assert.equal(degraded.components.service.standbyShortageAvoidance, 0.5);
  assert.equal(degraded.components.service.requestEfficiency, 0);
  assert.ok((degraded.serviceReward ?? 1) < (baseline.serviceReward ?? 0));
  assert.ok((degraded.sharedReward ?? 1) < (baseline.sharedReward ?? 0));
});

test('reward attribution is a stable leave-one-selected-train-out difference with deployment and standby identity', () => {
  const { environment } = createEnvironment();
  const { completedStep } = finishCurrentPeriod(environment);
  assert.ok(completedStep);
  const before = structuredClone(completedStep);
  const reward = calculateSimulationReward(completedStep, null, INITIAL_DEMO_FLEET,
    DEFAULT_DEPOT.totalCapacity, rewardWeights);
  assert.deepEqual(completedStep, before);
  assert.equal(reward.creditAssignmentVersion, 'marl-credit-v1');
  assert.deepEqual(reward.fleetSelectionAttributions.map((row) => row.trainId),
    [...completedStep.deployedTrainIds, ...completedStep.standbyTrainIds]);
  assert.deepEqual(reward.fleetSelectionAttributions.map((row) => row.phase), [
    ...completedStep.deployedTrainIds.map(() => 'DEPLOYMENT'),
    ...completedStep.standbyTrainIds.map(() => 'STANDBY'),
  ]);
  assert.ok(reward.fleetSelectionAttributions.every((row) => typeof row.sharedRewardDifference === 'number'
    && Number.isFinite(row.sharedRewardDifference)));
  assert.ok(reward.fleetSelectionAttributions.every((row) => typeof row.fleetRewardDifference === 'number'
    && Number.isFinite(row.fleetRewardDifference)));
  const repeat = calculateSimulationReward(completedStep, null, INITIAL_DEMO_FLEET,
    DEFAULT_DEPOT.totalCapacity, rewardWeights);
  assert.deepEqual(repeat.fleetSelectionAttributions, reward.fleetSelectionAttributions);
});

test('Fleet reward prefers lower mileage among the same eligible deployment candidates', () => {
  const { environment } = createEnvironment();
  const { completedStep } = finishCurrentPeriod(environment);
  assert.ok(completedStep);
  const eligible = completedStep.eligibleDeploymentCandidateIds
    .map((trainId) => INITIAL_DEMO_FLEET.find((train) => train.trainId === trainId))
    .filter((train): train is TrainSet => train !== undefined)
    .sort((left, right) => left.mileage - right.mileage);
  assert.ok(eligible.length >= 2);
  const scoreFor = (trainId: string) => calculateSimulationReward({
    ...completedStep,
    requestedDeploymentTrainCount: 1,
    actualDeploymentTrainCount: 1,
    deploymentShortage: 0,
    requestedStandbyCount: 0,
    actualStandbyCount: 0,
    standbyShortage: 0,
    deployedTrainIds: [trainId],
    standbyTrainIds: [],
    selectedTrainCount: 1,
    selectedTrainWithEligibilityWarningsCount: 0,
  }, null, INITIAL_DEMO_FLEET, DEFAULT_DEPOT.totalCapacity, rewardWeights).components.fleet.lowerMileageSelectionPreference;
  assert.ok((scoreFor(eligible[0].trainId) ?? 0) > (scoreFor(eligible.at(-1)!.trainId) ?? 0));
});

test('reward weights must be explicit, finite, non-negative and normalized by agent', () => {
  const { environment } = createEnvironment();
  const { completedStep } = finishCurrentPeriod(environment);
  assert.ok(completedStep);
  assert.throws(() => calculateSimulationReward(completedStep, null, INITIAL_DEMO_FLEET,
    DEFAULT_DEPOT.totalCapacity, { ...rewardWeights, service: { demandCoverage: 1, deploymentShortageAvoidance: 1,
      standbyShortageAvoidance: 0, requestEfficiency: 0, periodToPeriodStability: 0.5 } }), /sum to 1/);
  assert.throws(() => calculateSimulationReward(completedStep, null, INITIAL_DEMO_FLEET,
    DEFAULT_DEPOT.totalCapacity, { ...rewardWeights, fleet: { ...rewardWeights.fleet, deploymentFulfillment: -1 } }), /non-negative/);
  assert.throws(() => validateSimulationRewardWeights({ ...rewardWeights, version: 'marl-reward-v1' as never }), /version/);
  assert.throws(() => validateSimulationRewardWeights({ ...rewardWeights, shared: { ...rewardWeights.shared, requestEfficiency: Number.NaN } }), /finite/);
});

