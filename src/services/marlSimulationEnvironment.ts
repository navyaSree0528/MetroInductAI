import type {
  AgentEvidence,
  DemandCandidate,
  DemandForecastScenario,
  HourlyDemandCycle,
  DemandTrainRequirement,
  DepotConfig,
  FleetFeasibilityResponse,
  OperatingPeriod,
  ServiceToFleetRequest,
  TrainEligibilityResult,
  TrainSet,
} from '../types';
import {
  createFleetSnapshotReference,
  runFleetAgent,
  runFleetFeasibilityAgent,
  runServicePlanningAgent,
  runSyntheticDemandAgent,
} from './planningAgents';
import { DEFAULT_DEPOT, DEMO_OPERATING_DATE, executeInductionPlanning, getDemoOperatingPeriod } from './aiInductionEngine';
import { addOperatingDays } from './operatingPeriod';

export const DETERMINISTIC_MARL_ENV_VERSION = '1.3.0';
export const MARL_SIMULATION_HORIZON_HOURS = 24;

export type OfflineFleetSource = 'SYNTHETIC_DEMO' | 'OFFLINE_FIXTURE';
export type SimulationPhase = 'SERVICE' | 'DEPLOYMENT' | 'STANDBY' | 'TERMINATED';
export type ServiceRequirementAction = 'KEEP_REQUIREMENT' | 'REQUEST_ONE_FEWER' | 'REQUEST_ONE_MORE';

export interface DeterministicMarlResetInput {
  scenario: DemandForecastScenario;
  fleetSnapshot: readonly TrainSet[];
  /** Source assertion for the offline fixture. This environment has no Firebase dependency. */
  fleetSource: OfflineFleetSource;
  depot?: DepotConfig;
  operatingPeriod: OperatingPeriod;
  randomSeed: number;
  /** Optional, explicitly synthetic compatible passenger load supplied by the OD profile adapter. */
  demandOverride?: SyntheticOdTrainLoadDemandOverride;
}

export interface SyntheticOdTrainLoadDemandOverride {
  datasetId: 'DATASET_03';
  sourceReference: string;
  sourceSha256: string;
  operatingDate: string;
  hour: number;
  predictedPassengersPerTrainLoadWindow: number;
  peakRouteId: string;
  peakSectionId: string;
  aggregationMethod: string;
  assumption: string;
}

export interface PreviousSimulationAssignments {
  period: OperatingPeriod;
  baselineRequiredDeploymentTrainCount: number;
  requestedDeploymentTrainCount: number;
  deployedTrainIds: string[];
  standbyTrainIds: string[];
  maintenanceTrainIds: string[];
  deploymentShortage: number;
  standbyShortage: number;
  demandMeasure: DemandCandidate['demandMeasure'];
  forecastedDemand: number | null;
  demandCoverageRatio: number | null;
}

export interface ServiceAgentObservation {
  environmentVersion: string;
  simulationId: string;
  periodIndex: number;
  operatingPeriod: OperatingPeriod;
  scenario: DemandForecastScenario;
  demand: DemandCandidate;
  baselineRequirement: DemandTrainRequirement;
  eligibleDeploymentCandidateCount: number;
  totalFleetCount: number;
  eligibleStandbyCandidateCount: number;
  unavailableTrainCount: number;
  maintenanceDueTrainCount: number;
  restrictedTrainCount: number;
  unverifiedTrainCount: number;
  nominalPassengerCapacityPerTrain: number;
  comfortFactor: number;
  maximumDeploymentRequest: number;
  previousAssignments: PreviousSimulationAssignments | null;
}

export interface FleetCandidateObservation {
  trainId: string;
  trainType: string | null;
  mileageKm: number | null;
  mileageValueStatus: 'VALID' | 'MISSING' | 'INVALID';
  mileageLimitKm: number | null;
  mileageLimitStatus: 'VALID' | 'MISSING' | 'INVALID';
  operationalStatus: TrainSet['operationalStatus'] | null;
  operationalReadiness: boolean | null;
  maintenanceStatus: TrainSet['maintenanceStatus'] | null;
  cleaningStatus: TrainSet['cleaningStatus'] | null;
  certificateStatus: NonNullable<TrainSet['fitnessCertificate']>['status'] | null;
  currentAssignment: TrainSet['currentAssignment'] | null;
  eligibleForDeployment: boolean;
  eligibleForStandby: boolean;
  selectedForDeployment: boolean;
  selectedForStandby: boolean;
  legalForCurrentPhase: boolean;
  eligibilityDataAvailable: boolean;
  activeRestriction: boolean;
  criticalMaintenanceRestriction: boolean;
  eligibilityReasonCodes: string[];
}

export interface FleetAgentObservation {
  environmentVersion: string;
  simulationId: string;
  periodIndex: number;
  operatingPeriod: OperatingPeriod;
  phase: 'DEPLOYMENT' | 'STANDBY';
  serviceRequest: ServiceToFleetRequest;
  feasibilityResponse: FleetFeasibilityResponse;
  requestedDeploymentTrainCount: number;
  requestedStandbyCount: number;
  maximumFleetCount: number;
  baselineRequiredDeploymentTrainCount: number;
  serviceAction: ServiceRequirementAction;
  eligibleDeploymentCandidateIds: string[];
  eligibleStandbyCandidateIds: string[];
  eligibilityResults: TrainEligibilityResult[];
  selectedDeploymentTrainIds: string[];
  selectedStandbyTrainIds: string[];
  legalTrainIds: string[];
  candidates: FleetCandidateObservation[];
}

export interface SimulationFleetSelection {
  type: 'FLEET_SELECT';
  phase: 'DEPLOYMENT' | 'STANDBY';
  /** null is an explicit STOP action for the current selection phase. */
  trainId: string | null;
}

export type DeterministicMarlAction =
  | { type: 'SERVICE'; action: ServiceRequirementAction }
  | SimulationFleetSelection;

export interface DeterministicBaselineSummary {
  requiredDeploymentTrainCount: number;
  deployedTrainIds: string[];
  standbyTrainIds: string[];
  deploymentShortage: number;
  standbyShortage: number;
}

export interface SimulationStepResult {
  environmentVersion: string;
  simulationId: string;
  periodIndex: number;
  operatingPeriod: OperatingPeriod;
  scenario: DemandForecastScenario;
  demandSource: string;
  demandMeasure: DemandCandidate['demandMeasure'];
  demandProvenance: DemandCandidate['provenance'];
  demandQualityStatus: DemandCandidate['qualityStatus'];
  serviceRequest: ServiceToFleetRequest;
  fleetFeasibilityResponse: FleetFeasibilityResponse;
  forecastedDemand: number | null;
  demandShortfall: number | null;
  demandCoverageRatio: number | null;
  baselineRequiredDeploymentTrainCount: number;
  requestedDeploymentTrainCount: number;
  actualDeploymentTrainCount: number;
  deploymentShortage: number;
  baselineDeploymentShortage: number;
  requestedStandbyCount: number;
  actualStandbyCount: number;
  standbyShortage: number;
  deployedTrainIds: string[];
  standbyTrainIds: string[];
  eligibleDeploymentCandidateIds: string[];
  eligibleStandbyCandidateIds: string[];
  eligibilityResults: TrainEligibilityResult[];
  selectedTrainWithEligibilityWarningsCount: number;
  selectedTrainCount: number;
  maintenanceTrainIds: string[];
  unassignedTrainIds: string[];
  effectivePassengerCapacityPerTrain: number;
  requestWasClamped: boolean;
  fleetConditionsChanged: false;
  deterministicBaseline: DeterministicBaselineSummary;
  simulated: true;
}

export interface DeterministicMarlEnvironmentState {
  environmentVersion: string;
  simulationId: string;
  scenario: DemandForecastScenario;
  randomSeed: number;
  randomnessUsed: false;
  fleetSource: OfflineFleetSource;
  fleetSnapshotReference: string;
  fleetSnapshot: TrainSet[];
  depot: DepotConfig;
  episodeStartPeriod: OperatingPeriod;
  periodIndex: number;
  currentOperatingPeriod: OperatingPeriod;
  currentDemandCandidate: DemandCandidate | null;
  currentBaselineRequirement: DemandTrainRequirement | null;
  currentEligibilityResults: TrainEligibilityResult[];
  currentRequestedDeploymentTrainCount: number | null;
  currentRequestedStandbyCount: number | null;
  currentServiceRequest: ServiceToFleetRequest | null;
  currentFleetFeasibilityResponse: FleetFeasibilityResponse | null;
  currentDeploymentTrainIds: string[];
  currentStandbyTrainIds: string[];
  phase: SimulationPhase;
  terminated: boolean;
  previousAssignments: PreviousSimulationAssignments | null;
  completedSteps: SimulationStepResult[];
  fleetConditionsChanged: false;
  simulated: true;
}

export interface DeterministicMarlStepResult {
  state: DeterministicMarlEnvironmentState;
  serviceObservation: ServiceAgentObservation | null;
  fleetObservation: FleetAgentObservation | null;
  completedStep: SimulationStepResult | null;
  terminated: boolean;
}

export interface SimulationRewardWeights {
  version: 'marl-reward-v2';
  service: {
    demandCoverage: number;
    deploymentShortageAvoidance: number;
    standbyShortageAvoidance: number;
    requestEfficiency: number;
    periodToPeriodStability: number;
  };
  fleet: {
    deploymentFulfillment: number;
    standbyFulfillment: number;
    eligibilityWarningAvoidance: number;
    lowerMileageSelectionPreference: number;
  };
  shared: {
    demandCoverage: number;
    deploymentFulfillment: number;
    standbyFulfillment: number;
    requestEfficiency: number;
    eligibilityWarningAvoidance: number;
    lowerMileageSelectionPreference: number;
  };
  creditAssignment: {
    version: 'marl-credit-v1';
    serviceSharedRewardWeight: number;
    fleetSharedRewardWeight: number;
    marginalContributionWeight: number;
  };
}

export interface SimulationRewardComponents {
  service: {
    demandCoverage: number | null;
    deploymentShortageAvoidance: number;
    standbyShortageAvoidance: number;
    requestEfficiency: number;
    periodToPeriodStability: number | null;
  };
  fleet: {
    deploymentFulfillment: number;
    standbyFulfillment: number;
    eligibilityWarningAvoidance: number | null;
    lowerMileageSelectionPreference: number | null;
  };
  shared: {
    demandCoverage: number | null;
    deploymentFulfillment: number;
    standbyFulfillment: number;
    requestEfficiency: number;
    eligibilityWarningAvoidance: number | null;
    lowerMileageSelectionPreference: number | null;
  };
}

export interface SimulationRewardResult {
  rewardVersion: 'marl-reward-v2';
  creditAssignmentVersion: 'marl-credit-v1';
  components: SimulationRewardComponents;
  weightedContributions: {
    service: Record<string, number | null>;
    fleet: Record<string, number | null>;
    shared: Record<string, number | null>;
  };
  effectiveWeights: { service: Record<string, number>; fleet: Record<string, number>; shared: Record<string, number> };
  serviceReward: number | null;
  fleetReward: number | null;
  sharedReward: number | null;
  fleetSelectionAttributions: FleetSelectionAttribution[];
}

export interface FleetSelectionAttribution {
  trainId: string;
  phase: 'DEPLOYMENT' | 'STANDBY';
  sharedRewardDifference: number | null;
  fleetRewardDifference: number | null;
}

interface PeriodContext {
  snapshotId: string;
  evidence: AgentEvidence[];
  demand: DemandCandidate;
  demandCycles: HourlyDemandCycle[];
  baselineRequirement: DemandTrainRequirement;
  fleetProposal: ReturnType<typeof runFleetAgent>;
}

interface ActiveDecision {
  action: ServiceRequirementAction;
  baselineRequirement: DemandTrainRequirement;
  requestedDeploymentTrainCount: number;
  requestedStandbyCount: number;
  requestWasClamped: boolean;
  request: ServiceToFleetRequest;
  feasibility: FleetFeasibilityResponse;
  deployedTrainIds: string[];
  standbyTrainIds: string[];
}

function copy<T>(value: T): T {
  return structuredClone(value);
}

function stableHash(value: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= BigInt(value.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

function validateStartPeriod(period: OperatingPeriod): void {
  if (!period.operatingDate || period.hour === undefined) {
    throw new RangeError('Simulation start period requires operatingDate and local hour fields.');
  }
  if (period.timeZone !== getDemoOperatingPeriod(period.hour, period.operatingDate).timeZone) {
    throw new RangeError('Simulation periods must use the existing demo operating calendar.');
  }
  const expected = getDemoOperatingPeriod(period.hour, period.operatingDate);
  if (period.start !== expected.start || period.end !== expected.end) {
    throw new RangeError('Simulation start period must match an existing one-hour demo operating period.');
  }
}

function addDays(date: string, days: number): string {
  return addOperatingDays(date, days);
}

function periodForIndex(startDate: string, startHour: number, index: number): OperatingPeriod {
  const absoluteHour = startHour + index;
  const operatingDate = addDays(startDate, Math.floor(absoluteHour / 24));
  return getDemoOperatingPeriod(absoluteHour % 24, operatingDate);
}

function unitIntervalWeightGroup(group: Record<string, number>, label: string): void {
  const values = Object.values(group);
  if (values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new RangeError(`${label} reward weights must be finite and non-negative.`);
  }
  const total = values.reduce((sum, value) => sum + value, 0);
  if (Math.abs(total - 1) > 1e-9) throw new RangeError(`${label} reward weights must sum to 1.`);
}

function weightedGroup(
  weights: Record<string, number>,
  values: Record<string, number | null>,
): { score: number | null; contributions: Record<string, number | null>; normalizedWeights: Record<string, number> } {
  const isAvailable = (value: number | null): value is number => typeof value === 'number' && Number.isFinite(value);
  const availableWeight = Object.entries(weights).reduce((sum, [key, weight]) => sum + (isAvailable(values[key]) ? weight : 0), 0);
  const contributions: Record<string, number | null> = {};
  const normalizedWeights: Record<string, number> = {};
  for (const [key, weight] of Object.entries(weights)) {
    const value = values[key];
    const effectiveWeight = !isAvailable(value) || availableWeight === 0 ? 0 : weight / availableWeight;
    normalizedWeights[key] = effectiveWeight;
    contributions[key] = !isAvailable(value) ? null : effectiveWeight * value;
  }
  const score = availableWeight === 0
    ? null
    : Object.values(contributions).reduce<number>((sum, contribution) => sum + (contribution ?? 0), 0);
  return { score, contributions, normalizedWeights };
}

export function validateSimulationRewardWeights(weights: SimulationRewardWeights): void {
  if (weights?.version !== 'marl-reward-v2') throw new RangeError('Reward configuration version must be marl-reward-v2.');
  if (!weights || !weights.service || !weights.fleet || !weights.shared) {
    throw new TypeError('Explicit Service, Fleet and shared reward weight groups are required.');
  }
  unitIntervalWeightGroup(weights.service, 'Service');
  unitIntervalWeightGroup(weights.fleet, 'Fleet');
  unitIntervalWeightGroup(weights.shared, 'Shared');
  const credit = weights.creditAssignment;
  if (!credit || credit.version !== 'marl-credit-v1'
    || [credit.serviceSharedRewardWeight, credit.fleetSharedRewardWeight, credit.marginalContributionWeight]
      .some((value) => !Number.isFinite(value) || value < 0 || value > 1)
    || credit.marginalContributionWeight > 0.25) {
    throw new RangeError('Credit-assignment configuration must use marl-credit-v1, finite [0,1] role mixes, and marginal weight at most 0.25.');
  }
}

/** Reward weights are required so the project does not imply arbitrary policy priorities. */
function calculateSimulationRewardCore(
  result: SimulationStepResult,
  previousAssignments: PreviousSimulationAssignments | null,
  fleetSnapshot: readonly TrainSet[],
  maximumDeploymentRequest: number,
  weights: SimulationRewardWeights,
): SimulationRewardResult {
  validateSimulationRewardWeights(weights);
  if (!Number.isInteger(maximumDeploymentRequest) || maximumDeploymentRequest <= 0) {
    throw new RangeError('Maximum deployment request must be a positive integer.');
  }

  const compatible = result.demandMeasure === 'PASSENGERS_PER_TRAIN_LOAD_WINDOW'
    && result.demandQualityStatus !== 'INVALID' && result.demandQualityStatus !== 'NEEDS_REVIEW'
    && result.demandQualityStatus !== 'UNKNOWN';
  const demandCoverage = compatible && typeof result.demandCoverageRatio === 'number'
    && Number.isFinite(result.demandCoverageRatio) && result.demandCoverageRatio >= 0 && result.demandCoverageRatio <= 1
    ? result.demandCoverageRatio : null;
  const deploymentShortageAvoidance = result.requestedDeploymentTrainCount === 0
    ? 1
    : 1 - Math.min(1, result.deploymentShortage / result.requestedDeploymentTrainCount);
  const periodToPeriodStability = previousAssignments
    ? 1 - Math.min(1, Math.abs(result.requestedDeploymentTrainCount - previousAssignments.requestedDeploymentTrainCount) / maximumDeploymentRequest)
    : null;
  const deploymentFulfillment = result.requestedDeploymentTrainCount === 0
    ? 1
    : Math.min(1, result.actualDeploymentTrainCount / result.requestedDeploymentTrainCount);
  const standbyFulfillment = result.requestedStandbyCount === 0
    ? 1
    : Math.min(1, result.actualStandbyCount / result.requestedStandbyCount);
  const standbyShortageAvoidance = result.requestedStandbyCount === 0
    ? 1
    : 1 - Math.min(1, result.standbyShortage / result.requestedStandbyCount);
  const requestEfficiency = 1 - Math.min(1,
    Math.max(0, result.requestedDeploymentTrainCount - result.baselineRequiredDeploymentTrainCount)
    / Math.max(1, result.baselineRequiredDeploymentTrainCount));
  const selectedWithWarnings = result.selectedTrainWithEligibilityWarningsCount;
  const eligibilityWarningAvoidance = result.selectedTrainCount > 0
    ? 1 - Math.min(1, selectedWithWarnings / result.selectedTrainCount)
    : null;
  const candidateIds = new Set([...result.eligibleDeploymentCandidateIds, ...result.eligibleStandbyCandidateIds]);
  const eligibleMileage = fleetSnapshot
    .filter((train) => candidateIds.has(train.trainId) && Number.isFinite(train.mileage) && train.mileage >= 0)
    .map((train) => train.mileage);
  const selectedMileage = [...result.deployedTrainIds, ...result.standbyTrainIds]
    .map((trainId) => fleetSnapshot.find((train) => train.trainId === trainId)?.mileage)
    .filter((mileage): mileage is number => mileage !== undefined && Number.isFinite(mileage) && mileage >= 0);
  const lowerMileageSelectionPreference = selectedMileage.length > 0 && eligibleMileage.length > 0
    ? Math.max(0, Math.min(1, 1 - (selectedMileage.reduce((sum, mileage) => sum + mileage, 0) / selectedMileage.length)
      / Math.max(1, ...eligibleMileage)))
    : null;
  const components: SimulationRewardComponents = {
    service: { demandCoverage, deploymentShortageAvoidance, standbyShortageAvoidance, requestEfficiency, periodToPeriodStability },
    fleet: { deploymentFulfillment, standbyFulfillment, eligibilityWarningAvoidance, lowerMileageSelectionPreference },
    shared: { demandCoverage, deploymentFulfillment, standbyFulfillment, requestEfficiency,
      eligibilityWarningAvoidance, lowerMileageSelectionPreference },
  };
  const service = weightedGroup(weights.service, components.service);
  const fleet = weightedGroup(weights.fleet, components.fleet);
  const shared = weightedGroup(weights.shared, components.shared);

  return {
    rewardVersion: weights.version,
    creditAssignmentVersion: weights.creditAssignment.version,
    components,
    weightedContributions: { service: service.contributions, fleet: fleet.contributions, shared: shared.contributions },
    effectiveWeights: { service: service.normalizedWeights, fleet: fleet.normalizedWeights, shared: shared.normalizedWeights },
    serviceReward: service.score,
    fleetReward: fleet.score,
    sharedReward: shared.score,
    fleetSelectionAttributions: [],
  };
}

/** Counterfactuals omit one selected train while holding all other selections and the snapshot fixed. */
export function calculateSimulationReward(
  result: SimulationStepResult,
  previousAssignments: PreviousSimulationAssignments | null,
  fleetSnapshot: readonly TrainSet[],
  maximumDeploymentRequest: number,
  weights: SimulationRewardWeights,
): SimulationRewardResult {
  const full = calculateSimulationRewardCore(result, previousAssignments, fleetSnapshot, maximumDeploymentRequest, weights);
  const selected = [
    ...result.deployedTrainIds.map((trainId) => ({ trainId, phase: 'DEPLOYMENT' as const })),
    ...result.standbyTrainIds.map((trainId) => ({ trainId, phase: 'STANDBY' as const })),
  ];
  const fleetWarningCounts = new Map(result.eligibilityResults.map((eligibility) =>
    [eligibility.trainId, eligibility.warnings.length]));
  const fleetSelectionAttributions = selected.map(({ trainId, phase }) => {
    const deployedTrainIds = result.deployedTrainIds.filter((selectedId) => selectedId !== trainId);
    const standbyTrainIds = result.standbyTrainIds.filter((selectedId) => selectedId !== trainId);
    const actualDeploymentTrainCount = deployedTrainIds.length;
    const actualStandbyCount = standbyTrainIds.length;
    const deployedCapacity = actualDeploymentTrainCount * result.effectivePassengerCapacityPerTrain;
    const demandCoverageRatio = result.forecastedDemand === null ? null : result.forecastedDemand === 0
      ? 1 : Math.min(1, deployedCapacity / result.forecastedDemand);
    const counterfactual: SimulationStepResult = {
      ...result,
      actualDeploymentTrainCount,
      deploymentShortage: Math.max(0, result.requestedDeploymentTrainCount - actualDeploymentTrainCount),
      actualStandbyCount,
      standbyShortage: Math.max(0, result.requestedStandbyCount - actualStandbyCount),
      deployedTrainIds,
      standbyTrainIds,
      selectedTrainCount: deployedTrainIds.length + standbyTrainIds.length,
      selectedTrainWithEligibilityWarningsCount: [...deployedTrainIds, ...standbyTrainIds]
        .reduce((count, selectedId) => count + (fleetWarningCounts.get(selectedId) ?? 0), 0),
      demandCoverageRatio,
      demandShortfall: result.forecastedDemand === null ? null : Math.max(0, result.forecastedDemand - deployedCapacity),
    };
    const withoutSelection = calculateSimulationRewardCore(
      counterfactual, previousAssignments, fleetSnapshot, maximumDeploymentRequest, weights,
    );
    return {
      trainId,
      phase,
      sharedRewardDifference: full.sharedReward === null || withoutSelection.sharedReward === null
        ? null : full.sharedReward - withoutSelection.sharedReward,
      fleetRewardDifference: full.fleetReward === null || withoutSelection.fleetReward === null
        ? null : full.fleetReward - withoutSelection.fleetReward,
    };
  });
  return { ...full, fleetSelectionAttributions };
}

/**
 * Offline deterministic environment. It imports no Firebase modules, never mutates the input
 * fleet, and uses no random draws. The seed is retained for reproducible future extensions.
 */
export class DeterministicMarlSimulationEnvironment {
  private state: DeterministicMarlEnvironmentState | null = null;
  private context: PeriodContext | null = null;
  private decision: ActiveDecision | null = null;
  private demandOverride: SyntheticOdTrainLoadDemandOverride | null = null;
  private readonly depotDefault: DepotConfig;

  constructor(depotDefault: DepotConfig = DEFAULT_DEPOT) {
    this.depotDefault = copy(depotDefault);
  }

  reset(input: DeterministicMarlResetInput): DeterministicMarlStepResult {
    validateStartPeriod(input.operatingPeriod);
    if (!Number.isSafeInteger(input.randomSeed) || input.randomSeed < 0 || input.randomSeed > 0xffff_ffff) {
      throw new RangeError('Random seed must be an unsigned 32-bit integer.');
    }
    if (input.scenario !== 'BASELINE' && input.scenario !== 'SURGE') {
      throw new RangeError('Unsupported synthetic demand scenario.');
    }
    if (input.fleetSource !== 'SYNTHETIC_DEMO' && input.fleetSource !== 'OFFLINE_FIXTURE') {
      throw new RangeError('Fleet source must be an explicit offline source.');
    }
    if (!Array.isArray(input.fleetSnapshot)) throw new TypeError('An offline fleet snapshot is required.');
    if (input.demandOverride) {
      const override = input.demandOverride;
      if (override.datasetId !== 'DATASET_03' || !override.sourceReference.trim()
        || !/^[a-f0-9]{64}$/i.test(override.sourceSha256)
        || override.operatingDate !== input.operatingPeriod.operatingDate || override.hour !== input.operatingPeriod.hour
        || !Number.isFinite(override.predictedPassengersPerTrainLoadWindow) || override.predictedPassengersPerTrainLoadWindow < 0
        || !override.peakRouteId.trim() || !override.peakSectionId.trim()
        || !override.aggregationMethod.trim() || !override.assumption.trim()) {
        throw new RangeError('Synthetic OD demand override must match the selected period and carry valid Dataset 03 provenance.');
      }
    }
    if (input.fleetSource === 'SYNTHETIC_DEMO'
      && input.fleetSnapshot.some((train) => train.dataProvenance !== 'SYNTHETIC_DEMO')) {
      throw new RangeError('SYNTHETIC_DEMO source requires every train record to carry synthetic-demo provenance.');
    }
    const depot = copy(input.depot ?? this.depotDefault);
    if (!Number.isInteger(depot.totalCapacity) || depot.totalCapacity <= 0
      || !Number.isInteger(depot.minStandbyBuffer) || depot.minStandbyBuffer < 0) {
      throw new RangeError('Depot deployment capacity and standby target must be valid non-negative integer limits.');
    }
    const fleetSnapshot = copy([...input.fleetSnapshot]);
    const fleetSnapshotReference = createFleetSnapshotReference(fleetSnapshot);
    const simulationId = `marl-sim-v${DETERMINISTIC_MARL_ENV_VERSION}:${input.scenario}:${input.randomSeed}:${input.operatingPeriod.start}:${stableHash(fleetSnapshotReference)}:${stableHash(JSON.stringify(depot))}`;
    this.state = {
      environmentVersion: DETERMINISTIC_MARL_ENV_VERSION,
      simulationId,
      scenario: input.scenario,
      randomSeed: input.randomSeed,
      randomnessUsed: false,
      fleetSource: input.fleetSource,
      fleetSnapshotReference,
      fleetSnapshot,
      depot,
      episodeStartPeriod: copy(input.operatingPeriod),
      periodIndex: 0,
      currentOperatingPeriod: copy(input.operatingPeriod),
      currentDemandCandidate: null,
      currentBaselineRequirement: null,
      currentEligibilityResults: [],
      currentRequestedDeploymentTrainCount: null,
      currentRequestedStandbyCount: null,
      currentServiceRequest: null,
      currentFleetFeasibilityResponse: null,
      currentDeploymentTrainIds: [],
      currentStandbyTrainIds: [],
      phase: 'SERVICE',
      terminated: false,
      previousAssignments: null,
      completedSteps: [],
      fleetConditionsChanged: false,
      simulated: true,
    };
    this.decision = null;
    this.demandOverride = input.demandOverride ?? null;
    this.context = null;
    try {
      this.context = this.buildPeriodContext();
    } catch (error) {
      this.state = null;
      this.context = null;
      this.decision = null;
      this.demandOverride = null;
      throw error;
    }
    return this.response(null);
  }

  getState(): DeterministicMarlEnvironmentState {
    return copy(this.requireState());
  }

  observeServiceAgent(): ServiceAgentObservation {
    const state = this.requireState();
    if (state.phase !== 'SERVICE') throw new Error('Service observation is available only at the start of a period.');
    const context = this.requireContext();
    const readiness = context.fleetProposal.result;
    if (!readiness) throw new Error('Fleet readiness is unavailable for this simulation period.');
    return {
      environmentVersion: DETERMINISTIC_MARL_ENV_VERSION,
      simulationId: state.simulationId,
      periodIndex: state.periodIndex,
      operatingPeriod: copy(state.currentOperatingPeriod),
      scenario: state.scenario,
      demand: copy(context.demand),
      baselineRequirement: copy(context.baselineRequirement),
      eligibleDeploymentCandidateCount: readiness.eligibleTrainIds.length,
      totalFleetCount: state.fleetSnapshot.length,
      eligibleStandbyCandidateCount: readiness.standbyEligibleTrainIds.length,
      unavailableTrainCount: state.fleetSnapshot.filter((train) => train.operationalStatus !== undefined
        && train.operationalStatus !== 'AVAILABLE').length,
      maintenanceDueTrainCount: state.fleetSnapshot.filter((train) => train.maintenanceStatus === 'DUE' || train.maintenanceStatus === 'OVERDUE').length,
      restrictedTrainCount: state.fleetSnapshot.filter((train) => (train.activeRestrictions?.length ?? 0) > 0).length,
      unverifiedTrainCount: state.fleetSnapshot.filter((train) => train.verificationStatus !== 'VERIFIED').length,
      nominalPassengerCapacityPerTrain: state.depot.nominalTrainCapacity,
      comfortFactor: state.depot.comfortFactor,
      maximumDeploymentRequest: state.depot.totalCapacity,
      previousAssignments: copy(state.previousAssignments),
    };
  }

  observeFleetAgent(): FleetAgentObservation {
    const state = this.requireState();
    const context = this.requireContext();
    const decision = this.decision;
    if (!decision || (state.phase !== 'DEPLOYMENT' && state.phase !== 'STANDBY')) {
      throw new Error('Fleet observation is available only after a valid Service action.');
    }
    const phase = state.phase;
    const selected = new Set([...decision.deployedTrainIds, ...decision.standbyTrainIds]);
    const candidateIds = phase === 'DEPLOYMENT'
      ? context.fleetProposal.result?.eligibleTrainIds ?? []
      : context.fleetProposal.result?.standbyEligibleTrainIds ?? [];
    const legalTrainIds = candidateIds.filter((trainId) => !selected.has(trainId));
    const deploymentEligible = new Set(context.fleetProposal.result?.eligibleTrainIds ?? []);
    const standbyEligible = new Set(context.fleetProposal.result?.standbyEligibleTrainIds ?? []);
    const eligibilityById = new Map((context.fleetProposal.result?.eligibilityResults ?? []).map((item) => [item.trainId, item]));
    const legalSet = new Set(legalTrainIds);
    const selectedDeployment = new Set(decision.deployedTrainIds);
    const selectedStandby = new Set(decision.standbyTrainIds);
    const candidates = state.fleetSnapshot.map((train) => {
      const eligibility = eligibilityById.get(train.trainId);
      const mileageValid = typeof train.mileage === 'number' && Number.isFinite(train.mileage) && train.mileage >= 0;
      const limitValid = typeof train.mileageLimitKm === 'number' && Number.isFinite(train.mileageLimitKm) && train.mileageLimitKm > 0;
      return {
        trainId: train.trainId,
        trainType: typeof train.trainType === 'string' ? train.trainType : null,
        mileageKm: mileageValid ? train.mileage : null,
        mileageValueStatus: mileageValid ? 'VALID' as const : train.mileage === null || train.mileage === undefined ? 'MISSING' as const : 'INVALID' as const,
        mileageLimitKm: limitValid ? train.mileageLimitKm ?? null : null,
        mileageLimitStatus: limitValid ? 'VALID' as const : train.mileageLimitKm === null || train.mileageLimitKm === undefined ? 'MISSING' as const : 'INVALID' as const,
        operationalStatus: train.operationalStatus ?? null,
        operationalReadiness: typeof train.operationalReadiness === 'boolean' ? train.operationalReadiness : null,
        maintenanceStatus: train.maintenanceStatus ?? null,
        cleaningStatus: train.cleaningStatus ?? null,
        certificateStatus: train.fitnessCertificate?.status ?? null,
        currentAssignment: copy(train.currentAssignment ?? null),
        eligibleForDeployment: deploymentEligible.has(train.trainId),
        eligibleForStandby: standbyEligible.has(train.trainId),
        selectedForDeployment: selectedDeployment.has(train.trainId),
        selectedForStandby: selectedStandby.has(train.trainId),
        legalForCurrentPhase: legalSet.has(train.trainId),
        eligibilityDataAvailable: eligibility !== undefined,
        activeRestriction: (train.activeRestrictions ?? []).some((restriction) => restriction.active),
        criticalMaintenanceRestriction: (train.activeRestrictions ?? []).some((restriction) => restriction.active && restriction.criticalMaintenance === true),
        eligibilityReasonCodes: eligibility?.rejectionReasons.map((reason) => reason.code) ?? [],
      };
    });
    return {
      environmentVersion: DETERMINISTIC_MARL_ENV_VERSION,
      simulationId: state.simulationId,
      periodIndex: state.periodIndex,
      operatingPeriod: copy(state.currentOperatingPeriod),
      phase,
      serviceRequest: copy(decision.request),
      feasibilityResponse: copy(decision.feasibility),
      requestedDeploymentTrainCount: decision.requestedDeploymentTrainCount,
      requestedStandbyCount: decision.requestedStandbyCount,
      maximumFleetCount: state.fleetSnapshot.length,
      baselineRequiredDeploymentTrainCount: decision.baselineRequirement.requiredDeploymentTrains,
      serviceAction: decision.action,
      eligibleDeploymentCandidateIds: [...(context.fleetProposal.result?.eligibleTrainIds ?? [])],
      eligibleStandbyCandidateIds: [...(context.fleetProposal.result?.standbyEligibleTrainIds ?? [])],
      eligibilityResults: copy(context.fleetProposal.result?.eligibilityResults ?? []),
      selectedDeploymentTrainIds: [...decision.deployedTrainIds],
      selectedStandbyTrainIds: [...decision.standbyTrainIds],
      legalTrainIds,
      candidates,
    };
  }

  step(action: DeterministicMarlAction): DeterministicMarlStepResult {
    const state = this.requireState();
    if (state.terminated) throw new Error('The 24-hour simulation episode has terminated. Reset before stepping again.');
    if (action.type === 'SERVICE') return this.applyServiceAction(action.action);
    return this.applyFleetAction(action);
  }

  private applyServiceAction(action: ServiceRequirementAction): DeterministicMarlStepResult {
    const state = this.requireState();
    const context = this.requireContext();
    if (state.phase !== 'SERVICE') throw new Error('A Service action is not valid during Fleet selection.');
    if (!['KEEP_REQUIREMENT', 'REQUEST_ONE_FEWER', 'REQUEST_ONE_MORE'].includes(action)) {
      throw new RangeError('Unsupported Service action.');
    }
    const service = runServicePlanningAgent({
      snapshotId: context.snapshotId,
      evidence: context.evidence,
      payload: {
        demandCandidate: context.demand,
        eligibleTrainCount: context.fleetProposal.result?.eligibleTrainIds.length ?? 0,
        depot: state.depot,
      },
    });
    if (service.status !== 'READY' || !service.result) {
      throw new Error(service.blockingReasons.join(' ') || 'Service requirement could not be calculated.');
    }
    const baseline = service.result.requirement;
    const delta = action === 'REQUEST_ONE_FEWER' ? -1 : action === 'REQUEST_ONE_MORE' ? 1 : 0;
    const unboundedRequest = baseline.requiredDeploymentTrains + delta;
    const requestedDeploymentTrainCount = Math.max(0, Math.min(state.depot.totalCapacity, unboundedRequest));
    const requestedStandbyCount = baseline.configuredStandbyTrains;
    const requestWasClamped = requestedDeploymentTrainCount !== unboundedRequest;
    const runId = state.simulationId;
    const candidate = service.result.demandCandidate;
    const request: ServiceToFleetRequest = {
      messageId: `${runId}:period:${state.periodIndex}:service-to-fleet`,
      planningRunId: runId,
      snapshotId: context.snapshotId,
      fleetSnapshotReference: state.fleetSnapshotReference,
      operatingPeriod: copy(state.currentOperatingPeriod),
      agent: 'SERVICE_PLANNING',
      status: 'READY',
      result: {
        requestedDeploymentTrainCount,
        requestedStandbyCount,
        demandSourceReference: candidate.sourceReference,
        demandProvenance: candidate.provenance,
        demandMeasure: candidate.demandMeasure,
        demandQualityStatus: candidate.qualityStatus,
        capacityAssumptions: copy(service.result.assumptions),
      },
      evidence: [
        ...context.evidence,
        { source: 'Synthetic Demand Agent', reference: candidate.sourceReference, detail: `${candidate.demandMeasure} · ${candidate.provenance}` },
      ],
      warnings: requestWasClamped
        ? [{ code: 'REQUEST_CLAMPED', message: 'The requested count was clamped to the configured depot capacity.', severity: 'WARNING' }]
        : [],
      blockingReasons: [],
    };
    const feasibility = runFleetFeasibilityAgent(request, state.fleetSnapshot, context.fleetProposal);
    if (!feasibility.result || feasibility.status === 'BLOCKED' || feasibility.status === 'ERROR') {
      throw new Error(feasibility.blockingReasons.join(' ') || 'Fleet feasibility could not be evaluated.');
    }
    this.decision = {
      action,
      baselineRequirement: copy(baseline),
      requestedDeploymentTrainCount,
      requestedStandbyCount,
      requestWasClamped,
      request,
      feasibility,
      deployedTrainIds: [],
      standbyTrainIds: [],
    };
    state.currentRequestedDeploymentTrainCount = requestedDeploymentTrainCount;
    state.currentRequestedStandbyCount = requestedStandbyCount;
    state.currentServiceRequest = copy(request);
    state.currentFleetFeasibilityResponse = copy(feasibility);
    state.currentDeploymentTrainIds = [];
    state.currentStandbyTrainIds = [];
    if (requestedDeploymentTrainCount > 0) state.phase = 'DEPLOYMENT';
    else if (requestedStandbyCount > 0) state.phase = 'STANDBY';
    else return this.completeCurrentPeriod();
    return this.response(null);
  }

  private applyFleetAction(action: SimulationFleetSelection): DeterministicMarlStepResult {
    const state = this.requireState();
    const decision = this.decision;
    if (!decision) throw new Error('A Service action must precede Fleet selection.');
    if (state.phase !== action.phase) throw new Error(`Fleet action phase ${action.phase} does not match environment phase ${state.phase}.`);
    if (action.trainId === null) {
      if (state.phase === 'DEPLOYMENT') {
        state.phase = 'STANDBY';
        if (decision.requestedStandbyCount === 0) return this.completeCurrentPeriod();
        return this.response(null);
      }
      return this.completeCurrentPeriod();
    }
    const observation = this.observeFleetAgent();
    if (!observation.legalTrainIds.includes(action.trainId)) {
      throw new RangeError(`Train ${action.trainId} is not legal for ${state.phase.toLowerCase()} selection in this period.`);
    }
    if (state.phase === 'DEPLOYMENT') {
      decision.deployedTrainIds.push(action.trainId);
      state.currentDeploymentTrainIds = [...decision.deployedTrainIds];
      if (decision.deployedTrainIds.length >= decision.requestedDeploymentTrainCount) {
        state.phase = 'STANDBY';
        if (decision.requestedStandbyCount === 0) return this.completeCurrentPeriod();
      }
      return this.response(null);
    }
    decision.standbyTrainIds.push(action.trainId);
    state.currentStandbyTrainIds = [...decision.standbyTrainIds];
    if (decision.standbyTrainIds.length >= decision.requestedStandbyCount) return this.completeCurrentPeriod();
    return this.response(null);
  }

  private completeCurrentPeriod(): DeterministicMarlStepResult {
    const state = this.requireState();
    const context = this.requireContext();
    const decision = this.decision;
    if (!decision) throw new Error('Cannot complete a period without Service and Fleet decisions.');
    const deployed = new Set(decision.deployedTrainIds);
    const standby = new Set(decision.standbyTrainIds);
    const maintenance = state.fleetSnapshot.filter((train) => {
      const reasons = context.fleetProposal.result?.eligibilityResults.find((item) => item.trainId === train.trainId)?.rejectionReasons ?? [];
      return train.operationalStatus === 'MAINTENANCE' || reasons.some((reason) =>
        ['UNDER_MAINTENANCE', 'MAINTENANCE_DUE', 'MAINTENANCE_OVERDUE', 'CRITICAL_MAINTENANCE'].includes(reason.code));
    }).map((train) => train.trainId);
    const maintenanceIds = new Set(maintenance);
    const unassignedTrainIds = state.fleetSnapshot
      .map((train) => train.trainId)
      .filter((trainId) => !deployed.has(trainId) && !standby.has(trainId) && !maintenanceIds.has(trainId));
    const demandCompatible = context.demand.compatibleWithTrainPlanning
      && context.demand.demandMeasure === 'PASSENGERS_PER_TRAIN_LOAD_WINDOW';
    const forecastedDemand = demandCompatible ? context.demand.predictedDemand : null;
    const effectiveCapacity = decision.baselineRequirement.effectivePassengerCapacityPerTrain;
    const deploymentShortage = Math.max(0, decision.requestedDeploymentTrainCount - decision.deployedTrainIds.length);
    const standbyShortage = Math.max(0, decision.requestedStandbyCount - decision.standbyTrainIds.length);
    const selectedTrainIds = [...decision.deployedTrainIds, ...decision.standbyTrainIds];
    const eligibilityById = new Map(context.fleetProposal.result?.eligibilityResults.map((item) => [item.trainId, item]) ?? []);
    const selectedTrainWithEligibilityWarningsCount = selectedTrainIds
      .filter((trainId) => (eligibilityById.get(trainId)?.warnings.length ?? 0) > 0).length;
    const result: SimulationStepResult = {
      environmentVersion: DETERMINISTIC_MARL_ENV_VERSION,
      simulationId: state.simulationId,
      periodIndex: state.periodIndex,
      operatingPeriod: copy(state.currentOperatingPeriod),
      scenario: state.scenario,
      demandSource: context.demand.sourceReference,
      demandMeasure: context.demand.demandMeasure,
      demandProvenance: context.demand.provenance,
      demandQualityStatus: context.demand.qualityStatus,
      serviceRequest: copy(decision.request),
      fleetFeasibilityResponse: copy(decision.feasibility),
      forecastedDemand,
      demandShortfall: forecastedDemand === null ? null : Math.max(0, forecastedDemand - decision.deployedTrainIds.length * effectiveCapacity),
      demandCoverageRatio: forecastedDemand === null ? null : forecastedDemand === 0
        ? 1
        : Math.min(1, decision.deployedTrainIds.length * effectiveCapacity / forecastedDemand),
      baselineRequiredDeploymentTrainCount: decision.baselineRequirement.requiredDeploymentTrains,
      requestedDeploymentTrainCount: decision.requestedDeploymentTrainCount,
      actualDeploymentTrainCount: decision.deployedTrainIds.length,
      deploymentShortage,
      baselineDeploymentShortage: Math.max(0, decision.baselineRequirement.requiredDeploymentTrains - decision.deployedTrainIds.length),
      requestedStandbyCount: decision.requestedStandbyCount,
      actualStandbyCount: decision.standbyTrainIds.length,
      standbyShortage,
      deployedTrainIds: [...decision.deployedTrainIds],
      standbyTrainIds: [...decision.standbyTrainIds],
      eligibleDeploymentCandidateIds: [...(context.fleetProposal.result?.eligibleTrainIds ?? [])],
      eligibleStandbyCandidateIds: [...(context.fleetProposal.result?.standbyEligibleTrainIds ?? [])],
      eligibilityResults: copy(context.fleetProposal.result?.eligibilityResults ?? []),
      selectedTrainWithEligibilityWarningsCount,
      selectedTrainCount: selectedTrainIds.length,
      maintenanceTrainIds: maintenance,
      unassignedTrainIds,
      effectivePassengerCapacityPerTrain: effectiveCapacity,
      requestWasClamped: decision.requestWasClamped,
      fleetConditionsChanged: false,
      deterministicBaseline: this.deterministicBaseline(context),
      simulated: true,
    };
    state.completedSteps.push(result);
    state.previousAssignments = {
      period: copy(result.operatingPeriod),
      baselineRequiredDeploymentTrainCount: result.baselineRequiredDeploymentTrainCount,
      requestedDeploymentTrainCount: result.requestedDeploymentTrainCount,
      deployedTrainIds: [...result.deployedTrainIds],
      standbyTrainIds: [...result.standbyTrainIds],
      maintenanceTrainIds: [...result.maintenanceTrainIds],
      deploymentShortage: result.deploymentShortage,
      standbyShortage: result.standbyShortage,
      demandMeasure: result.demandMeasure,
      forecastedDemand: result.forecastedDemand,
      demandCoverageRatio: result.demandCoverageRatio,
    };
    state.periodIndex += 1;
    this.decision = null;
    if (state.periodIndex >= MARL_SIMULATION_HORIZON_HOURS) {
      state.phase = 'TERMINATED';
      state.terminated = true;
      return this.response(result);
    }
    state.currentOperatingPeriod = periodForIndex(
      state.episodeStartPeriod.operatingDate!,
      state.episodeStartPeriod.hour!,
      state.periodIndex,
    );
    state.phase = 'SERVICE';
    this.context = this.buildPeriodContext();
    return this.response(result);
  }

  private deterministicBaseline(context: PeriodContext): DeterministicBaselineSummary {
    const state = this.requireState();
    const hour = state.currentOperatingPeriod.hour ?? 0;
    const operatingDate = state.currentOperatingPeriod.operatingDate ?? DEMO_OPERATING_DATE;
    const plan = executeInductionPlanning(state.fleetSnapshot, hour, state.depot, {
      operatingDate,
      scenario: state.scenario,
      demandCycles: context.demandCycles,
    });
    return {
      requiredDeploymentTrainCount: plan.requiredTrains,
      deployedTrainIds: [...plan.deployedTrainIds],
      standbyTrainIds: [...plan.standbyTrainIds],
      deploymentShortage: Math.max(0, plan.requiredTrains - plan.deployedTrainIds.length),
      standbyShortage: Math.max(0, state.depot.minStandbyBuffer - plan.standbyTrainIds.length),
    };
  }

  private buildPeriodContext(): PeriodContext {
    const state = this.requireState();
    const snapshotId = `${state.simulationId}:period:${state.periodIndex}`;
    const evidence: AgentEvidence[] = [{
      source: 'Offline simulation fixture',
      reference: state.fleetSnapshotReference,
      detail: `${state.fleetSource} · ${state.currentOperatingPeriod.start} · ${state.scenario} · seed ${state.randomSeed}`,
    }];
    const demand = runSyntheticDemandAgent({
      snapshotId,
      evidence,
      payload: {
        fleet: state.fleetSnapshot,
        depot: state.depot,
        operatingDate: state.currentOperatingPeriod.operatingDate!,
        selectedHour: state.currentOperatingPeriod.hour!,
        scenario: state.scenario,
      },
    });
    if (!demand.result?.activeCycle || !demand.result.candidate) {
      throw new Error(demand.blockingReasons.join(' ') || 'Synthetic demand is unavailable for the simulation period.');
    }
    let demandCandidate = demand.result.candidate;
    let demandCycles = demand.result.demandCycles;
    if (this.demandOverride) {
      const override = this.demandOverride;
      const baseCycle = demand.result.activeCycle;
      if (!baseCycle.demandForecast) throw new Error('The synthetic demand cycle has no forecast to adapt.');
      const forecast = {
        ...baseCycle.demandForecast,
        predictedDemand: override.predictedPassengersPerTrainLoadWindow,
        forecastTimestamp: state.currentOperatingPeriod.start,
        modelName: 'Dataset 03 synthetic OD route-section peak profile',
        dataProvenance: 'SYNTHETIC' as const,
        demandMeasure: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW' as const,
        operatingPeriod: copy(state.currentOperatingPeriod),
        warnings: [...baseCycle.demandForecast.warnings, override.assumption],
      };
      demandCandidate = {
        ...demandCandidate,
        sourceLabel: 'Dataset 03 synthetic OD-derived route-section peak',
        sourceReference: override.sourceReference,
        provenance: 'SYNTHETIC',
        demandMeasure: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW',
        operatingPeriod: copy(state.currentOperatingPeriod),
        forecastTimestamp: state.currentOperatingPeriod.start,
        predictionHorizon: 'synthetic hourly OD overlap profile; not operational occupancy',
        predictedDemand: override.predictedPassengersPerTrainLoadWindow,
        forecast,
        compatibleWithTrainPlanning: true,
        qualityStatus: 'NOT_APPLICABLE',
      };
      demandCycles = [...demandCycles];
      demandCycles[state.currentOperatingPeriod.hour!] = {
        ...baseCycle,
        predictedDemand: override.predictedPassengersPerTrainLoadWindow,
        demandForecast: forecast,
      };
    }
    const fleetProposal = runFleetAgent({
      snapshotId,
      evidence,
      payload: { fleet: state.fleetSnapshot, operatingPeriod: state.currentOperatingPeriod },
    });
    if (!fleetProposal.result) {
      throw new Error(fleetProposal.blockingReasons.join(' ') || 'Fleet eligibility could not be evaluated for the simulation period.');
    }
    const service = runServicePlanningAgent({
      snapshotId,
      evidence,
      payload: {
        demandCandidate,
        eligibleTrainCount: fleetProposal.result.eligibleTrainIds.length,
        depot: state.depot,
      },
    });
    if (!service.result) throw new Error(service.blockingReasons.join(' ') || 'Service requirement is unavailable.');
    if (this.demandOverride) {
      const index = state.currentOperatingPeriod.hour!;
      demandCycles[index] = {
        ...demandCycles[index],
        requiredTrains: service.result.requirement.requiredDeploymentTrains,
        trainRequirement: service.result.requirement,
      };
    }
    state.currentDemandCandidate = copy(demandCandidate);
    state.currentBaselineRequirement = copy(service.result.requirement);
    state.currentEligibilityResults = copy(fleetProposal.result?.eligibilityResults ?? []);
    state.currentRequestedDeploymentTrainCount = null;
    state.currentRequestedStandbyCount = null;
    state.currentServiceRequest = null;
    state.currentFleetFeasibilityResponse = null;
    state.currentDeploymentTrainIds = [];
    state.currentStandbyTrainIds = [];
    return {
      snapshotId,
      evidence,
      demand: demandCandidate,
      demandCycles,
      baselineRequirement: service.result.requirement,
      fleetProposal,
    };
  }

  private response(completedStep: SimulationStepResult | null): DeterministicMarlStepResult {
    const state = this.requireState();
    const serviceObservation = state.phase === 'SERVICE' ? this.observeServiceAgent() : null;
    const fleetObservation = state.phase === 'DEPLOYMENT' || state.phase === 'STANDBY' ? this.observeFleetAgent() : null;
    return {
      state: this.getState(),
      serviceObservation,
      fleetObservation,
      completedStep: copy(completedStep),
      terminated: state.terminated,
    };
  }

  private requireState(): DeterministicMarlEnvironmentState {
    if (!this.state) throw new Error('Reset the simulation environment before observing or stepping.');
    return this.state;
  }

  private requireContext(): PeriodContext {
    if (!this.context) throw new Error('Simulation period context is unavailable.');
    return this.context;
  }
}

