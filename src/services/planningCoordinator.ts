import type {
  AgentEvidence,
  AgentProposal,
  AgentStatus,
  AgentWarning,
  AllocationReconciliation,
  ConsolidatedInductionPlan,
  DemandAgentDetails,
  DemandAgentProposal,
  DemandCandidate,
  DepotConfig,
  FleetReadinessDetails,
  FleetReadinessProposal,
  FleetFeasibilityResponse,
  FleetSnapshotReference,
  HourlyDemandCycle,
  InductionDecisionPlan,
  OperatingPeriod,
  SchedulingDetails,
  SchedulingProposal,
  ServiceRequirementProposal,
  ServiceToFleetRequest,
  PlanningRunId,
  TrainSet,
  DemandForecastScenario,
} from '../types';
import type { FleetMaintenanceMetrics } from './fleetMaintenanceMetrics';
import type { PlanningSummary } from './planningSummary';
import { calculateFleetMaintenanceMetrics } from './fleetMaintenanceMetrics';
import { calculatePlanningSummary } from './planningSummary';
import { getDemoOperatingPeriod } from './aiInductionEngine';
import {
  runFleetAgent,
  createFleetSnapshotReference,
  runFleetFeasibilityAgent,
  runSchedulingAgent,
  runServicePlanningAgent,
  runSyntheticDemandAgent,
} from './planningAgents';

export class PlanningCoordinationError extends Error {
  readonly blockingReasons: string[];

  constructor(blockingReasons: string[]) {
    super(blockingReasons.join(' '));
    this.name = 'PlanningCoordinationError';
    this.blockingReasons = blockingReasons;
  }
}

export interface PlanningCoordinatorInput {
  snapshotId: string;
  /** Logical run identity; kept separate from the fleet content reference. */
  planningRunId?: PlanningRunId;
  fleet: TrainSet[];
  depot: DepotConfig;
  operatingDate: string;
  selectedHour: number;
  scenario: DemandForecastScenario;
  evidence?: AgentEvidence[];
}

export type ReadyAgentProposal<TResult> = {
  status: 'READY' | 'NEEDS_REVIEW';
  result: TResult;
} & Omit<ConsolidatedInductionPlan['demand'], 'status' | 'result'>;

export type PlanningCoordinatorResult = Omit<ConsolidatedInductionPlan,
  'plan' | 'demandCandidate' | 'activeCycle' | 'demand' | 'fleet' | 'service' | 'scheduling' | 'allocationReconciliation'> & {
  plan: InductionDecisionPlan;
  demandCandidate: DemandCandidate;
  activeCycle: HourlyDemandCycle;
  demand: ReadyAgentProposal<DemandAgentDetails>;
  fleet: ReadyAgentProposal<FleetReadinessDetails>;
  service: ReadyAgentProposal<NonNullable<ServiceRequirementProposal['result']>>;
  scheduling: ReadyAgentProposal<SchedulingDetails>;
  allocationReconciliation: AllocationReconciliation;
  maintenanceMetrics: FleetMaintenanceMetrics;
  planningSummary: PlanningSummary;
};

export interface PlanningAgentProposals {
  planningRunId: PlanningRunId;
  snapshotId: string;
  fleetSnapshotReference: FleetSnapshotReference;
  demand: DemandAgentProposal;
  fleet: FleetReadinessProposal;
  service: ServiceRequirementProposal;
  serviceToFleetRequest: ServiceToFleetRequest;
  fleetFeasibility: FleetFeasibilityResponse;
  scheduling: SchedulingProposal;
}

function readyProposal<TResult>(item: AgentProposal<TResult>): ReadyAgentProposal<TResult> | null {
  if ((item.status !== 'READY' && item.status !== 'NEEDS_REVIEW') || item.result === null) return null;
  return { ...item, status: item.status, result: item.result };
}

function proposalStatusUsable(status: AgentStatus): boolean {
  return status === 'READY' || status === 'NEEDS_REVIEW';
}

function proposalBlockers(
  snapshotId: string,
  proposals: PlanningAgentProposals,
): string[] {
  const blockers: string[] = [];
  for (const item of [proposals.demand, proposals.fleet, proposals.service, proposals.scheduling]) {
    if (item.snapshotId !== snapshotId) blockers.push(`${item.agent} proposal belongs to another planning snapshot.`);
    if (!proposalStatusUsable(item.status) || !item.result) {
      blockers.push(...(item.blockingReasons.length > 0 ? item.blockingReasons : [`${item.agent} proposal is ${item.status.toLowerCase()}.`]));
    }
  }
  return blockers;
}

function samePeriod(left: OperatingPeriod, right: OperatingPeriod): boolean {
  return left.start === right.start && left.end === right.end;
}

function coordinationMessageBlockers(
  proposals: PlanningAgentProposals,
  fleet: readonly TrainSet[],
): string[] {
  const blockers: string[] = [];
  const request = proposals.serviceToFleetRequest;
  const response = proposals.fleetFeasibility;
  const serviceDetails = proposals.service.result;
  const fleetDetails = proposals.fleet.result;
  const requestPayload = request.result;
  const responsePayload = response.result;
  const expectedFleetReference = createFleetSnapshotReference(fleet);

  if (!proposals.planningRunId.trim() || !proposals.snapshotId.trim() || !proposals.fleetSnapshotReference) {
    blockers.push('Planning run, planning snapshot, and fleet snapshot references are required.');
  }
  if (request.agent !== 'SERVICE_PLANNING' || response.agent !== 'FLEET') {
    blockers.push('Coordination messages have invalid agent identities.');
  }
  if (!request.messageId.trim() || !response.messageId.trim() || request.messageId === response.messageId) {
    blockers.push('Coordination messages require distinct, non-empty message IDs.');
  }

  for (const message of [request, response]) {
    if (message.planningRunId !== proposals.planningRunId) blockers.push(`${message.agent} message belongs to another planning run.`);
    if (message.snapshotId !== proposals.snapshotId) blockers.push(`${message.agent} message belongs to another planning snapshot.`);
    if (message.fleetSnapshotReference !== proposals.fleetSnapshotReference) blockers.push(`${message.agent} message has a mismatched fleet snapshot reference.`);
    if (!samePeriod(message.operatingPeriod, request.operatingPeriod)) blockers.push(`${message.agent} message has a mismatched operating period.`);
    if (!message.result || message.status === 'BLOCKED' || message.status === 'ERROR') {
      blockers.push(...(message.blockingReasons.length ? message.blockingReasons : [`${message.agent} coordination message is not usable.`]));
    }
  }
  if (proposals.fleetSnapshotReference !== expectedFleetReference) blockers.push('Fleet content changed after the coordinator created its snapshot reference.');
  if (response.planningRunId !== request.planningRunId || response.snapshotId !== request.snapshotId
    || response.fleetSnapshotReference !== request.fleetSnapshotReference) {
    blockers.push('Fleet response does not match the Service request run, snapshot, and fleet reference.');
  }
  if (responsePayload?.requestMessageId !== request.messageId) {
    blockers.push('Fleet response does not identify the Service request it answers.');
  }
  if (serviceDetails && requestPayload) {
    const expected = serviceDetails.requirement;
    const candidate = serviceDetails.demandCandidate;
    if (requestPayload.requestedDeploymentTrainCount !== expected.requiredDeploymentTrains
      || requestPayload.requestedStandbyCount !== expected.configuredStandbyTrains
      || requestPayload.demandSourceReference !== candidate.sourceReference
      || requestPayload.demandProvenance !== candidate.provenance
      || requestPayload.demandMeasure !== candidate.demandMeasure
      || requestPayload.demandQualityStatus !== candidate.qualityStatus
      || JSON.stringify(requestPayload.capacityAssumptions) !== JSON.stringify(serviceDetails.assumptions)) {
      blockers.push('Service-to-Fleet request does not match the Service Agent requirement, demand provenance, or assumptions.');
    }
    if (!samePeriod(request.operatingPeriod, candidate.operatingPeriod ?? request.operatingPeriod)) {
      blockers.push('Service-to-Fleet request does not match the Service Agent demand period.');
    }
    if (!request.evidence.some((item) => item.reference === candidate.sourceReference)) {
      blockers.push('Service-to-Fleet request lacks evidence for its demand source.');
    }
    if (!response.evidence.some((item) => item.reference === request.fleetSnapshotReference)) {
      blockers.push('Fleet response lacks evidence for the fleet content reference it evaluated.');
    }
  }
  if (fleetDetails && responsePayload) {
    if (!samePeriod(request.operatingPeriod, fleetDetails.operatingPeriod)) {
      blockers.push('Fleet readiness and Service request use different operating periods.');
    }
    const trainIds = new Set(fleet.map((train) => train.trainId));
    const deploymentIds = responsePayload.eligibleDeploymentCandidateIds;
    const standbyIds = responsePayload.eligibleStandbyCandidateIds;
    if (new Set(deploymentIds).size !== deploymentIds.length || new Set(standbyIds).size !== standbyIds.length) {
      blockers.push('Fleet response contains duplicate candidate train IDs.');
    }
    const eligibility = new Map(fleetDetails.eligibilityResults.map((result) => [result.trainId, result]));
    for (const trainId of deploymentIds) {
      if (!trainIds.has(trainId)) blockers.push(`Fleet response contains unknown deployment candidate ${trainId}.`);
      if (!eligibility.get(trainId)?.eligibleForDeployment) blockers.push(`Fleet response contains ineligible deployment candidate ${trainId}.`);
    }
    for (const trainId of standbyIds) {
      if (!trainIds.has(trainId)) blockers.push(`Fleet response contains unknown standby candidate ${trainId}.`);
      if (!eligibility.get(trainId)?.eligibleForStandby) blockers.push(`Fleet response contains ineligible standby candidate ${trainId}.`);
    }
    if (new Set(deploymentIds).size !== new Set(fleetDetails.eligibleTrainIds).size
      || deploymentIds.some((id) => !fleetDetails.eligibleTrainIds.includes(id))) {
      blockers.push('Fleet deployment candidates disagree with Fleet readiness eligibility evidence.');
    }
    if (new Set(standbyIds).size !== new Set(fleetDetails.standbyEligibleTrainIds).size
      || standbyIds.some((id) => !fleetDetails.standbyEligibleTrainIds.includes(id))) {
      blockers.push('Fleet standby candidates disagree with Fleet readiness eligibility evidence.');
    }
    if (requestPayload && (
      responsePayload.requestedDeploymentTrainCount !== requestPayload.requestedDeploymentTrainCount
      || responsePayload.requestedStandbyCount !== requestPayload.requestedStandbyCount
      || responsePayload.eligibleDeploymentCandidateCount !== deploymentIds.length
      || responsePayload.eligibleStandbyCandidateCount !== standbyIds.length
      || responsePayload.deploymentShortage !== Math.max(0, requestPayload.requestedDeploymentTrainCount - deploymentIds.length)
    )) blockers.push('Fleet feasibility counts or shortages do not reconcile with its candidates and Service request.');
    if (requestPayload) {
      const feasibleDeploymentCount = Math.min(requestPayload.requestedDeploymentTrainCount, deploymentIds.length);
      const standbyOnlyDeploymentCandidates = deploymentIds.filter((id) => !standbyIds.includes(id)).length;
      const standbyAvailableAfterDeployment = Math.max(0, standbyIds.length
        - Math.max(0, feasibleDeploymentCount - standbyOnlyDeploymentCandidates));
      if (responsePayload.standbyCandidatesAvailableAfterDeployment !== standbyAvailableAfterDeployment
        || responsePayload.standbyShortage !== Math.max(0, requestPayload.requestedStandbyCount - standbyAvailableAfterDeployment)) {
        blockers.push('Fleet standby feasibility does not reconcile after reserving deployment candidates.');
      }
    }
  }
  return blockers;
}

function compareEligibility(
  fleetResult: FleetReadinessDetails,
  plan: InductionDecisionPlan,
): string[] {
  const blockers: string[] = [];
  const planEligibility = plan.eligibilityResults;
  if (!planEligibility || planEligibility.length !== fleetResult.eligibilityResults.length) {
    return ['Scheduling proposal does not contain the same complete eligibility evidence as the Fleet Agent.'];
  }
  const byId = new Map(planEligibility.map((item) => [item.trainId, item]));
  for (const expected of fleetResult.eligibilityResults) {
    const actual = byId.get(expected.trainId);
    if (!actual || actual.eligibleForDeployment !== expected.eligibleForDeployment
      || actual.eligibleForStandby !== expected.eligibleForStandby
      || actual.rejectionReasons.map((reason) => reason.code).join('|') !== expected.rejectionReasons.map((reason) => reason.code).join('|')) {
      blockers.push(`Eligibility evidence for ${expected.trainId} differs between Fleet and Scheduling proposals.`);
    }
  }
  return blockers;
}

function validateAssignments(fleet: readonly TrainSet[], plan: InductionDecisionPlan): string[] {
  const blockers: string[] = [];
  const knownIds = new Set(fleet.map((train) => train.trainId));
  const deployed = new Set(plan.deployedTrainIds);
  const standby = new Set(plan.standbyTrainIds);
  const maintenance = new Set(plan.maintenanceTrainIds);
  const unassigned = new Set(plan.unassignedTrainIds ?? []);
  if (deployed.size !== plan.deployedTrainIds.length || standby.size !== plan.standbyTrainIds.length
    || maintenance.size !== plan.maintenanceTrainIds.length || unassigned.size !== (plan.unassignedTrainIds ?? []).length) {
    blockers.push('Scheduling proposal contains duplicate train assignments.');
  }
  const groups = [deployed, standby, maintenance, unassigned];
  for (let left = 0; left < groups.length; left += 1) {
    for (let right = left + 1; right < groups.length; right += 1) {
      if ([...groups[left]].some((trainId) => groups[right].has(trainId))) blockers.push(`Train assignments conflict between proposal categories (${left + 1}/${right + 1}).`);
    }
  }
  const eligibleById = new Map((plan.eligibilityResults ?? []).map((result) => [result.trainId, result]));
  for (const trainId of [...maintenance, ...unassigned]) {
    if (!knownIds.has(trainId)) blockers.push(`Scheduling proposal contains unknown train ${trainId}.`);
  }
  for (const trainId of deployed) {
    if (!knownIds.has(trainId)) blockers.push(`Scheduling proposal contains unknown train ${trainId}.`);
    if (!eligibleById.get(trainId)?.eligibleForDeployment) blockers.push(`Scheduling proposal assigns ineligible train ${trainId} to deployment.`);
  }
  for (const trainId of standby) {
    if (!knownIds.has(trainId)) blockers.push(`Scheduling proposal contains unknown train ${trainId}.`);
    if (!eligibleById.get(trainId)?.eligibleForStandby) blockers.push(`Scheduling proposal assigns ineligible train ${trainId} to standby.`);
  }
  for (const trainId of maintenance) {
    const train = fleet.find((item) => item.trainId === trainId);
    const reasons = eligibleById.get(trainId)?.rejectionReasons ?? [];
    const maintenanceRelated = train?.operationalStatus === 'MAINTENANCE' || reasons.some((reason) =>
      ['UNDER_MAINTENANCE', 'MAINTENANCE_DUE', 'MAINTENANCE_OVERDUE', 'CRITICAL_MAINTENANCE'].includes(reason.code));
    if (knownIds.has(trainId) && !maintenanceRelated) blockers.push(`Scheduling proposal assigns ${trainId} to maintenance holding without maintenance eligibility evidence.`);
  }
  return blockers;
}

/** Coordination boundary can be tested with proposals without changing any agent implementation. */
export function coordinateAgentProposals(
  proposals: PlanningAgentProposals,
  fleet: readonly TrainSet[],
): ConsolidatedInductionPlan {
  const blockers = [...proposalBlockers(proposals.snapshotId, proposals), ...coordinationMessageBlockers(proposals, fleet)];
  const demandDetails = proposals.demand.result;
  const fleetDetails = proposals.fleet.result;
  const serviceDetails = proposals.service.result;
  const schedulingDetails = proposals.scheduling.result;
  const activeCycle = demandDetails?.activeCycle ?? null;
  const candidate = demandDetails?.candidate ?? null;
  const plan = schedulingDetails?.plan ?? null;

  if (candidate && (!candidate.compatibleWithTrainPlanning || candidate.demandMeasure !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW')) {
    blockers.push('Demand candidate is not explicitly compatible with train-load capacity.');
  }
  if (activeCycle && serviceDetails && (
    serviceDetails.demandCandidate.sourceReference !== candidate?.sourceReference
    || serviceDetails.demandCandidate.demandMeasure !== candidate?.demandMeasure
    || serviceDetails.demandCandidate.forecastTimestamp !== candidate?.forecastTimestamp
    || serviceDetails.demandCandidate.operatingPeriod?.start !== candidate?.operatingPeriod?.start
    || serviceDetails.demandCandidate.operatingPeriod?.end !== candidate?.operatingPeriod?.end
    || serviceDetails.requirement.predictedDemand !== activeCycle.predictedDemand
    || serviceDetails.requirement.requiredDeploymentTrains !== activeCycle.requiredTrains
  )) blockers.push('Demand and service-planning proposals disagree for the selected operating period.');
  if (plan && serviceDetails && plan.requiredTrains !== serviceDetails.requirement.requiredDeploymentTrains) {
    blockers.push('Scheduling and service-planning proposals disagree on required deployment trains.');
  }
  if (plan && fleetDetails) blockers.push(...compareEligibility(fleetDetails, plan));
  if (plan) blockers.push(...validateAssignments(fleet, plan));
  if (plan && activeCycle && (
    plan.predictedDemand !== activeCycle.predictedDemand
    || plan.demandForecast?.demandMeasure !== candidate?.demandMeasure
    || plan.operatingPeriod?.start !== activeCycle.demandForecast?.operatingPeriod.start
    || plan.operatingPeriod?.end !== activeCycle.demandForecast?.operatingPeriod.end
  )) blockers.push('Scheduling proposal does not match the selected demand period and measure.');

  const uniqueBlockers = [...new Set(blockers)];
  const warnings = [
    ...proposals.demand.warnings,
    ...proposals.fleet.warnings,
    ...proposals.service.warnings,
    ...proposals.serviceToFleetRequest.warnings,
    ...proposals.fleetFeasibility.warnings,
    ...proposals.scheduling.warnings,
  ];
  const status: AgentStatus = uniqueBlockers.length > 0
    ? 'BLOCKED'
    : [proposals.demand.status, proposals.fleet.status, proposals.service.status, proposals.scheduling.status, proposals.fleetFeasibility.status].includes('NEEDS_REVIEW')
      ? 'NEEDS_REVIEW'
      : 'READY';
  if (uniqueBlockers.length > 0) warnings.push({
    code: 'COORDINATION_BLOCKED',
    message: 'The proposal set failed compatibility or consistency checks; no consolidated plan is available.',
    severity: 'WARNING',
  });

  return {
    snapshotId: proposals.snapshotId,
    planningRunId: proposals.planningRunId,
    fleetSnapshotReference: proposals.fleetSnapshotReference,
    status,
    plan: uniqueBlockers.length === 0 ? plan : null,
    demandCandidate: candidate,
    demandCycles: demandDetails?.demandCycles ?? [],
    activeCycle: uniqueBlockers.length === 0 ? activeCycle : null,
    demand: proposals.demand,
    fleet: proposals.fleet,
    service: proposals.service,
    serviceToFleetRequest: proposals.serviceToFleetRequest,
    fleetFeasibility: proposals.fleetFeasibility,
    allocationReconciliation: uniqueBlockers.length === 0 && plan && serviceDetails
      ? {
        requestedDeploymentTrainCount: serviceDetails.requirement.requiredDeploymentTrains,
        actualDeploymentTrainCount: plan.deployedTrainIds.length,
        deploymentShortage: Math.max(0, serviceDetails.requirement.requiredDeploymentTrains - plan.deployedTrainIds.length),
        requestedStandbyCount: serviceDetails.requirement.configuredStandbyTrains,
        actualStandbyCount: plan.standbyTrainIds.length,
        standbyShortage: Math.max(0, serviceDetails.requirement.configuredStandbyTrains - plan.standbyTrainIds.length),
      }
      : null,
    scheduling: proposals.scheduling,
    inputEvidence: [
      ...proposals.demand.inputEvidence,
      ...proposals.fleet.inputEvidence,
      ...proposals.service.inputEvidence,
      ...proposals.serviceToFleetRequest.evidence,
      ...proposals.fleetFeasibility.evidence,
      ...proposals.scheduling.inputEvidence,
    ],
    warnings,
    blockingReasons: uniqueBlockers,
    simulated: true,
  };
}

/** Runs the typed deterministic agents and consolidates one reviewable planning snapshot. */
export function runPlanningCoordinator(input: PlanningCoordinatorInput): PlanningCoordinatorResult {
  const planningRunId = input.planningRunId ?? `planning-run:${input.snapshotId}`;
  const fleetSnapshotReference = createFleetSnapshotReference(input.fleet);
  const evidence = input.evidence ?? [{
    source: 'RailSync application state',
    reference: input.snapshotId,
    detail: `${input.depot.id} · ${input.operatingDate} · hour ${input.selectedHour} · ${input.scenario}`,
  }];
  const demand = runSyntheticDemandAgent({
    snapshotId: input.snapshotId,
    evidence,
    payload: {
      fleet: input.fleet,
      depot: input.depot,
      operatingDate: input.operatingDate,
      selectedHour: input.selectedHour,
      scenario: input.scenario,
    },
  });
  const fallbackHour = Number.isInteger(input.selectedHour) && input.selectedHour >= 0 && input.selectedHour <= 23
    ? input.selectedHour : 8;
  const period: OperatingPeriod = demand.result?.activeCycle?.demandForecast?.operatingPeriod
    ?? getDemoOperatingPeriod(fallbackHour, input.operatingDate);
  const fleetProposal = runFleetAgent({
    snapshotId: input.snapshotId,
    evidence,
    payload: { fleet: input.fleet, operatingPeriod: period },
  });
  const demandCandidate = demand.result?.candidate ?? null;
  const service = runServicePlanningAgent({
    snapshotId: input.snapshotId,
    evidence,
    payload: {
      demandCandidate,
      eligibleTrainCount: fleetProposal.result?.eligibleTrainIds.length ?? 0,
      depot: input.depot,
    },
  });
  const candidate = service.result?.demandCandidate;
  const serviceToFleetRequest: ServiceToFleetRequest = {
    messageId: `${planningRunId}:service-to-fleet`,
    planningRunId,
    snapshotId: input.snapshotId,
    fleetSnapshotReference,
    operatingPeriod: candidate?.operatingPeriod ?? period,
    agent: 'SERVICE_PLANNING',
    status: service.status,
    result: service.result ? {
      requestedDeploymentTrainCount: service.result.requirement.requiredDeploymentTrains,
      requestedStandbyCount: service.result.requirement.configuredStandbyTrains,
      demandSourceReference: service.result.demandCandidate.sourceReference,
      demandProvenance: service.result.demandCandidate.provenance,
      demandMeasure: service.result.demandCandidate.demandMeasure,
      demandQualityStatus: service.result.demandCandidate.qualityStatus,
      capacityAssumptions: service.result.assumptions,
    } : null,
    evidence: candidate ? [...service.inputEvidence, {
      source: 'Service Agent demand candidate',
      reference: candidate.sourceReference,
      detail: `${candidate.demandMeasure} · ${candidate.provenance} · ${candidate.qualityStatus}`,
    }] : service.inputEvidence,
    warnings: service.warnings,
    blockingReasons: service.blockingReasons,
  };
  const fleetFeasibility = runFleetFeasibilityAgent(serviceToFleetRequest, input.fleet, fleetProposal);
  const scheduling = runSchedulingAgent({
    snapshotId: input.snapshotId,
    evidence,
    payload: {
      fleet: input.fleet,
      depot: input.depot,
      operatingDate: input.operatingDate,
      selectedHour: input.selectedHour,
      demandCycles: demand.result?.demandCycles ?? [],
      serviceRequirement: service,
    },
  });
  const consolidated = coordinateAgentProposals({
    planningRunId,
    snapshotId: input.snapshotId,
    fleetSnapshotReference,
    demand,
    fleet: fleetProposal,
    service,
    serviceToFleetRequest,
    fleetFeasibility,
    scheduling,
  }, input.fleet);
  const plan = consolidated.plan;
  const readyDemand = readyProposal(consolidated.demand);
  const readyFleet = readyProposal(consolidated.fleet);
  const readyService = readyProposal(consolidated.service);
  const readyScheduling = readyProposal(consolidated.scheduling);
  const demandDetails = readyDemand?.result;
  const fleetDetails = readyFleet?.result;
  if (!plan || !readyDemand || !demandDetails?.activeCycle || !demandDetails.candidate || !fleetDetails || !readyService || !readyScheduling || !consolidated.allocationReconciliation) {
    throw new PlanningCoordinationError(consolidated.blockingReasons.length > 0 ? consolidated.blockingReasons : ['Planning coordination did not produce a complete plan.']);
  }
  const maintenanceMetrics = calculateFleetMaintenanceMetrics(input.fleet, plan.eligibilityResults, plan.maintenanceTrainIds);
  const planningSummary = calculatePlanningSummary(input.fleet, demandDetails.demandCycles, demandDetails.activeCycle, plan, input.depot);
  if (!planningSummary.hasConsistentSnapshot) {
    throw new PlanningCoordinationError(['The final planning summary failed shared snapshot consistency checks.']);
  }
  return {
    ...consolidated,
    planningRunId,
    fleetSnapshotReference,
    demand: readyDemand,
    fleet: readyFleet,
    service: readyService,
    scheduling: readyScheduling,
    allocationReconciliation: consolidated.allocationReconciliation,
    plan,
    demandCandidate: demandDetails.candidate,
    demandCycles: demandDetails.demandCycles,
    activeCycle: demandDetails.activeCycle,
    maintenanceMetrics,
    planningSummary,
  };
}
