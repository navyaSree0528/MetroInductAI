import type { TrainSet } from '../types';
import type { FleetPreparationRecommendation } from './fleetPreparationRecommendations';
import type { FleetReadinessAssessment, FleetTrainReadinessAssessment } from './fleetReadinessAssessment';

export type FleetReadinessTableStatus = 'READY' | 'REVIEW_REQUIRED' | 'BLOCKED';
export type FleetAllocationEligibility = 'DEPLOYMENT' | 'STANDBY_ONLY' | 'NOT_ELIGIBLE' | 'UNKNOWN';

export interface FleetReadinessTableRow {
  trainId: string;
  train: TrainSet;
  status: FleetReadinessTableStatus;
  allocationEligibility: FleetAllocationEligibility;
  mainIssue: string;
  issues: string[];
  assessments: FleetTrainReadinessAssessment[];
  recommendations: FleetPreparationRecommendation[];
}

function uniqueMessages(messages: readonly string[]): string[] {
  const unique = new Map<string, string>();
  for (const message of messages) {
    const clean = message.trim();
    if (clean) unique.set(clean.toLocaleLowerCase(), clean);
  }
  return [...unique.values()];
}

function normalizedTrainId(trainId: string): string {
  return trainId.trim().toLocaleUpperCase();
}

function recordIssues(train: TrainSet): string[] {
  const issues: string[] = [];
  if (train.maintenanceStatus !== 'OK') issues.push(`Maintenance status: ${train.maintenanceStatus}.`);
  if (train.operationalStatus && train.operationalStatus !== 'AVAILABLE') {
    issues.push(`Operational availability: ${train.operationalStatus.replaceAll('_', ' ').toLocaleLowerCase()}.`);
  }
  if (!train.operationalReadiness) issues.push('Operational readiness is not ready.');
  if (train.cleaningStatus === 'DIRTY' || train.cleaningStatus === 'IN_PROGRESS') {
    issues.push(`Cleaning status: ${train.cleaningStatus.replaceAll('_', ' ').toLocaleLowerCase()}.`);
  }
  for (const restriction of train.activeRestrictions ?? []) {
    if (restriction.active) issues.push(restriction.description);
  }
  return issues;
}

/** Builds one conservative, de-duplicated display row per train ID. Eligibility
 * comes only from the existing evaluator results in the readiness assessment. */
export function buildFleetReadinessTableRows(
  fleet: readonly TrainSet[],
  assessment: FleetReadinessAssessment,
  recommendations: readonly FleetPreparationRecommendation[] = [],
): FleetReadinessTableRow[] {
  const fleetById = new Map<string, TrainSet>();
  for (const train of fleet) {
    const id = normalizedTrainId(train.trainId);
    if (id && !fleetById.has(id)) fleetById.set(id, train);
  }

  const assessmentGroups = new Map<string, FleetTrainReadinessAssessment[]>();
  for (const result of assessment.trains) {
    const id = normalizedTrainId(result.trainId);
    const group = assessmentGroups.get(id) ?? [];
    group.push(result);
    assessmentGroups.set(id, group);
  }

  return [...fleetById.entries()].map(([id, train]) => {
    const assessments = assessmentGroups.get(id) ?? [];
    const status: FleetReadinessTableStatus = assessments.some((item) => item.readiness === 'BLOCKED')
      ? 'BLOCKED'
      : assessments.length === 0 || assessments.some((item) => item.readiness === 'NEEDS_DATA' || item.warnings.length > 0)
        ? 'REVIEW_REQUIRED'
        : 'READY';
    const allDeploymentEligible = assessments.length > 0 && assessments.every((item) => item.eligibility.eligibleForDeployment);
    const allStandbyEligible = assessments.length > 0 && assessments.every((item) => item.eligibility.eligibleForStandby);
    const allocationEligibility: FleetAllocationEligibility = allDeploymentEligible
      ? 'DEPLOYMENT'
      : allStandbyEligible
        ? 'STANDBY_ONLY'
        : assessments.length === 0
          ? 'UNKNOWN'
          : 'NOT_ELIGIBLE';
    const trainRecommendations = recommendations.filter((item) => normalizedTrainId(item.trainId) === id);
    const issues = uniqueMessages([
      ...assessments.flatMap((item) => [
        ...item.blockingReasons.map((reason) => reason.message),
        ...item.needsDataReasons,
        ...item.warnings.map((warning) => warning.message),
      ]),
      ...recordIssues(train),
    ]);
    return {
      trainId: train.trainId,
      train,
      status,
      allocationEligibility,
      mainIssue: issues[0] ?? 'No current maintenance or readiness issue recorded.',
      issues,
      assessments,
      recommendations: trainRecommendations,
    };
  });
}
