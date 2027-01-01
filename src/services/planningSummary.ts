import type {
  DemandDataProvenance,
  DemandForecastMethod,
  DemandMeasure,
  DepotConfig,
  HourlyDemandCycle,
  InductionDecisionPlan,
  OperatingPeriod,
  TrainSet,
} from '../types';

export interface PlanningSummary {
  hasConsistentSnapshot: boolean;
  selectedOperatingPeriod: OperatingPeriod | null;
  selectedOperatingPeriodLabel: string;
  forecastedPassengerDemand: number | null;
  peakPassengerDemand: number | null;
  demandProvenance: DemandDataProvenance | 'UNKNOWN';
  demandMethod: DemandForecastMethod | 'UNKNOWN';
  demandMeasure: DemandMeasure | 'UNKNOWN';
  totalFleetCount: number;
  eligibleTrainCount: number | null;
  deployedTrainCount: number | null;
  standbyTrainCount: number | null;
  maintenanceHoldingTrainCount: number | null;
  unassignedTrainCount: number | null;
  requiredTrainEstimate: number | null;
  nominalPassengerCapacityPerTrain: number | null;
  comfortFactor: number | null;
  effectivePassengerCapacityPerTrain: number | null;
  eligibleFleetCapacity: number | null;
  allocatedFleetCapacity: number | null;
  deploymentShortfall: number | null;
  standbyShortfall: number | null;
  /** Allocated capacity / selected-period forecast demand × 100; not capped at 100. */
  demandCoveragePercent: number | null;
  demandCoverageNumeratorAllocatedCapacity: number | null;
  demandCoverageDenominatorForecastDemand: number | null;
  /** Eligible capacity / peak forecast demand × 100; not capped at 100. */
  eligiblePeakDemandCoveragePercent: number | null;
}

/** Human-readable unit label for a demand measure; it does not convert measures. */
export function demandMeasureUnitLabel(measure: DemandMeasure | 'UNKNOWN'): string {
  switch (measure) {
    case 'PASSENGERS_PER_TRAIN_LOAD_WINDOW': return 'passengers / train load window';
    case 'HOURLY_STATION_ENTRIES': return 'station entries / hour';
    case 'HOURLY_ROUTE_ENTRIES': return 'route entries / hour';
    case 'HOURLY_SYSTEM_ENTRIES': return 'system entries / hour';
    default: return 'unit unavailable';
  }
}

const finiteNonNegative = (value: number): boolean => Number.isFinite(value) && value >= 0;
const uniqueIds = (ids: readonly string[]): Set<string> => new Set(ids.map((id) => id.trim().toLocaleUpperCase()));

function hasDisjointKnownAssignments(
  fleetIds: Set<string>,
  decision: InductionDecisionPlan,
): boolean {
  const groups = [
    decision.deployedTrainIds,
    decision.standbyTrainIds,
    decision.maintenanceTrainIds,
    decision.unassignedTrainIds ?? [],
  ];
  const assigned = new Set<string>();
  for (const group of groups) {
    const withinGroup = new Set<string>();
    for (const rawId of group) {
      const id = rawId.trim().toLocaleUpperCase();
      if (!id || !fleetIds.has(id) || withinGroup.has(id) || assigned.has(id)) return false;
      withinGroup.add(id);
      assigned.add(id);
    }
  }
  return decision.unassignedTrainIds === undefined || assigned.size === fleetIds.size;
}

/**
 * Derives comparable values from one selected-cycle, fleet, and decision snapshot.
 * Demand and required-train rounding come from the existing forecast cycle/allocator;
 * this service only summarizes them and does not rerun allocation.
 */
export function calculatePlanningSummary(
  fleet: readonly TrainSet[],
  demandCycles: readonly HourlyDemandCycle[],
  currentCycle: HourlyDemandCycle | null | undefined,
  decision: InductionDecisionPlan,
  depot: DepotConfig,
): PlanningSummary {
  const fleetIds = uniqueIds(fleet.map((train) => train.trainId));
  const eligibilityResults = decision.eligibilityResults;
  const eligibilityIds = new Set((eligibilityResults ?? []).map((result) => result.trainId.trim().toLocaleUpperCase()));
  const eligibilityComplete = eligibilityResults !== undefined
    && eligibilityResults.length === fleet.length
    && fleetIds.size === fleet.length
    && eligibilityIds.size === fleetIds.size
    && [...fleetIds].every((id) => eligibilityIds.has(id));
  const assignmentsValid = hasDisjointKnownAssignments(fleetIds, decision)
    && (eligibilityResults ?? []).every((result) => {
      const trainId = result.trainId.trim().toLocaleUpperCase();
      if (decision.deployedTrainIds.some((id) => id.trim().toLocaleUpperCase() === trainId) && !result.eligibleForDeployment) return false;
      if (decision.standbyTrainIds.some((id) => id.trim().toLocaleUpperCase() === trainId) && !result.eligibleForStandby) return false;
      return true;
    });

  const period = currentCycle?.demandForecast?.operatingPeriod ?? decision.operatingPeriod ?? null;
  const currentCyclePeriod = currentCycle?.demandForecast?.operatingPeriod;
  const periodsMatch = !currentCyclePeriod || !decision.operatingPeriod
    || (currentCyclePeriod.start === decision.operatingPeriod.start && currentCyclePeriod.end === decision.operatingPeriod.end);
  const currentCycleMatchesDecision = !currentCycle || (
    currentCycle.predictedDemand === decision.predictedDemand
    && currentCycle.requiredTrains === decision.requiredTrains
  );
  const selectedDemand = currentCycle && finiteNonNegative(currentCycle.predictedDemand)
    ? currentCycle.predictedDemand
    : null;
  const demandValues = demandCycles.map((cycle) => cycle.predictedDemand);
  const peakDemand = demandValues.length > 0 && demandValues.every(finiteNonNegative)
    ? Math.max(...demandValues)
    : null;
  const forecast = currentCycle?.demandForecast ?? decision.demandForecast;

  const nominalCapacity = finiteNonNegative(depot.nominalTrainCapacity) && depot.nominalTrainCapacity > 0
    ? depot.nominalTrainCapacity
    : null;
  const comfortFactor = Number.isFinite(depot.comfortFactor) && depot.comfortFactor > 0 && depot.comfortFactor <= 1
    ? depot.comfortFactor
    : null;
  const effectiveCapacity = nominalCapacity !== null && comfortFactor !== null
    ? Math.round(nominalCapacity * comfortFactor)
    : null;
  const requiredTrainEstimate = currentCycleMatchesDecision && selectedDemand !== null
    && Number.isInteger(decision.requiredTrains) && decision.requiredTrains >= 0
    ? decision.requiredTrains
    : null;

  const hasConsistentSnapshot = eligibilityComplete && assignmentsValid && periodsMatch && currentCycleMatchesDecision;
  const eligibleTrainCount = hasConsistentSnapshot
    ? eligibilityResults.filter((result) => result.eligibleForDeployment).length
    : null;
  const deployedTrainCount = hasConsistentSnapshot ? uniqueIds(decision.deployedTrainIds).size : null;
  const standbyTrainCount = hasConsistentSnapshot ? uniqueIds(decision.standbyTrainIds).size : null;
  const maintenanceHoldingTrainCount = hasConsistentSnapshot ? uniqueIds(decision.maintenanceTrainIds).size : null;
  const unassignedTrainCount = hasConsistentSnapshot
    ? decision.unassignedTrainIds
      ? uniqueIds(decision.unassignedTrainIds).size
      : Math.max(0, fleetIds.size - (deployedTrainCount ?? 0) - (standbyTrainCount ?? 0) - (maintenanceHoldingTrainCount ?? 0))
    : null;

  const eligibleFleetCapacity = eligibleTrainCount !== null && effectiveCapacity !== null
    ? eligibleTrainCount * effectiveCapacity
    : null;
  const allocatedFleetCapacity = deployedTrainCount !== null && effectiveCapacity !== null
    ? deployedTrainCount * effectiveCapacity
    : null;
  const deploymentShortfall = deployedTrainCount !== null && requiredTrainEstimate !== null
    ? Math.max(0, requiredTrainEstimate - deployedTrainCount)
    : null;
  const standbyShortfall = standbyTrainCount !== null && Number.isInteger(depot.minStandbyBuffer) && depot.minStandbyBuffer >= 0
    ? Math.max(0, depot.minStandbyBuffer - standbyTrainCount)
    : null;
  const demandCoveragePercent = allocatedFleetCapacity !== null && selectedDemand !== null && selectedDemand > 0
    ? Number(((allocatedFleetCapacity / selectedDemand) * 100).toFixed(1))
    : null;
  const eligiblePeakDemandCoveragePercent = eligibleFleetCapacity !== null && peakDemand !== null && peakDemand > 0
    ? Number(((eligibleFleetCapacity / peakDemand) * 100).toFixed(1))
    : null;

  return {
    hasConsistentSnapshot,
    selectedOperatingPeriod: period,
    selectedOperatingPeriodLabel: decision.timePeriod ?? 'Operating period unavailable',
    forecastedPassengerDemand: selectedDemand,
    peakPassengerDemand: peakDemand,
    demandProvenance: forecast?.dataProvenance ?? 'UNKNOWN',
    demandMethod: forecast?.method ?? 'UNKNOWN',
    demandMeasure: forecast?.demandMeasure ?? 'UNKNOWN',
    totalFleetCount: fleetIds.size,
    eligibleTrainCount,
    deployedTrainCount,
    standbyTrainCount,
    maintenanceHoldingTrainCount,
    unassignedTrainCount,
    requiredTrainEstimate,
    nominalPassengerCapacityPerTrain: nominalCapacity,
    comfortFactor,
    effectivePassengerCapacityPerTrain: effectiveCapacity,
    eligibleFleetCapacity,
    allocatedFleetCapacity,
    deploymentShortfall,
    standbyShortfall,
    demandCoveragePercent,
    demandCoverageNumeratorAllocatedCapacity: allocatedFleetCapacity,
    demandCoverageDenominatorForecastDemand: selectedDemand,
    eligiblePeakDemandCoveragePercent,
  };
}
