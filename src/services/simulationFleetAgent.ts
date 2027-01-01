import type { AgentEvidence } from '../types';
import type {
  FleetAgentObservation,
  SimulationFleetSelection,
} from './marlSimulationEnvironment';
import type { SimulationPolicyStatus } from './simulationServiceAgent';

export interface ExcludedFleetCandidate {
  trainId: string;
  reason: string;
}

export interface FleetAgentDecision {
  agent: 'FLEET';
  status: SimulationPolicyStatus;
  action: SimulationFleetSelection | null;
  phase: FleetAgentObservation['phase'] | null;
  requiredCount: number | null;
  alreadySelectedCount: number | null;
  unfulfilledBeforeAction: number | null;
  explanation: string;
  evidence: AgentEvidence[];
  excludedCandidates: ExcludedFleetCandidate[];
  warnings: string[];
  blockingReasons: string[];
}

export interface FleetAgentPolicy {
  decide(observation: FleetAgentObservation): FleetAgentDecision;
}

function blocked(reason: string): FleetAgentDecision {
  return {
    agent: 'FLEET', status: 'BLOCKED', action: null, phase: null,
    requiredCount: null, alreadySelectedCount: null, unfulfilledBeforeAction: null,
    explanation: reason, evidence: [], excludedCandidates: [], warnings: [], blockingReasons: [reason],
  };
}

function activePhaseTarget(observation: FleetAgentObservation): number {
  return observation.phase === 'DEPLOYMENT'
    ? observation.requestedDeploymentTrainCount
    : observation.requestedStandbyCount;
}

function selectedCount(observation: FleetAgentObservation): number {
  return observation.phase === 'DEPLOYMENT'
    ? observation.selectedDeploymentTrainIds.length
    : observation.selectedStandbyTrainIds.length;
}

function excludedCandidates(observation: FleetAgentObservation): ExcludedFleetCandidate[] {
  const eligibleIds = new Set(observation.phase === 'DEPLOYMENT'
    ? observation.eligibleDeploymentCandidateIds
    : observation.eligibleStandbyCandidateIds);
  const selectedDeployment = new Set(observation.selectedDeploymentTrainIds);
  const selectedStandby = new Set(observation.selectedStandbyTrainIds);
  return observation.eligibilityResults
    .filter((result) => !eligibleIds.has(result.trainId) || selectedDeployment.has(result.trainId) || selectedStandby.has(result.trainId))
    .map((result) => {
      if (selectedDeployment.has(result.trainId)) return { trainId: result.trainId, reason: 'Already selected for deployment; duplicate assignment is prohibited.' };
      if (selectedStandby.has(result.trainId)) return { trainId: result.trainId, reason: 'Already selected for standby; duplicate assignment is prohibited.' };
      const applicable = observation.phase === 'DEPLOYMENT'
        ? result.rejectionReasons.filter((reason) => reason.appliesTo === 'BOTH' || reason.appliesTo === 'DEPLOYMENT')
        : result.rejectionReasons.filter((reason) => reason.appliesTo === 'BOTH' || reason.appliesTo === 'STANDBY');
      const reasons = applicable.map((reason) => reason.message);
      return {
        trainId: result.trainId,
        reason: reasons.length > 0 ? reasons.join(' ') : `Not eligible for ${observation.phase.toLowerCase()} selection.`,
      };
    });
}

function validateObservation(observation: FleetAgentObservation): string[] {
  const blockers: string[] = [];
  const target = activePhaseTarget(observation);
  const legalIds = observation.legalTrainIds;
  const candidateIds = observation.candidates.map((candidate) => candidate.trainId);
  const expectedEligible = observation.phase === 'DEPLOYMENT'
    ? observation.eligibleDeploymentCandidateIds
    : observation.eligibleStandbyCandidateIds;
  const selectedIds = [...observation.selectedDeploymentTrainIds, ...observation.selectedStandbyTrainIds];
  if (!observation.environmentVersion.trim() || !observation.simulationId.trim()
    || !Number.isInteger(observation.periodIndex) || observation.periodIndex < 0
    || !Number.isFinite(Date.parse(observation.operatingPeriod.start))
    || !Number.isFinite(Date.parse(observation.operatingPeriod.end))
    || Date.parse(observation.operatingPeriod.start) >= Date.parse(observation.operatingPeriod.end)) {
    blockers.push('Fleet observation has an invalid environment, run, period or time window.');
  }
  if (!Number.isInteger(observation.requestedDeploymentTrainCount) || observation.requestedDeploymentTrainCount < 0
    || !Number.isInteger(observation.requestedStandbyCount) || observation.requestedStandbyCount < 0) {
    blockers.push('Fleet observation contains invalid deployment or standby requirements.');
  }
  if (!observation.serviceRequest.result || !observation.feasibilityResponse.result
    || observation.serviceRequest.planningRunId !== observation.simulationId
    || observation.feasibilityResponse.planningRunId !== observation.simulationId
    || observation.serviceRequest.messageId !== observation.feasibilityResponse.result?.requestMessageId
    || observation.serviceRequest.result?.requestedDeploymentTrainCount !== observation.requestedDeploymentTrainCount
    || observation.serviceRequest.result?.requestedStandbyCount !== observation.requestedStandbyCount) {
    blockers.push('Fleet observation does not match the Service request and feasibility response.');
  }
  if (new Set(legalIds).size !== legalIds.length || new Set(candidateIds).size !== candidateIds.length) {
    blockers.push('Fleet action mask contains duplicate train IDs.');
  }
  if (legalIds.some((trainId) => !candidateIds.includes(trainId))) {
    blockers.push('Fleet legal action mask refers to a train without candidate details.');
  }
  if (new Set(selectedIds).size !== selectedIds.length) blockers.push('Fleet observation already contains a duplicate assignment.');
  if (legalIds.some((trainId) => !expectedEligible.includes(trainId) || selectedIds.includes(trainId))) {
    blockers.push('Fleet action mask contains an ineligible or already selected train.');
  }
  if (observation.eligibilityResults.length === 0 && (expectedEligible.length > 0 || legalIds.length > 0)) {
    blockers.push('Fleet observation is missing eligibility evidence for its candidates.');
  }
  const eligibility = new Map(observation.eligibilityResults.map((result) => [result.trainId, result]));
  const eligibilityField = observation.phase === 'DEPLOYMENT' ? 'eligibleForDeployment' : 'eligibleForStandby';
  if (legalIds.some((trainId) => !eligibility.get(trainId)?.[eligibilityField])) {
    blockers.push('Fleet action mask failed its eligibility evidence check.');
  }
  if (target < selectedCount(observation)) blockers.push('Selected train count exceeds the active Fleet requirement.');
  return blockers;
}

/**
 * Deterministic sequential selector. It uses only the environment's legal
 * action mask; mileage and train ID define a repeatable preference among legal IDs.
 */
export class DeterministicFleetAgent implements FleetAgentPolicy {
  decide(observation: FleetAgentObservation): FleetAgentDecision {
    const blockers = validateObservation(observation);
    if (blockers.length > 0) return { ...blocked(blockers.join(' ')), blockingReasons: blockers };
    const target = activePhaseTarget(observation);
    const alreadySelected = selectedCount(observation);
    const unfulfilledBeforeAction = Math.max(0, target - alreadySelected);
    const excluded = excludedCandidates(observation);
    const candidates = observation.candidates
      .filter((candidate) => observation.legalTrainIds.includes(candidate.trainId))
      .sort((left, right) => (left.mileageKm ?? Number.POSITIVE_INFINITY)
        - (right.mileageKm ?? Number.POSITIVE_INFINITY) || left.trainId.localeCompare(right.trainId));
    const chosen = unfulfilledBeforeAction > 0 ? candidates[0] : undefined;
    const action: SimulationFleetSelection = {
      type: 'FLEET_SELECT',
      phase: observation.phase,
      trainId: chosen?.trainId ?? null,
    };
    const warnings = chosen
      ? []
      : unfulfilledBeforeAction > 0
        ? [`No eligible candidate remains; ${unfulfilledBeforeAction} ${observation.phase.toLowerCase()} place(s) will remain unfilled.`]
        : [];
    return {
      agent: 'FLEET',
      status: 'READY',
      action,
      phase: observation.phase,
      requiredCount: target,
      alreadySelectedCount: alreadySelected,
      unfulfilledBeforeAction,
      explanation: chosen
        ? `Select ${chosen.trainId} for ${observation.phase.toLowerCase()} from the environment's legal action mask; candidates are ordered by mileage then train ID.`
        : `Stop ${observation.phase.toLowerCase()} selection; ${unfulfilledBeforeAction} place(s) remain unfilled.`,
      evidence: [{
        source: 'Environment eligibility action mask',
        reference: observation.serviceRequest.fleetSnapshotReference,
        detail: `${observation.phase} · ${observation.legalTrainIds.length} legal candidate(s) · request ${observation.serviceRequest.messageId}`,
      }],
      excludedCandidates: excluded,
      warnings,
      blockingReasons: [],
    };
  }
}

export const deterministicFleetAgent = new DeterministicFleetAgent();

