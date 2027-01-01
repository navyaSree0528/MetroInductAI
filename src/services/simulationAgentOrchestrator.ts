import type { AgentEvidence } from '../types';
import {
  calculateSimulationReward,
  DeterministicMarlSimulationEnvironment,
  validateSimulationRewardWeights,
  type DeterministicMarlStepResult,
  type SimulationRewardResult,
  type SimulationRewardWeights,
  type SimulationStepResult,
} from './marlSimulationEnvironment';
import { deterministicFleetAgent, type FleetAgentDecision, type FleetAgentPolicy } from './simulationFleetAgent';
import { deterministicServiceAgent, type ServiceAgentDecision, type ServiceAgentPolicy } from './simulationServiceAgent';

export type SimulationAgentRunStatus = 'COMPLETED' | 'BLOCKED' | 'ERROR';

export interface SimulationAgentOrchestrationResult {
  status: SimulationAgentRunStatus;
  environmentResponse: DeterministicMarlStepResult;
  serviceDecision: ServiceAgentDecision | null;
  fleetDecisions: FleetAgentDecision[];
  completedStep: SimulationStepResult | null;
  reward: SimulationRewardResult | null;
  evidence: AgentEvidence[];
  warnings: string[];
  blockingReasons: string[];
  simulated: true;
}

export interface SimulationAgentPolicies {
  service: ServiceAgentPolicy;
  fleet: FleetAgentPolicy;
}

export const DETERMINISTIC_SIMULATION_AGENT_POLICIES: SimulationAgentPolicies = {
  service: deterministicServiceAgent,
  fleet: deterministicFleetAgent,
};

function responseAtCurrentState(environment: DeterministicMarlSimulationEnvironment): DeterministicMarlStepResult {
  const state = environment.getState();
  if (state.phase === 'SERVICE') return {
    state,
    serviceObservation: environment.observeServiceAgent(),
    fleetObservation: null,
    completedStep: null,
    terminated: state.terminated,
  };
  return { state, serviceObservation: null, fleetObservation: null, completedStep: null, terminated: state.terminated };
}

function failedResult(
  environment: DeterministicMarlSimulationEnvironment,
  status: 'BLOCKED' | 'ERROR',
  reason: string,
  serviceDecision: ServiceAgentDecision | null,
  fleetDecisions: FleetAgentDecision[],
  evidence: AgentEvidence[],
  warnings: string[],
): SimulationAgentOrchestrationResult {
  return {
    status,
    environmentResponse: responseAtCurrentState(environment),
    serviceDecision,
    fleetDecisions,
    completedStep: null,
    reward: null,
    evidence,
    warnings,
    blockingReasons: [reason],
    simulated: true,
  };
}

/** Executes one simulated hour with independent policy interfaces and sequential Fleet actions. */
export function runSimulationAgentStep(
  environment: DeterministicMarlSimulationEnvironment,
  rewardWeights: SimulationRewardWeights,
  policies: SimulationAgentPolicies = DETERMINISTIC_SIMULATION_AGENT_POLICIES,
): SimulationAgentOrchestrationResult {
  const initialState = environment.getState();
  if (initialState.terminated || initialState.phase !== 'SERVICE') {
    return failedResult(environment, 'BLOCKED', 'Agent orchestration requires an active period at the Service phase.', null, [], [], []);
  }
  try {
    validateSimulationRewardWeights(rewardWeights);
  } catch (error) {
    return failedResult(environment, 'BLOCKED', error instanceof Error ? error.message : 'Invalid reward weight configuration.', null, [], [], []);
  }

  let serviceDecision: ServiceAgentDecision;
  try {
    serviceDecision = policies.service.decide(environment.observeServiceAgent());
  } catch (error) {
    return failedResult(environment, 'ERROR', error instanceof Error ? error.message : 'Service Agent policy failed.', null, [], [], []);
  }
  if (serviceDecision.status !== 'READY' || serviceDecision.action === null) {
    return failedResult(environment, 'BLOCKED', serviceDecision.blockingReasons.join(' ') || serviceDecision.explanation,
      serviceDecision, [], serviceDecision.evidence, serviceDecision.warnings);
  }

  const fleetDecisions: FleetAgentDecision[] = [];
  const evidence = [...serviceDecision.evidence];
  const warnings = [...serviceDecision.warnings];
  let response: DeterministicMarlStepResult;
  try {
    response = environment.step({ type: 'SERVICE', action: serviceDecision.action });
  } catch (error) {
    return failedResult(environment, 'ERROR', error instanceof Error ? error.message : 'Service action was rejected.', serviceDecision, fleetDecisions, evidence, warnings);
  }

  const maxFleetActions = initialState.fleetSnapshot.length * 2 + 2;
  let fleetActionCount = 0;
  while (!response.completedStep && !response.terminated) {
    if (fleetActionCount >= maxFleetActions) {
      return failedResult(environment, 'ERROR', 'Fleet selection exceeded the bounded action limit.', serviceDecision, fleetDecisions, evidence, warnings);
    }
    const observation = response.fleetObservation;
    if (!observation) {
      return failedResult(environment, 'ERROR', 'The environment did not provide a Fleet observation after the Service request.', serviceDecision, fleetDecisions, evidence, warnings);
    }
    let decision: FleetAgentDecision;
    try {
      decision = policies.fleet.decide(observation);
    } catch (error) {
      return failedResult(environment, 'ERROR', error instanceof Error ? error.message : 'Fleet Agent policy failed.', serviceDecision, fleetDecisions, evidence, warnings);
    }
    fleetDecisions.push(decision);
    evidence.push(...decision.evidence);
    warnings.push(...decision.warnings);
    if (decision.status !== 'READY' || decision.action === null) {
      return failedResult(environment, 'BLOCKED', decision.blockingReasons.join(' ') || decision.explanation,
        serviceDecision, fleetDecisions, evidence, warnings);
    }
    try {
      response = environment.step(decision.action);
    } catch (error) {
      return failedResult(environment, 'ERROR', error instanceof Error ? error.message : 'Fleet selection action was rejected.',
        serviceDecision, fleetDecisions, evidence, warnings);
    }
    fleetActionCount += 1;
  }

  const completedStep = response.completedStep;
  if (!completedStep) {
    return failedResult(environment, 'ERROR', 'The environment ended without a completed simulation step.', serviceDecision, fleetDecisions, evidence, warnings);
  }
  evidence.push(...completedStep.serviceRequest.evidence, ...completedStep.fleetFeasibilityResponse.evidence);
  warnings.push(...completedStep.serviceRequest.warnings.map((warning) => warning.message));
  warnings.push(...completedStep.fleetFeasibilityResponse.warnings.map((warning) => warning.message));
  let reward: SimulationRewardResult;
  try {
    reward = calculateSimulationReward(
      completedStep,
      initialState.previousAssignments,
      initialState.fleetSnapshot,
      initialState.depot.totalCapacity,
      rewardWeights,
    );
  } catch (error) {
    return failedResult(environment, 'ERROR', error instanceof Error ? error.message : 'Reward calculation failed.',
      serviceDecision, fleetDecisions, evidence, warnings);
  }
  return {
    status: 'COMPLETED',
    environmentResponse: response,
    serviceDecision,
    fleetDecisions,
    completedStep,
    reward,
    evidence,
    warnings,
    blockingReasons: [],
    simulated: true,
  };
}

