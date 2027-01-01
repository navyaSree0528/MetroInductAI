import type { DemandForecastRunResult } from './demandForecastApi';
import { calculateDemandTrainRequirement } from './demandRequirementService';
import { adaptDemandForecastForAllocation } from './demandAllocationAdapter';
import { calculateFleetMaintenanceMetrics } from './fleetMaintenanceMetrics';
import {
  executeInductionPlanning,
  generate24HourCycles,
} from './aiInductionEngine';
import { evaluateTrainEligibility } from './trainEligibility';
import type {
  AgentEvidence,
  AgentInput,
  AgentProposal,
  AgentStatus,
  AgentWarning,
  DemandAgentDetails,
  DemandAgentProposal,
  DemandCandidate,
  DemandForecastResult,
  DemandTrainRequirementConfig,
  DepotConfig,
  FleetReadinessDetails,
  FleetReadinessProposal,
  FleetFeasibilityResponse,
  FleetFeasibilityResult,
  FleetSnapshotReference,
  HourlyDemandCycle,
  OperatingPeriod,
  ServiceToFleetRequest,
  SchedulingDetails,
  SchedulingProposal,
  ServiceRequirementDetails,
  ServiceRequirementProposal,
  TrainSet,
  DemandForecastScenario,
} from '../types';

const warning = (code: string, message: string): AgentWarning => ({ code, message, severity: 'WARNING' });

function proposal<TResult>(
  agent: AgentProposal<TResult>['agent'],
  snapshotId: string,
  status: AgentStatus,
  result: TResult | null,
  inputEvidence: AgentEvidence[],
  warnings: AgentWarning[] = [],
  blockingReasons: string[] = [],
): AgentProposal<TResult> {
  return { agent, snapshotId, status, result, inputEvidence, warnings, blockingReasons };
}

function isValidPeriod(period: OperatingPeriod | null): period is OperatingPeriod {
  return Boolean(period && Number.isFinite(Date.parse(period.start)) && Number.isFinite(Date.parse(period.end)) && Date.parse(period.start) < Date.parse(period.end));
}

function candidateFromForecast(
  forecast: DemandForecastResult,
  sourceKind: DemandCandidate['sourceKind'],
  sourceLabel: string,
  sourceReference: string,
  qualityStatus: DemandCandidate['qualityStatus'] = 'NOT_APPLICABLE',
): DemandCandidate {
  const compatible = isValidPeriod(forecast.operatingPeriod)
    && adaptDemandForecastForAllocation(forecast, forecast.operatingPeriod).status === 'READY';
  return {
    sourceKind,
    sourceLabel,
    sourceReference,
    provenance: forecast.dataProvenance,
    demandMeasure: forecast.demandMeasure ?? 'UNKNOWN',
    operatingPeriod: isValidPeriod(forecast.operatingPeriod) ? forecast.operatingPeriod : null,
    forecastTimestamp: Number.isFinite(Date.parse(forecast.forecastTimestamp)) ? forecast.forecastTimestamp : null,
    predictionHorizon: 'one-hour operating window',
    predictedDemand: Number.isFinite(forecast.predictedDemand) && forecast.predictedDemand >= 0 ? forecast.predictedDemand : null,
    forecast,
    compatibleWithTrainPlanning: compatible,
    qualityStatus,
  };
}

export interface SyntheticDemandAgentInput {
  fleet: TrainSet[];
  depot: DepotConfig;
  operatingDate: string;
  selectedHour: number;
  scenario: DemandForecastScenario;
}

/** Wraps the current synthetic 24-hour forecaster without changing its values or rules. */
export function runSyntheticDemandAgent(input: AgentInput<SyntheticDemandAgentInput>): DemandAgentProposal {
  const { snapshotId, payload, evidence } = input;
  if (!snapshotId.trim() || !Number.isInteger(payload.selectedHour) || payload.selectedHour < 0 || payload.selectedHour > 23) {
    return proposal<DemandAgentDetails>('DEMAND', snapshotId, 'BLOCKED', null, evidence, [], ['A valid snapshot ID and operating hour from 0 through 23 are required.']);
  }
  try {
    const demandCycles = generate24HourCycles(payload.fleet, payload.depot, {
      operatingDate: payload.operatingDate,
      scenario: payload.scenario,
    });
    const activeCycle = demandCycles[payload.selectedHour];
    const forecast = activeCycle?.demandForecast;
    if (!activeCycle || !forecast) {
      return proposal<DemandAgentDetails>('DEMAND', snapshotId, 'BLOCKED', null, evidence, [], ['The selected synthetic demand cycle is unavailable.']);
    }
    const candidate = candidateFromForecast(
      forecast,
      'SYNTHETIC_SCENARIO',
      'Synthetic 24-hour scenario',
      `synthetic:${payload.operatingDate}:${payload.scenario}:${payload.selectedHour}`,
    );
    if (!candidate.compatibleWithTrainPlanning) {
      return proposal('DEMAND', snapshotId, 'BLOCKED', { candidate, demandCycles, activeCycle }, evidence, [], [
        'The synthetic demand result is missing a valid period, finite demand, or the explicit passenger-per-train-load-window measure.',
      ]);
    }
    const warnings = forecast.warnings.map((message, index) => warning(`DEMAND_SOURCE_WARNING_${index + 1}`, message));
    return proposal('DEMAND', snapshotId, 'READY', { candidate, demandCycles, activeCycle }, evidence, warnings);
  } catch (error) {
    return proposal<DemandAgentDetails>('DEMAND', snapshotId, 'ERROR', null, evidence, [], [
      error instanceof Error ? error.message : 'Synthetic demand generation failed.',
    ]);
  }
}

/** Exposes XGBoost station-series output for review, but never aggregates or makes it plannable. */
export function classifyXgboostDemand(input: AgentInput<DemandForecastRunResult>): DemandAgentProposal {
  const run = input.payload;
  const qualityStatus: DemandCandidate['qualityStatus'] = run.source.validation_status === 'INVALID'
    || run.source.quality_gate.status === 'BLOCKED'
    ? 'INVALID'
    : run.source.validation_status === 'NEEDS_REVIEW' || run.source.quality_gate.status === 'NEEDS_REVIEW'
      ? 'NEEDS_REVIEW'
      : 'VALID';
  const candidate: DemandCandidate = {
    sourceKind: 'XGBOOST_STATION_SERIES',
    sourceLabel: run.source.dataset_designation,
    sourceReference: `${run.prediction_run_id}:${run.source.source_sha256}`,
    provenance: 'MODEL_GENERATED',
    demandMeasure: run.demand_measure,
    operatingPeriod: null,
    forecastTimestamp: run.forecasts.length > 0
      && run.forecasts.every((row) => row.predicted_timestamp_utc === run.forecasts[0].predicted_timestamp_utc)
      ? run.forecasts[0].predicted_timestamp_utc
      : null,
    predictionHorizon: run.prediction_scope,
    predictedDemand: null,
    forecast: null,
    compatibleWithTrainPlanning: false,
    qualityStatus,
    seriesCount: run.series_predicted,
  };
  const evidence: AgentEvidence[] = [
    ...input.evidence,
    { source: 'XGBoost inference API', reference: run.prediction_run_id, detail: `${run.model.run_id} · ${run.model.artifact} · schema ${run.model.feature_schema_version}` },
    { source: 'Uploaded dataset', reference: run.source.source_sha256, detail: `${run.source.source_filename} · ${run.source.validation_status} · ${run.source.observed_hourly_coverage_percent}% coverage` },
  ];
    return proposal('DEMAND', input.snapshotId, 'BLOCKED', { candidate, demandCycles: [], activeCycle: null }, evidence,
    [warning('STATION_ENTRIES_NOT_TRAIN_LOAD', 'XGBoost values are per-station/route passenger entries per hour; they are not train onboard load or a validated system total.')],
    ['A validated conversion to PASSENGERS_PER_TRAIN_LOAD_WINDOW is unavailable.']);
}

const MAINTENANCE_DUE_CODES = new Set(['MAINTENANCE_DUE', 'MAINTENANCE_OVERDUE']);
const RESTRICTION_CODES = new Set(['ACTIVE_RESTRICTION', 'CRITICAL_MAINTENANCE', 'UNDER_MAINTENANCE']);
const AVAILABLE_STATUSES = new Set(['AVAILABLE', 'STANDBY', 'DEPOT_STATIONARY']);

export interface FleetAgentInput {
  fleet: TrainSet[];
  operatingPeriod: OperatingPeriod;
}

function canonicalValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'number' && !Number.isFinite(value)) return `number:${String(value)}`;
  if (typeof value !== 'object') return JSON.stringify(value) ?? `${typeof value}:${String(value)}`;
  if (Array.isArray(value)) return `[${value.map(canonicalValue).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalValue(record[key])}`).join(',')}}`;
}

/** Exact content token for cross-agent consistency; not proof of source freshness or immutability. */
export function createFleetSnapshotReference(fleet: readonly TrainSet[]): FleetSnapshotReference {
  const orderedFleet = [...fleet].sort((left, right) => left.trainId.localeCompare(right.trainId));
  return `fleet-content-v1:${canonicalValue(orderedFleet)}`;
}

/** Reuses the one eligibility evaluator; this agent only classifies its results. */
export function runFleetAgent(input: AgentInput<FleetAgentInput>): FleetReadinessProposal {
  const { fleet, operatingPeriod } = input.payload;
  if (!input.snapshotId.trim() || !isValidPeriod(operatingPeriod)) {
    return proposal<FleetReadinessDetails>('FLEET', input.snapshotId, 'BLOCKED', null, input.evidence, [], ['A valid snapshot ID and operating period are required.']);
  }
  const ids = fleet.map((train) => train.trainId.trim().toLocaleUpperCase());
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    return proposal<FleetReadinessDetails>('FLEET', input.snapshotId, 'BLOCKED', null, input.evidence, [], ['Fleet train IDs must be non-empty and unique for this planning snapshot.']);
  }
  const eligibilityResults = fleet.map((train) => evaluateTrainEligibility(train, operatingPeriod));
  const resultById = new Map(eligibilityResults.map((result) => [result.trainId, result]));
  const eligibleTrainIds = fleet.filter((train) => resultById.get(train.trainId)?.eligibleForDeployment).map((train) => train.trainId);
  const standbyEligibleTrainIds = fleet.filter((train) => resultById.get(train.trainId)?.eligibleForStandby).map((train) => train.trainId);
  const ineligibleTrainIds = fleet.filter((train) => !resultById.get(train.trainId)?.eligibleForDeployment).map((train) => train.trainId);
  const unavailableTrainIds = fleet.filter((train) => !train.operationalStatus || !AVAILABLE_STATUSES.has(train.operationalStatus)).map((train) => train.trainId);
  const maintenanceDueTrainIds = fleet.filter((train) => train.maintenanceStatus === 'DUE' || train.maintenanceStatus === 'OVERDUE'
    || resultById.get(train.trainId)?.rejectionReasons.some((reason) => MAINTENANCE_DUE_CODES.has(reason.code))).map((train) => train.trainId);
  const restrictedTrainIds = fleet.filter((train) => (train.activeRestrictions ?? []).some((restriction) => restriction.active)
    || resultById.get(train.trainId)?.rejectionReasons.some((reason) => RESTRICTION_CODES.has(reason.code))).map((train) => train.trainId);
  const unverifiedTrainIds = fleet.filter((train) => train.verificationStatus !== 'VERIFIED').map((train) => train.trainId);
  const result: FleetReadinessDetails = {
    operatingPeriod,
    totalTrainCount: fleet.length,
    eligibleTrainIds,
    standbyEligibleTrainIds,
    ineligibleTrainIds,
    unavailableTrainIds,
    maintenanceDueTrainIds,
    restrictedTrainIds,
    unverifiedTrainIds,
    eligibilityResults,
  };
  const warnings = unverifiedTrainIds.length > 0
    ? [warning('FLEET_DATA_UNVERIFIED', `${unverifiedTrainIds.length} fleet record(s) are unverified; eligibility still follows the existing evaluator.`)]
    : [];
  return proposal('FLEET', input.snapshotId, unverifiedTrainIds.length > 0 ? 'NEEDS_REVIEW' : 'READY', result, input.evidence, warnings);
}

/**
 * Answers a Service Agent request from a fresh deterministic eligibility evaluation.
 * Shortages here compare requested counts with candidate counts; final assigned counts
 * and post-selection shortages are reported separately by the scheduler reconciliation.
 */
export function runFleetFeasibilityAgent(
  request: ServiceToFleetRequest,
  fleet: TrainSet[],
  readinessSnapshot?: FleetReadinessProposal,
): FleetFeasibilityResponse {
  const blockingReasons: string[] = [];
  const payload = request.result;
  const currentFleetReference = createFleetSnapshotReference(fleet);
  if (request.agent !== 'SERVICE_PLANNING' || request.status !== 'READY' || !payload) {
    blockingReasons.push('A ready Service Agent request is required for Fleet feasibility evaluation.');
  }
  if (!request.planningRunId.trim() || !request.snapshotId.trim() || !request.messageId.trim()) {
    blockingReasons.push('Planning run, snapshot, and message identities are required.');
  }
  if (request.fleetSnapshotReference !== currentFleetReference) {
    blockingReasons.push('Fleet content differs from the snapshot reference carried by the Service Agent request.');
  }
  if (!Number.isFinite(Date.parse(request.operatingPeriod.start))
    || !Number.isFinite(Date.parse(request.operatingPeriod.end))
    || Date.parse(request.operatingPeriod.start) >= Date.parse(request.operatingPeriod.end)) {
    blockingReasons.push('A valid operating period is required for Fleet feasibility evaluation.');
  }
  if (payload && (!Number.isInteger(payload.requestedDeploymentTrainCount) || payload.requestedDeploymentTrainCount < 0
    || !Number.isInteger(payload.requestedStandbyCount) || payload.requestedStandbyCount < 0)) {
    blockingReasons.push('Requested deployment and standby counts must be non-negative integers.');
  }
  const ids = fleet.map((train) => train.trainId.trim().toLocaleUpperCase());
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    blockingReasons.push('Fleet train IDs must be non-empty and unique for this feasibility response.');
  }
  if (blockingReasons.length > 0 || !payload) {
    return {
      messageId: `${request.messageId}:fleet-response`,
      planningRunId: request.planningRunId,
      snapshotId: request.snapshotId,
      fleetSnapshotReference: currentFleetReference,
      operatingPeriod: request.operatingPeriod,
      agent: 'FLEET',
      status: 'BLOCKED',
      result: null,
      evidence: request.evidence,
      warnings: request.warnings,
      blockingReasons,
    };
  }

  const readiness = readinessSnapshot ?? runFleetAgent({
    snapshotId: request.snapshotId,
    evidence: request.evidence,
    payload: { fleet, operatingPeriod: request.operatingPeriod },
  });
  if (readiness.agent !== 'FLEET' || readiness.snapshotId !== request.snapshotId
    || !readiness.result || readiness.result.operatingPeriod.start !== request.operatingPeriod.start
    || readiness.result.operatingPeriod.end !== request.operatingPeriod.end) {
    return {
      messageId: `${request.messageId}:fleet-response`,
      planningRunId: request.planningRunId,
      snapshotId: request.snapshotId,
      fleetSnapshotReference: currentFleetReference,
      operatingPeriod: request.operatingPeriod,
      agent: 'FLEET',
      status: readiness.status,
      result: null,
      evidence: [...request.evidence, ...readiness.inputEvidence],
      warnings: [...request.warnings, ...readiness.warnings],
      blockingReasons: readiness.blockingReasons.length > 0
        ? readiness.blockingReasons
        : ['Fleet readiness evidence does not match the Service request snapshot and period.'],
    };
  }

  const eligibleDeploymentCandidateIds = [...readiness.result.eligibleTrainIds];
  const eligibleStandbyCandidateIds = [...readiness.result.standbyEligibleTrainIds];
  const deploymentShortage = Math.max(0, payload.requestedDeploymentTrainCount - eligibleDeploymentCandidateIds.length);
  const feasibleDeploymentCount = Math.min(payload.requestedDeploymentTrainCount, eligibleDeploymentCandidateIds.length);
  const standbyOnlyDeploymentCandidates = eligibleDeploymentCandidateIds.filter(
    (trainId) => !eligibleStandbyCandidateIds.includes(trainId),
  ).length;
  const standbyCandidatesAvailableAfterDeployment = Math.max(0, eligibleStandbyCandidateIds.length
    - Math.max(0, feasibleDeploymentCount - standbyOnlyDeploymentCandidates));
  const standbyShortage = Math.max(0, payload.requestedStandbyCount - standbyCandidatesAvailableAfterDeployment);
  const warnings = [...request.warnings, ...readiness.warnings];
  if (deploymentShortage > 0) warnings.push(warning('DEPLOYMENT_CANDIDATE_SHORTAGE', `${deploymentShortage} deployment candidate(s) are unavailable against the requested count.`));
  if (standbyShortage > 0) warnings.push(warning('STANDBY_CANDIDATE_SHORTAGE', `${standbyShortage} standby candidate(s) are unavailable after reserving deployment candidates.`));
  const result: FleetFeasibilityResult = {
    requestMessageId: request.messageId,
    requestedDeploymentTrainCount: payload.requestedDeploymentTrainCount,
    requestedStandbyCount: payload.requestedStandbyCount,
    eligibleDeploymentCandidateIds,
    eligibleStandbyCandidateIds,
    eligibleDeploymentCandidateCount: eligibleDeploymentCandidateIds.length,
    eligibleStandbyCandidateCount: eligibleStandbyCandidateIds.length,
    deploymentShortage,
    standbyCandidatesAvailableAfterDeployment,
    standbyShortage,
  };
  return {
    messageId: `${request.messageId}:fleet-response`,
    planningRunId: request.planningRunId,
    snapshotId: request.snapshotId,
    fleetSnapshotReference: currentFleetReference,
    operatingPeriod: request.operatingPeriod,
    agent: 'FLEET',
    status: deploymentShortage > 0 || standbyShortage > 0 || readiness.status === 'NEEDS_REVIEW' ? 'NEEDS_REVIEW' : 'READY',
    result,
    evidence: [
      ...request.evidence,
      { source: 'Fleet Agent', reference: currentFleetReference, detail: 'Eligibility evaluated against this exact in-memory fleet content; freshness is not guaranteed.' },
    ],
    warnings,
    blockingReasons: [],
  };
}

export interface ServicePlanningAgentInput {
  demandCandidate: DemandCandidate | null;
  eligibleTrainCount: number;
  depot: DepotConfig;
}

/** The existing demand service remains the only place that converts compatible load demand to a count. */
export function runServicePlanningAgent(input: AgentInput<ServicePlanningAgentInput>): ServiceRequirementProposal {
  const { demandCandidate, eligibleTrainCount, depot } = input.payload;
  if (!input.snapshotId.trim() || !Number.isInteger(eligibleTrainCount) || eligibleTrainCount < 0) {
    return proposal<ServiceRequirementDetails>('SERVICE_PLANNING', input.snapshotId, 'BLOCKED', null, input.evidence, [], ['A valid snapshot ID and eligible train count are required.']);
  }
  const compatibleQuality = demandCandidate?.qualityStatus === 'NOT_APPLICABLE' || demandCandidate?.qualityStatus === 'VALID';
  const candidateMatchesForecast = Boolean(demandCandidate?.forecast
    && demandCandidate.predictedDemand === demandCandidate.forecast.predictedDemand
    && demandCandidate.forecastTimestamp === demandCandidate.forecast.forecastTimestamp
    && demandCandidate.operatingPeriod?.start === demandCandidate.forecast.operatingPeriod.start
    && demandCandidate.operatingPeriod?.end === demandCandidate.forecast.operatingPeriod.end);
  if (!demandCandidate || !demandCandidate.compatibleWithTrainPlanning || !compatibleQuality
    || demandCandidate.demandMeasure !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW'
    || !demandCandidate.forecast || demandCandidate.forecast.demandMeasure !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW'
    || !candidateMatchesForecast) {
    return proposal<ServiceRequirementDetails>('SERVICE_PLANNING', input.snapshotId, 'BLOCKED', null, input.evidence, [], [
      `Demand measure ${demandCandidate?.demandMeasure ?? 'MISSING_OR_UNKNOWN'} is incompatible with train capacity; no train requirement was calculated.`,
    ]);
  }
  const assumptions: DemandTrainRequirementConfig = {
    nominalPassengerCapacityPerTrain: depot.nominalTrainCapacity,
    comfortFactor: depot.comfortFactor,
    standbyTarget: depot.minStandbyBuffer,
  };
  try {
    const requirement = calculateDemandTrainRequirement(demandCandidate.forecast, assumptions, eligibleTrainCount);
    return proposal('SERVICE_PLANNING', input.snapshotId, 'READY', { demandCandidate, requirement, assumptions }, input.evidence);
  } catch (error) {
    return proposal<ServiceRequirementDetails>('SERVICE_PLANNING', input.snapshotId, 'BLOCKED', null, input.evidence, [], [
      error instanceof Error ? error.message : 'Service requirement calculation failed.',
    ]);
  }
}

export interface SchedulingAgentInput {
  fleet: TrainSet[];
  depot: DepotConfig;
  operatingDate: string;
  selectedHour: number;
  demandCycles: HourlyDemandCycle[];
  serviceRequirement: ServiceRequirementProposal;
}

/** Wraps the existing deterministic engine, preserving mileage-first and train-ID tie-breaking. */
export function runSchedulingAgent(input: AgentInput<SchedulingAgentInput>): SchedulingProposal {
  const { fleet, depot, operatingDate, selectedHour, demandCycles, serviceRequirement } = input.payload;
  if (!input.snapshotId.trim() || !Number.isInteger(selectedHour) || selectedHour < 0 || selectedHour > 23) {
    return proposal<SchedulingDetails>('SCHEDULING', input.snapshotId, 'BLOCKED', null, input.evidence, [], ['A valid snapshot ID and operating hour are required.']);
  }
  if (serviceRequirement.snapshotId !== input.snapshotId || serviceRequirement.status !== 'READY' || !serviceRequirement.result) {
    return proposal<SchedulingDetails>('SCHEDULING', input.snapshotId, 'BLOCKED', null, input.evidence, [], ['A ready service requirement from the same planning snapshot is required.']);
  }
  try {
    const plan = executeInductionPlanning(fleet, selectedHour, depot, { demandCycles, operatingDate });
    if (plan.requiredTrains !== serviceRequirement.result.requirement.requiredDeploymentTrains) {
      return proposal<SchedulingDetails>('SCHEDULING', input.snapshotId, 'BLOCKED', null, input.evidence, [], ['Scheduling output conflicts with the service-planning train requirement.']);
    }
    return proposal('SCHEDULING', input.snapshotId, 'READY', { plan }, input.evidence);
  } catch (error) {
    return proposal<SchedulingDetails>('SCHEDULING', input.snapshotId, 'ERROR', null, input.evidence, [], [
      error instanceof Error ? error.message : 'Deterministic scheduling failed.',
    ]);
  }
}

export function isProposalUsable(status: AgentStatus, hasResult: boolean): boolean {
  return hasResult && status !== 'BLOCKED' && status !== 'ERROR';
}
