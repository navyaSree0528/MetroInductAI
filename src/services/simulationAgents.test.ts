import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DeterministicMarlSimulationEnvironment,
  type PreviousSimulationAssignments,
  type SimulationRewardWeights,
} from './marlSimulationEnvironment';
import { DEMO_OPERATING_DATE, INITIAL_DEMO_FLEET, getDemoOperatingPeriod } from './aiInductionEngine';
import { DeterministicFleetAgent } from './simulationFleetAgent';
import { runSimulationAgentStep } from './simulationAgentOrchestrator';
import { DeterministicServiceAgent } from './simulationServiceAgent';

const rewardWeights: SimulationRewardWeights = {
  version: 'marl-reward-v2',
  service: { demandCoverage: 0.35, deploymentShortageAvoidance: 0.25, standbyShortageAvoidance: 0.1,
    requestEfficiency: 0.2, periodToPeriodStability: 0.1 },
  fleet: { deploymentFulfillment: 0.4, standbyFulfillment: 0.2, eligibilityWarningAvoidance: 0.2, lowerMileageSelectionPreference: 0.2 },
  shared: { demandCoverage: 0.3, deploymentFulfillment: 0.2, standbyFulfillment: 0.1, requestEfficiency: 0.15,
    eligibilityWarningAvoidance: 0.15, lowerMileageSelectionPreference: 0.1 },
  creditAssignment: { version: 'marl-credit-v1', serviceSharedRewardWeight: 0.5, fleetSharedRewardWeight: 0.5,
    marginalContributionWeight: 0.2 },
};

function createEnvironment(hour = 8) {
  const environment = new DeterministicMarlSimulationEnvironment();
  const reset = environment.reset({
    scenario: 'BASELINE', fleetSnapshot: INITIAL_DEMO_FLEET, fleetSource: 'SYNTHETIC_DEMO',
    operatingPeriod: getDemoOperatingPeriod(hour, DEMO_OPERATING_DATE), randomSeed: 29,
  });
  assert.ok(reset.serviceObservation);
  return { environment, observation: reset.serviceObservation };
}

function previousAssignments(overrides: Partial<PreviousSimulationAssignments> = {}): PreviousSimulationAssignments {
  return {
    period: getDemoOperatingPeriod(7, DEMO_OPERATING_DATE), baselineRequiredDeploymentTrainCount: 1,
    requestedDeploymentTrainCount: 1, deployedTrainIds: ['T-101'], standbyTrainIds: ['T-103', 'T-105'],
    maintenanceTrainIds: [], deploymentShortage: 0, standbyShortage: 0,
    demandMeasure: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW', forecastedDemand: 600, demandCoverageRatio: 1,
    ...overrides,
  };
}

test('Service Agent validates observations and retains the existing baseline by default', () => {
  const { observation } = createEnvironment();
  const agent = new DeterministicServiceAgent();
  const decision = agent.decide(observation);
  assert.equal(decision.status, 'READY');
  assert.equal(decision.action, 'KEEP_REQUIREMENT');
  assert.equal(decision.boundedRequestedDeploymentTrainCount, observation.baselineRequirement.requiredDeploymentTrains);
  assert.ok(decision.evidence.length > 0);

  const incompatible = agent.decide({ ...observation, demand: { ...observation.demand, demandMeasure: 'HOURLY_STATION_ENTRIES' } });
  assert.equal(incompatible.status, 'BLOCKED');
  assert.equal(incompatible.action, null);
});

test('Service Agent requests one more after unmet compatible coverage and one fewer after prior over-request', () => {
  const { observation } = createEnvironment(0);
  const agent = new DeterministicServiceAgent();
  const more = agent.decide({
    ...observation,
    previousAssignments: previousAssignments({ demandCoverageRatio: 0.8 }),
  });
  assert.equal(more.action, 'REQUEST_ONE_MORE');
  assert.equal(more.boundedRequestedDeploymentTrainCount, Math.min(observation.maximumDeploymentRequest,
    observation.baselineRequirement.requiredDeploymentTrains + 1));

  const fewer = agent.decide({
    ...observation,
    previousAssignments: previousAssignments({ baselineRequiredDeploymentTrainCount: 1, requestedDeploymentTrainCount: 2,
      deployedTrainIds: ['T-101', 'T-103'] }),
  });
  if (observation.baselineRequirement.requiredDeploymentTrains > 0) {
    assert.equal(fewer.action, 'REQUEST_ONE_FEWER');
    assert.equal(fewer.boundedRequestedDeploymentTrainCount, observation.baselineRequirement.requiredDeploymentTrains - 1);
  }
});

test('Service Agent action remains within the supplied environment bound', () => {
  const { observation } = createEnvironment(0);
  const bounded = { ...observation, maximumDeploymentRequest: observation.baselineRequirement.requiredDeploymentTrains };
  const decision = new DeterministicServiceAgent().decide({
    ...bounded,
    previousAssignments: previousAssignments({ demandCoverageRatio: 0.5 }),
  });
  assert.equal(decision.action, 'KEEP_REQUIREMENT');
  assert.equal(decision.boundedRequestedDeploymentTrainCount, bounded.maximumDeploymentRequest);
});

test('Fleet Agent selects only a legal candidate and blocks malformed eligibility masks', () => {
  const { environment } = createEnvironment();
  const response = environment.step({ type: 'SERVICE', action: 'KEEP_REQUIREMENT' });
  assert.ok(response.fleetObservation);
  const observation = response.fleetObservation;
  const decision = new DeterministicFleetAgent().decide(observation);
  assert.equal(decision.status, 'READY');
  assert.equal(decision.action?.trainId, observation.candidates.filter((candidate) => observation.legalTrainIds.includes(candidate.trainId))
    .sort((a, b) => (a.mileageKm ?? Number.POSITIVE_INFINITY) - (b.mileageKm ?? Number.POSITIVE_INFINITY)
      || a.trainId.localeCompare(b.trainId))[0]?.trainId ?? null);
  assert.ok(decision.action?.trainId === null || observation.legalTrainIds.includes(decision.action.trainId));
  assert.ok(!['T-102', 'T-104', 'T-108', 'T-109', 'T-110', 'T-111', 'T-112'].includes(decision.action?.trainId ?? ''));

  const invalid = new DeterministicFleetAgent().decide({ ...observation, legalTrainIds: [...observation.legalTrainIds, 'T-109'] });
  assert.equal(invalid.status, 'BLOCKED');
  assert.equal(invalid.action, null);
});

test('orchestrator runs Service then sequential deployment and standby decisions deterministically', () => {
  const first = createEnvironment();
  const second = createEnvironment();
  const result = runSimulationAgentStep(first.environment, rewardWeights);
  const repeat = runSimulationAgentStep(second.environment, rewardWeights);
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.simulated, true);
  assert.equal(result.serviceDecision?.status, 'READY');
  assert.ok(result.completedStep);
  assert.ok(result.reward);
  assert.ok(result.fleetDecisions.some((decision) => decision.phase === 'DEPLOYMENT'));
  assert.ok(result.fleetDecisions.some((decision) => decision.phase === 'STANDBY'));
  assert.deepEqual(result.completedStep?.deployedTrainIds, repeat.completedStep?.deployedTrainIds);
  assert.deepEqual(result.completedStep?.standbyTrainIds, repeat.completedStep?.standbyTrainIds);
  assert.equal(result.completedStep?.deploymentShortage,
    Math.max(0, (result.completedStep?.requestedDeploymentTrainCount ?? 0) - (result.completedStep?.actualDeploymentTrainCount ?? 0)));
  assert.ok(result.completedStep?.deployedTrainIds.every((id) => !['T-102', 'T-104', 'T-108', 'T-109', 'T-110', 'T-111', 'T-112'].includes(id)));
  assert.ok(result.completedStep?.standbyTrainIds.every((id) => !result.completedStep?.deployedTrainIds.includes(id)));
});

test('orchestrator blocks before environment mutation when reward configuration is invalid', () => {
  const { environment } = createEnvironment();
  const before = environment.getState();
  const result = runSimulationAgentStep(environment, {
    ...rewardWeights,
    service: { ...rewardWeights.service, demandCoverage: 0.9 },
  });
  assert.equal(result.status, 'BLOCKED');
  assert.deepEqual(environment.getState(), before);
});

