import type { AgentEvidence } from '../types';
import type { ServiceAgentObservation, ServiceRequirementAction } from './marlSimulationEnvironment';

export type SimulationPolicyStatus = 'READY' | 'BLOCKED';

export interface ServiceAgentDecision {
  agent: 'SERVICE';
  status: SimulationPolicyStatus;
  action: ServiceRequirementAction | null;
  baselineRequiredDeploymentTrainCount: number | null;
  boundedRequestedDeploymentTrainCount: number | null;
  configuredStandbyTarget: number | null;
  explanation: string;
  evidence: AgentEvidence[];
  warnings: string[];
  blockingReasons: string[];
}

export interface ServiceAgentPolicy {
  decide(observation: ServiceAgentObservation): ServiceAgentDecision;
}

function blocked(reason: string): ServiceAgentDecision {
  return {
    agent: 'SERVICE',
    status: 'BLOCKED',
    action: null,
    baselineRequiredDeploymentTrainCount: null,
    boundedRequestedDeploymentTrainCount: null,
    configuredStandbyTarget: null,
    explanation: reason,
    evidence: [],
    warnings: [],
    blockingReasons: [reason],
  };
}

function isValidObservation(observation: ServiceAgentObservation): boolean {
  const { demand, baselineRequirement } = observation;
  return Boolean(
    observation.environmentVersion.trim()
    && observation.simulationId.trim()
    && Number.isInteger(observation.periodIndex) && observation.periodIndex >= 0
    && Number.isFinite(Date.parse(observation.operatingPeriod.start))
    && Number.isFinite(Date.parse(observation.operatingPeriod.end))
    && Date.parse(observation.operatingPeriod.start) < Date.parse(observation.operatingPeriod.end)
    && demand.compatibleWithTrainPlanning
    && demand.demandMeasure === 'PASSENGERS_PER_TRAIN_LOAD_WINDOW'
    && (demand.qualityStatus === 'VALID' || demand.qualityStatus === 'NOT_APPLICABLE')
    && Number.isFinite(demand.predictedDemand) && (demand.predictedDemand ?? -1) >= 0
    && baselineRequirement.predictedDemand === demand.predictedDemand
    && Number.isInteger(baselineRequirement.requiredDeploymentTrains)
    && baselineRequirement.requiredDeploymentTrains >= 0
    && Number.isInteger(baselineRequirement.configuredStandbyTrains)
    && baselineRequirement.configuredStandbyTrains >= 0
    && Number.isFinite(baselineRequirement.effectivePassengerCapacityPerTrain)
    && baselineRequirement.effectivePassengerCapacityPerTrain > 0
    && Number.isInteger(observation.eligibleDeploymentCandidateCount)
    && observation.eligibleDeploymentCandidateCount >= 0
    && Number.isInteger(observation.maximumDeploymentRequest)
    && observation.maximumDeploymentRequest > 0
  );
}

/**
 * Deterministic policy adapter for the Service Agent. The existing demand
 * requirement remains authoritative; this policy can adjust its request by
 * only one train based on prior-period service evidence.
 */
export class DeterministicServiceAgent implements ServiceAgentPolicy {
  decide(observation: ServiceAgentObservation): ServiceAgentDecision {
    if (!isValidObservation(observation)) {
      return blocked('Service observation is incomplete or contains demand that is not compatible with train-load planning.');
    }

    const baseline = observation.baselineRequirement.requiredDeploymentTrains;
    const maximum = observation.maximumDeploymentRequest;
    const previous = observation.previousAssignments;
    let action: ServiceRequirementAction = 'KEEP_REQUIREMENT';
    let explanation = `Retain the calculated ${baseline}-train baseline requirement for this period.`;
    const warnings: string[] = [];

    if (previous) {
      if (previous.demandMeasure !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW' || previous.demandCoverageRatio === null) {
        warnings.push('Prior-period demand coverage is unavailable or incompatible; retain the calculated requirement.');
      } else if (previous.deploymentShortage > 0) {
        explanation = `Retain the calculated ${baseline}-train baseline; the previous deployment shortage indicates Fleet feasibility was limited.`;
      } else if (
        previous.demandCoverageRatio < 1
        && previous.deployedTrainIds.length >= previous.requestedDeploymentTrainCount
        && baseline < maximum
        && observation.eligibleDeploymentCandidateCount > baseline
      ) {
        action = 'REQUEST_ONE_MORE';
        explanation = 'Previous compatible demand was not fully covered despite fulfilling the prior request, and another eligible candidate is available; request one additional train.';
      } else if (
        previous.demandCoverageRatio >= 1
        && previous.deploymentShortage === 0
        && previous.deployedTrainIds.length >= previous.requestedDeploymentTrainCount
        && previous.requestedDeploymentTrainCount > previous.baselineRequiredDeploymentTrainCount
        && baseline > 0
      ) {
        action = 'REQUEST_ONE_FEWER';
        explanation = 'The previous period covered compatible demand while requesting above its calculated baseline; request one fewer train this period.';
      } else if (previous.standbyShortage > 0) {
        explanation = `Retain the calculated ${baseline}-train baseline; the previous standby shortage is a Fleet feasibility issue and does not change the demand-derived deployment requirement.`;
      }
    }

    const delta = action === 'REQUEST_ONE_MORE' ? 1 : action === 'REQUEST_ONE_FEWER' ? -1 : 0;
    const unboundedRequest = baseline + delta;
    const boundedRequestedDeploymentTrainCount = Math.max(0, Math.min(maximum, unboundedRequest));
    if (boundedRequestedDeploymentTrainCount !== unboundedRequest) {
      warnings.push('The candidate request reaches the configured depot deployment bound and will be clamped by the environment.');
    }

    return {
      agent: 'SERVICE',
      status: 'READY',
      action,
      baselineRequiredDeploymentTrainCount: baseline,
      boundedRequestedDeploymentTrainCount,
      configuredStandbyTarget: observation.baselineRequirement.configuredStandbyTrains,
      explanation,
      evidence: [
        {
          source: 'Service Agent observation',
          reference: observation.demand.sourceReference,
          detail: `${observation.demand.demandMeasure} · ${observation.demand.provenance} · ${observation.demand.qualityStatus} · ${observation.demand.predictedDemand} demand`,
          provenance: observation.demand.provenance,
        },
        {
          source: 'Demand requirement service',
          reference: `${observation.simulationId}:period:${observation.periodIndex}`,
          detail: `${baseline} baseline deployment train(s) · ${observation.baselineRequirement.effectivePassengerCapacityPerTrain} effective capacity/train · ${observation.baselineRequirement.configuredStandbyTrains} configured standby`,
        },
        ...(previous ? [{
          source: 'Previous simulation period',
          reference: `${observation.simulationId}:period:${observation.periodIndex - 1}`,
          detail: `coverage ${previous.demandCoverageRatio ?? 'unavailable'} · deployment shortage ${previous.deploymentShortage} · standby shortage ${previous.standbyShortage}`,
        }] : []),
      ],
      warnings,
      blockingReasons: [],
    };
  }
}

export const deterministicServiceAgent = new DeterministicServiceAgent();

