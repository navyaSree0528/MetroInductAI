import { createInterface } from 'node:readline';
import {
  calculateSimulationReward,
  DeterministicMarlSimulationEnvironment,
  type DeterministicMarlResetInput,
  type DeterministicMarlStepResult,
  type SimulationRewardWeights,
} from './marlSimulationEnvironment';
import { runSimulationAgentStep } from './simulationAgentOrchestrator';

interface ResetCommand {
  id: string;
  type: 'RESET';
  input: DeterministicMarlResetInput;
  rewardWeights: SimulationRewardWeights;
}

interface StepCommand {
  id: string;
  type: 'STEP';
  action: Parameters<DeterministicMarlSimulationEnvironment['step']>[0];
}

interface DeterministicStepCommand {
  id: string;
  type: 'DETERMINISTIC_STEP';
}

type BridgeCommand = ResetCommand | StepCommand | DeterministicStepCommand;

let environment: DeterministicMarlSimulationEnvironment | null = null;
let rewardWeights: SimulationRewardWeights | null = null;
let activePreviousAssignments: ReturnType<DeterministicMarlSimulationEnvironment['getState']>['previousAssignments'] = null;
let activeFleetSnapshot: ReturnType<DeterministicMarlSimulationEnvironment['getState']>['fleetSnapshot'] = [];
let maximumDeploymentRequest = 0;
let baselinePreviousAssignments: ReturnType<DeterministicMarlSimulationEnvironment['getState']>['previousAssignments'] = null;

function validCommand(value: unknown): value is BridgeCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const command = value as Partial<BridgeCommand>;
  return typeof command.id === 'string' && command.id.length > 0
    && (command.type === 'RESET' || command.type === 'STEP' || command.type === 'DETERMINISTIC_STEP');
}

function observationResult(response: DeterministicMarlStepResult) {
  return {
    environmentVersion: response.state.environmentVersion,
    simulationId: response.state.simulationId,
    periodIndex: response.state.periodIndex,
    phase: response.state.phase,
    terminated: response.terminated,
    serviceObservation: response.serviceObservation,
    fleetObservation: response.fleetObservation,
    completedStep: response.completedStep,
  };
}

function handleCommand(command: BridgeCommand): unknown {
  if (command.type === 'RESET') {
    const nextEnvironment = new DeterministicMarlSimulationEnvironment(command.input.depot);
    const response = nextEnvironment.reset(command.input);
    environment = nextEnvironment;
    rewardWeights = command.rewardWeights;
    const state = environment.getState();
    activePreviousAssignments = state.previousAssignments;
    activeFleetSnapshot = state.fleetSnapshot;
    maximumDeploymentRequest = state.depot.totalCapacity;
    baselinePreviousAssignments = null;
    return { status: 'RESET', ...observationResult(response) };
  }

  if (!environment || !rewardWeights) throw new Error('RESET must be sent before STEP.');
  if (command.type === 'DETERMINISTIC_STEP') {
    const state = environment.getState();
    const initialPrevious = state.previousAssignments;
    const result = runSimulationAgentStep(environment, rewardWeights);
    if (result.status !== 'COMPLETED' || !result.completedStep || !result.reward) {
      throw new Error(result.blockingReasons.join(' ') || `Deterministic agent run ended with ${result.status}.`);
    }
    const step = result.completedStep;
    const baseline = step.deterministicBaseline;
    const baselineCapacity = baseline.deployedTrainIds.length * step.effectivePassengerCapacityPerTrain;
    const baselineDemandCoverage = step.forecastedDemand === null ? null : step.forecastedDemand === 0
      ? 1 : Math.min(1, baselineCapacity / step.forecastedDemand);
    const baselineStep = {
      ...step,
      requestedDeploymentTrainCount: baseline.requiredDeploymentTrainCount,
      actualDeploymentTrainCount: baseline.deployedTrainIds.length,
      deploymentShortage: baseline.deploymentShortage,
      baselineDeploymentShortage: baseline.deploymentShortage,
      requestedStandbyCount: state.depot.minStandbyBuffer,
      actualStandbyCount: baseline.standbyTrainIds.length,
      standbyShortage: baseline.standbyShortage,
      deployedTrainIds: [...baseline.deployedTrainIds],
      standbyTrainIds: [...baseline.standbyTrainIds],
      selectedTrainCount: baseline.deployedTrainIds.length + baseline.standbyTrainIds.length,
      selectedTrainWithEligibilityWarningsCount: 0,
      demandCoverageRatio: baselineDemandCoverage,
      demandShortfall: step.forecastedDemand === null ? null : Math.max(0, step.forecastedDemand - baselineCapacity),
    };
    const baselinePrevious = baselinePreviousAssignments ?? (initialPrevious ? {
      ...initialPrevious,
      requestedDeploymentTrainCount: initialPrevious.baselineRequiredDeploymentTrainCount,
      deployedTrainIds: [...initialPrevious.deployedTrainIds],
      standbyTrainIds: [...initialPrevious.standbyTrainIds],
      deploymentShortage: Math.max(0, initialPrevious.baselineRequiredDeploymentTrainCount - initialPrevious.deployedTrainIds.length),
    } : null);
    const baselineReward = calculateSimulationReward(
      baselineStep,
      baselinePrevious,
      state.fleetSnapshot,
      state.depot.totalCapacity,
      rewardWeights,
    );
    baselinePreviousAssignments = {
      period: { ...step.operatingPeriod },
      baselineRequiredDeploymentTrainCount: baseline.requiredDeploymentTrainCount,
      requestedDeploymentTrainCount: baseline.requiredDeploymentTrainCount,
      deployedTrainIds: [...baseline.deployedTrainIds],
      standbyTrainIds: [...baseline.standbyTrainIds],
      maintenanceTrainIds: [...step.maintenanceTrainIds],
      deploymentShortage: baseline.deploymentShortage,
      standbyShortage: baseline.standbyShortage,
      demandMeasure: step.demandMeasure,
      forecastedDemand: step.forecastedDemand,
      demandCoverageRatio: baselineDemandCoverage,
    };
    return { status: 'DETERMINISTIC_STEP', ...observationResult(result.environmentResponse), reward: result.reward,
      baselineStep, baselineReward, serviceDecision: result.serviceDecision, fleetDecisions: result.fleetDecisions };
  }

  if (environment.getState().phase === 'SERVICE') {
    const state = environment.getState();
    activePreviousAssignments = state.previousAssignments;
  }
  const response = environment.step(command.action);
  const normalized = observationResult(response);
  const reward = response.completedStep
    ? calculateSimulationReward(
      response.completedStep,
      activePreviousAssignments,
      activeFleetSnapshot,
      maximumDeploymentRequest,
      rewardWeights,
    )
    : null;
  return { status: 'STEP', ...normalized, reward };
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', (line) => {
  let id = 'unknown';
  try {
    const parsed: unknown = JSON.parse(line);
    if (!validCommand(parsed)) throw new TypeError('Invalid bridge command envelope.');
    id = parsed.id;
    const result = handleCommand(parsed);
    process.stdout.write(`${JSON.stringify({ id, ok: true, result })}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Simulation bridge command failed.';
    process.stdout.write(`${JSON.stringify({ id, ok: false, error: message })}\n`);
  }
});
