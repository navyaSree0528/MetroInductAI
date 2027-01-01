import type { DepotConfig, HourlyDemandCycle, InductionDecisionPlan, TrainSet } from '../types';

export interface DashboardMetricSnapshot {
  hasOperationalSnapshot: boolean;
  totalFleetCount: number | null;
  activeDeployedCount: number | null;
  standbyCount: number | null;
  maintenanceCount: number | null;
  activeUtilizationRate: number | null;
  avgSystemMileage: number | null;
  mileageSpread: number | null;
  mileageVariance: number | null;
  eligibleTrainCount: number | null;
  availableCapacity: number | null;
  peakDemand: number | null;
  requiredTrainsForPeak: number | null;
  projectedPeakSatisfaction: number | null;
  projectedNextHourSatisfaction: number | null;
  dailyDemandSatisfaction: number | null;
  currentHourSatisfaction: number | null;
  peakSatisfactionAverage: number | null;
  readinessPercent: number | null;
  nextHourDemand: number | null;
}

const finiteNonNegative = (value: number): boolean => Number.isFinite(value) && value >= 0;
const percentage = (capacity: number, demand: number): number =>
  Math.min(100, Math.round((capacity / demand) * 100));

/**
 * Uses the same eligibility evidence attached to the current deterministic plan.
 * Missing/stale evidence means operational metrics are unknown, not zero.
 */
export function calculateDashboardMetrics(
  fleet: TrainSet[],
  demandCycles: HourlyDemandCycle[],
  decision: InductionDecisionPlan,
  depot: DepotConfig,
  selectedHour: number,
): DashboardMetricSnapshot {
  const resultByTrain = new Map((decision.eligibilityResults ?? []).map((result) => [result.trainId, result]));
  const eligibilityMatchesFleet = decision.eligibilityResults?.length === fleet.length
    && fleet.every((train) => resultByTrain.has(train.trainId));
  const hasOperationalSnapshot = fleet.length > 0 && demandCycles.length > 0 && eligibilityMatchesFleet;

  const mileageValues = fleet.map((train) => train.mileage).filter(finiteNonNegative);
  const totalMileage = mileageValues.reduce((sum, mileage) => sum + mileage, 0);
  const averageMileage = mileageValues.length === fleet.length && fleet.length > 0
    ? totalMileage / fleet.length
    : null;
  const mileageVariance = averageMileage === null
    ? null
    : Math.sqrt(mileageValues.reduce((sum, mileage) => sum + (mileage - averageMileage) ** 2, 0) / mileageValues.length);

  const eligibleTrainCount = hasOperationalSnapshot
    ? decision.eligibilityResults!.filter((result) => result.eligibleForDeployment).length
    : null;
  const effectiveCapacity = Math.round(depot.nominalTrainCapacity * depot.comfortFactor);
  const availableCapacity = eligibleTrainCount === null ? null : eligibleTrainCount * effectiveCapacity;
  const demands = demandCycles.map((cycle) => cycle.predictedDemand);
  const peakDemand = demands.length > 0 && demands.every(finiteNonNegative) ? Math.max(...demands) : null;
  const requiredTrainsForPeak = peakDemand === null ? null : Math.ceil(peakDemand / effectiveCapacity);
  const projectedPeakSatisfaction = peakDemand !== null && peakDemand > 0 && availableCapacity !== null
    ? percentage(availableCapacity, peakDemand)
    : null;

  const nextHour = (selectedHour + 1) % 24;
  const currentCycle = demandCycles.find((cycle) => cycle.hour === selectedHour);
  const nextCycle = demandCycles.find((cycle) => cycle.hour === nextHour);
  const nextHourDemand = nextCycle && finiteNonNegative(nextCycle.predictedDemand) ? nextCycle.predictedDemand : null;
  const projectedNextHourSatisfaction = nextHourDemand !== null && nextHourDemand > 0 && availableCapacity !== null
    ? percentage(availableCapacity, nextHourDemand)
    : null;

  const dailyDemand = demands.every(finiteNonNegative) && demands.length > 0
    ? demands.reduce((sum, demand) => sum + demand, 0)
    : null;
  const dailyCapacity = demandCycles.every((cycle) => finiteNonNegative(cycle.carryingCapacity))
    ? demandCycles.reduce((sum, cycle) => sum + cycle.carryingCapacity, 0)
    : null;
  const dailyDemandSatisfaction = dailyDemand !== null && dailyDemand > 0 && dailyCapacity !== null
    ? percentage(dailyCapacity, dailyDemand)
    : null;
  const peakCycles = demandCycles.filter((cycle) => cycle.isPeak && finiteNonNegative(cycle.satisfactionRate));
  const peakSatisfactionAverage = peakCycles.length > 0
    ? Math.round(peakCycles.reduce((sum, cycle) => sum + cycle.satisfactionRate, 0) / peakCycles.length)
    : null;

  return {
    hasOperationalSnapshot,
    totalFleetCount: fleet.length > 0 ? fleet.length : null,
    activeDeployedCount: hasOperationalSnapshot ? decision.deployedTrainIds.length : null,
    standbyCount: hasOperationalSnapshot ? decision.standbyTrainIds.length : null,
    maintenanceCount: hasOperationalSnapshot ? decision.maintenanceTrainIds.length : null,
    activeUtilizationRate: hasOperationalSnapshot
      ? Math.round((decision.deployedTrainIds.length / fleet.length) * 100)
      : null,
    avgSystemMileage: averageMileage === null ? null : Math.round(averageMileage),
    mileageSpread: mileageValues.length === fleet.length && fleet.length > 0
      ? Math.max(...mileageValues) - Math.min(...mileageValues)
      : null,
    mileageVariance: mileageVariance === null ? null : Math.round(mileageVariance),
    eligibleTrainCount,
    availableCapacity,
    peakDemand,
    requiredTrainsForPeak,
    projectedPeakSatisfaction,
    projectedNextHourSatisfaction,
    dailyDemandSatisfaction: hasOperationalSnapshot ? dailyDemandSatisfaction : null,
    currentHourSatisfaction: hasOperationalSnapshot && currentCycle && finiteNonNegative(currentCycle.satisfactionRate)
      ? currentCycle.satisfactionRate
      : null,
    peakSatisfactionAverage: hasOperationalSnapshot ? peakSatisfactionAverage : null,
    readinessPercent: hasOperationalSnapshot
      ? Math.round((eligibleTrainCount! / fleet.length) * 100)
      : null,
    nextHourDemand,
  };
}
