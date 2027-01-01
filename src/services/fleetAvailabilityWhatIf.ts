import type { DemandForecastScenario, DepotConfig, OperatingPeriod, TrainSet } from '../types';
import { getDemoOperatingPeriod } from './aiInductionEngine';
import { runPlanningCoordinator, type PlanningCoordinatorResult } from './planningCoordinator';
import type {
  FleetPreparationRecommendationsResult,
  FleetPreparationRecommendation,
  FleetPreparationShortageType,
} from './fleetPreparationRecommendations';

export type FleetAvailabilityOverride =
  | { type: 'TEMPORARY_UNAVAILABILITY'; trainId: string; operatingPeriod: OperatingPeriod }
  | { type: 'MAINTENANCE_HOLD'; trainId: string; operatingPeriod: OperatingPeriod }
  | { type: 'CLEANING_RESTRICTION'; trainId: string; operatingPeriod: OperatingPeriod }
  | { type: 'READINESS_RESTRICTION'; trainId: string; operatingPeriod: OperatingPeriod };

export type FleetAvailabilityScenarioMode = 'WHAT_IF' | 'RESTORE_BASELINE';

export interface FleetAvailabilityWhatIfInput {
  scenarioId: string;
  scenarioName: string;
  mode: FleetAvailabilityScenarioMode;
  assessmentAt: string;
  planningPeriod: OperatingPeriod;
  operatingDate: string;
  selectedHour: number;
  demandScenario: DemandForecastScenario;
  fleetSnapshot: readonly TrainSet[];
  depot: DepotConfig;
  overrides: readonly FleetAvailabilityOverride[];
  preparationRecommendations?: FleetPreparationRecommendationsResult | null;
}

export type WhatIfTrainAssignment = 'DEPLOYMENT' | 'STANDBY' | 'MAINTENANCE_HOLD' | 'UNASSIGNED';

export interface WhatIfTrainAssignmentChange {
  trainId: string;
  baselineAssignment: WhatIfTrainAssignment;
  scenarioAssignment: WhatIfTrainAssignment;
}

export interface WhatIfEligibilityRemoval {
  trainId: string;
  removedFrom: Array<'DEPLOYMENT' | 'STANDBY'>;
}

export type PreparationRecommendationLinkStatus =
  | 'NOT_PROVIDED'
  | 'PERIOD_MISMATCH'
  | 'NO_LINKED_RECOMMENDATIONS'
  | 'LINKED';

export interface WhatIfPreparationRecommendationLink {
  recommendationId: string;
  trainId: string;
  category: FleetPreparationRecommendation['category'];
  actionCode: FleetPreparationRecommendation['actionCode'];
  priority: FleetPreparationRecommendation['priority'];
  relevantShortages: FleetPreparationShortageType[];
  limitation: string;
}

export interface FleetAvailabilityWhatIfComparison {
  originalEligibleFleetCount: number;
  scenarioEligibleFleetCount: number;
  originalEligibleFleetCapacity: number | null;
  scenarioEligibleFleetCapacity: number | null;
  originalDeployedTrainCount: number;
  scenarioDeployedTrainCount: number;
  originalStandbyTrainCount: number;
  scenarioStandbyTrainCount: number;
  originalDeploymentShortage: number;
  scenarioDeploymentShortage: number;
  originalStandbyShortage: number;
  scenarioStandbyShortage: number;
  changedTrainAssignments: WhatIfTrainAssignmentChange[];
  trainsRemovedFromEligibility: WhatIfEligibilityRemoval[];
  newlyUnavailableTrainIds: string[];
  newMaintenanceHoldTrainIds: string[];
  deploymentShortageRemains: boolean;
  standbyShortageRemains: boolean;
}

export interface FleetAvailabilityWhatIfResult {
  scenarioId: string;
  scenarioName: string;
  mode: FleetAvailabilityScenarioMode;
  assessmentAt: string;
  planningPeriod: OperatingPeriod;
  overrides: FleetAvailabilityOverride[];
  baselineResult: PlanningCoordinatorResult;
  scenarioResult: PlanningCoordinatorResult;
  comparison: FleetAvailabilityWhatIfComparison;
  preparationRecommendationLinkStatus: PreparationRecommendationLinkStatus;
  relevantPreparationRecommendations: WhatIfPreparationRecommendationLink[];
  assumptionsAndLimitations: string[];
  simulated: true;
}

function cloneTrain(train: TrainSet): TrainSet {
  return {
    ...train,
    fitnessCertificate: train.fitnessCertificate ? { ...train.fitnessCertificate } : train.fitnessCertificate,
    currentAssignment: train.currentAssignment ? { ...train.currentAssignment } : train.currentAssignment,
    activeRestrictions: train.activeRestrictions?.map((restriction) => ({ ...restriction })),
  };
}

function samePeriod(left: OperatingPeriod, right: OperatingPeriod): boolean {
  return left.start === right.start && left.end === right.end;
}

function assignmentFor(plan: PlanningCoordinatorResult['plan'], trainId: string): WhatIfTrainAssignment {
  if (plan.deployedTrainIds.includes(trainId)) return 'DEPLOYMENT';
  if (plan.standbyTrainIds.includes(trainId)) return 'STANDBY';
  if (plan.maintenanceTrainIds.includes(trainId)) return 'MAINTENANCE_HOLD';
  return 'UNASSIGNED';
}

function validateAndApplyOverrides(
  source: readonly TrainSet[],
  overrides: readonly FleetAvailabilityOverride[],
  planningPeriod: OperatingPeriod,
): TrainSet[] {
  const cloned = source.map(cloneTrain);
  const byId = new Map(cloned.map((train) => [train.trainId.trim().toLocaleUpperCase(), train]));
  const targetedFields = new Map<string, Set<string>>();

  for (const override of overrides) {
    if (!override.trainId.trim()) throw new RangeError('Each hypothetical override requires a train ID.');
    if (!samePeriod(override.operatingPeriod, planningPeriod)) {
      throw new RangeError(`Override for ${override.trainId} does not match the selected planning period.`);
    }
    const key = override.trainId.trim().toLocaleUpperCase();
    const train = byId.get(key);
    if (!train) throw new RangeError(`Unknown train ID in hypothetical override: ${override.trainId}.`);

    let field: string;
    switch (override.type) {
      case 'TEMPORARY_UNAVAILABILITY': field = 'operationalStatus'; break;
      case 'MAINTENANCE_HOLD': field = 'maintenanceStatus'; break;
      case 'CLEANING_RESTRICTION': field = 'cleaningStatus'; break;
      case 'READINESS_RESTRICTION': field = 'operationalReadiness'; break;
      default: throw new RangeError('Unsupported hypothetical fleet override type.');
    }
    const fields = targetedFields.get(key) ?? new Set<string>();
    if (fields.has(field)) throw new RangeError(`Duplicate or conflicting hypothetical overrides for ${override.trainId} field ${field}.`);
    fields.add(field);
    targetedFields.set(key, fields);

    switch (override.type) {
      case 'TEMPORARY_UNAVAILABILITY': train.operationalStatus = 'UNAVAILABLE'; break;
      case 'MAINTENANCE_HOLD': train.maintenanceStatus = 'IN_PROGRESS'; break;
      case 'CLEANING_RESTRICTION': train.cleaningStatus = 'DIRTY'; break;
      case 'READINESS_RESTRICTION': train.operationalReadiness = false; break;
      default: throw new RangeError('Unsupported hypothetical fleet override type.');
    }
  }
  return cloned;
}

function assignmentChanges(
  fleet: readonly TrainSet[],
  baseline: PlanningCoordinatorResult,
  scenario: PlanningCoordinatorResult,
): WhatIfTrainAssignmentChange[] {
  const changes: WhatIfTrainAssignmentChange[] = [];
  for (const train of fleet) {
    const baselineAssignment = assignmentFor(baseline.plan, train.trainId);
    const scenarioAssignment = assignmentFor(scenario.plan, train.trainId);
    if (baselineAssignment !== scenarioAssignment) changes.push({ trainId: train.trainId, baselineAssignment, scenarioAssignment });
  }
  return changes;
}

function eligibilityRemovals(
  baseline: PlanningCoordinatorResult,
  scenario: PlanningCoordinatorResult,
): WhatIfEligibilityRemoval[] {
  const baselineById = new Map((baseline.plan.eligibilityResults ?? []).map((item) => [item.trainId, item]));
  const scenarioById = new Map((scenario.plan.eligibilityResults ?? []).map((item) => [item.trainId, item]));
  const removals: WhatIfEligibilityRemoval[] = [];
  for (const [trainId, original] of baselineById) {
    const after = scenarioById.get(trainId);
    if (!after) continue;
    const removedFrom: WhatIfEligibilityRemoval['removedFrom'] = [];
    if (original.eligibleForDeployment && !after.eligibleForDeployment) removedFrom.push('DEPLOYMENT');
    if (original.eligibleForStandby && !after.eligibleForStandby) removedFrom.push('STANDBY');
    if (removedFrom.length > 0) removals.push({ trainId, removedFrom });
  }
  return removals;
}

function recommendationLinks(
  recommendations: FleetPreparationRecommendationsResult | null | undefined,
  planningPeriod: OperatingPeriod,
  scenario: PlanningCoordinatorResult,
): { status: PreparationRecommendationLinkStatus; links: WhatIfPreparationRecommendationLink[] } {
  if (!recommendations) return { status: 'NOT_PROVIDED', links: [] };
  if (!samePeriod(recommendations.selectedPlanningPeriod, planningPeriod)) return { status: 'PERIOD_MISMATCH', links: [] };
  const shortageTypes: FleetPreparationShortageType[] = [];
  if ((scenario.planningSummary.deploymentShortfall ?? 0) > 0) shortageTypes.push('DEPLOYMENT');
  if ((scenario.planningSummary.standbyShortfall ?? 0) > 0) shortageTypes.push('STANDBY');
  const links = recommendations.recommendations
    .filter((item) => item.shortageImpact === 'COULD_CONTRIBUTE')
    .map((item): WhatIfPreparationRecommendationLink | null => {
      const relevantShortages = item.relatedShortages.filter((type) => shortageTypes.includes(type));
      if (relevantShortages.length === 0) return null;
      return {
        recommendationId: item.recommendationId,
        trainId: item.trainId,
        category: item.category,
        actionCode: item.actionCode,
        priority: item.priority,
        relevantShortages,
        limitation: 'This existing preparation recommendation is a review lead only. The what-if simulation does not perform its action or assume that it resolves the shortage.',
      };
    }).filter((item): item is WhatIfPreparationRecommendationLink => item !== null);
  return { status: links.length > 0 ? 'LINKED' : 'NO_LINKED_RECOMMENDATIONS', links };
}

/**
 * Runs an isolated what-if through the existing planning coordinator twice:
 * once with the untouched baseline and once with overrides applied to clones.
 * It never persists or returns a modified fleet snapshot.
 */
export function simulateFleetAvailabilityWhatIf(input: FleetAvailabilityWhatIfInput): FleetAvailabilityWhatIfResult {
  if (!input.scenarioId.trim()) throw new RangeError('Scenario ID is required.');
  if (!input.scenarioName.trim()) throw new RangeError('Scenario name is required.');
  if (!Number.isFinite(Date.parse(input.assessmentAt))) throw new RangeError('Assessment timestamp must be a valid date/time value.');
  if (!Number.isInteger(input.selectedHour) || input.selectedHour < 0 || input.selectedHour > 23) {
    throw new RangeError('Selected hour must be an integer from 0 through 23.');
  }
  if (input.demandScenario !== 'BASELINE' && input.demandScenario !== 'SURGE') throw new RangeError('Unsupported demand scenario.');
  if (!Array.isArray(input.overrides)) throw new RangeError('Hypothetical overrides must be an array.');
  if (input.mode !== 'WHAT_IF' && input.mode !== 'RESTORE_BASELINE') throw new RangeError('Unsupported what-if scenario mode.');
  if (input.mode === 'RESTORE_BASELINE' && input.overrides.length > 0) {
    throw new RangeError('Restore baseline mode cannot include hypothetical overrides.');
  }

  const expectedPeriod = getExpectedOperatingPeriod(input);
  if (!samePeriod(input.planningPeriod, expectedPeriod)) {
    throw new RangeError('Planning period does not match the selected operating date and hour.');
  }
  const normalizedOverrides = input.overrides.map((override) => ({
    ...override,
    trainId: override.trainId.trim(),
    operatingPeriod: { ...override.operatingPeriod },
  }));
  const baselineFleet = input.fleetSnapshot.map(cloneTrain);
  const scenarioFleet = validateAndApplyOverrides(input.fleetSnapshot, normalizedOverrides, input.planningPeriod);
  const snapshotPrefix = encodeURIComponent(input.scenarioId.trim());
  const planningInput = {
    depot: input.depot,
    operatingDate: input.operatingDate,
    selectedHour: input.selectedHour,
    scenario: input.demandScenario,
  } as const;
  const baselineResult = runPlanningCoordinator({
    ...planningInput,
    snapshotId: `${snapshotPrefix}:baseline`,
    fleet: baselineFleet,
  });
  const scenarioResult = runPlanningCoordinator({
    ...planningInput,
    snapshotId: `${snapshotPrefix}:scenario`,
    fleet: scenarioFleet,
  });
  if (!samePeriod(baselineResult.plan.operatingPeriod ?? baselineResult.planningSummary.selectedOperatingPeriod ?? input.planningPeriod, input.planningPeriod)
    || !samePeriod(scenarioResult.plan.operatingPeriod ?? scenarioResult.planningSummary.selectedOperatingPeriod ?? input.planningPeriod, input.planningPeriod)) {
    throw new RangeError('Planning coordinator output does not match the requested planning period.');
  }

  const comparison: FleetAvailabilityWhatIfComparison = {
    originalEligibleFleetCount: baselineResult.planningSummary.eligibleTrainCount ?? 0,
    scenarioEligibleFleetCount: scenarioResult.planningSummary.eligibleTrainCount ?? 0,
    originalEligibleFleetCapacity: baselineResult.planningSummary.eligibleFleetCapacity,
    scenarioEligibleFleetCapacity: scenarioResult.planningSummary.eligibleFleetCapacity,
    originalDeployedTrainCount: baselineResult.plan.deployedTrainIds.length,
    scenarioDeployedTrainCount: scenarioResult.plan.deployedTrainIds.length,
    originalStandbyTrainCount: baselineResult.plan.standbyTrainIds.length,
    scenarioStandbyTrainCount: scenarioResult.plan.standbyTrainIds.length,
    originalDeploymentShortage: baselineResult.planningSummary.deploymentShortfall ?? 0,
    scenarioDeploymentShortage: scenarioResult.planningSummary.deploymentShortfall ?? 0,
    originalStandbyShortage: baselineResult.planningSummary.standbyShortfall ?? 0,
    scenarioStandbyShortage: scenarioResult.planningSummary.standbyShortfall ?? 0,
    changedTrainAssignments: assignmentChanges(input.fleetSnapshot, baselineResult, scenarioResult),
    trainsRemovedFromEligibility: eligibilityRemovals(baselineResult, scenarioResult),
    newlyUnavailableTrainIds: normalizedOverrides
      .filter((override) => override.type === 'TEMPORARY_UNAVAILABILITY')
      .map((override) => override.trainId),
    newMaintenanceHoldTrainIds: normalizedOverrides
      .filter((override) => override.type === 'MAINTENANCE_HOLD')
      .map((override) => override.trainId),
    deploymentShortageRemains: (scenarioResult.planningSummary.deploymentShortfall ?? 0) > 0,
    standbyShortageRemains: (scenarioResult.planningSummary.standbyShortfall ?? 0) > 0,
  };
  const recommendationResult = recommendationLinks(input.preparationRecommendations, input.planningPeriod, scenarioResult);

  return {
    scenarioId: input.scenarioId.trim(),
    scenarioName: input.scenarioName.trim(),
    mode: input.mode,
    assessmentAt: input.assessmentAt,
    planningPeriod: { ...input.planningPeriod },
    overrides: normalizedOverrides,
    baselineResult,
    scenarioResult,
    comparison,
    preparationRecommendationLinkStatus: recommendationResult.status,
    relevantPreparationRecommendations: recommendationResult.links,
    assumptionsAndLimitations: [
      'This is a deterministic, local what-if only; no fleet record, React state, Firebase document, or saved schedule is changed.',
      'Only the selected one-hour planning period is simulated. The override does not estimate duration, completion, future return to service, certificate renewal, or repair outcome.',
      'Demand source, demand scenario, depot capacity assumptions, and the deterministic allocator are held constant between baseline and scenario.',
      'Preparation recommendations are review leads only. Their actions are not simulated as completed and cannot be assumed to remove a shortage.',
    ],
    simulated: true,
  };
}

function getExpectedOperatingPeriod(input: Pick<FleetAvailabilityWhatIfInput, 'operatingDate' | 'selectedHour'>): OperatingPeriod {
  return getDemoOperatingPeriod(input.selectedHour, input.operatingDate);
}
