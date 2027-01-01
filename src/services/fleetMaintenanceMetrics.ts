import type { TrainEligibilityResult, TrainSet } from '../types';

export const FLEET_MAINTENANCE_THRESHOLDS = {
  illustrativeMileageLimitKm: 50_000,
  approachingMileageStartKm: 42_000,
} as const;

export interface FleetMaintenanceMetrics {
  /** Distinct fleet records whose maintenanceStatus is exactly DUE. */
  maintenanceMarkedDueCount: number;
  /** Distinct fleet records whose maintenanceStatus is exactly OVERDUE. */
  maintenanceMarkedOverdueCount: number;
  /** Distinct fleet records at or above the illustrative mileage threshold. */
  mileageThresholdReachedCount: number;
  /** Distinct fleet records in [approaching start, mileage threshold). */
  mileageApproachingThresholdCount: number;
  /** Ineligible records with maintenance-related eligibility evidence. */
  maintenanceEligibilityBlockedCount: number;
  /** Distinct fleet records present in the current plan's maintenance holding list. */
  maintenanceHoldingCount: number;
}

const normalizeTrainId = (trainId: string): string => trainId.trim().toLocaleUpperCase();
const MAINTENANCE_REJECTION_CODES = new Set([
  'UNDER_MAINTENANCE',
  'MAINTENANCE_DUE',
  'MAINTENANCE_OVERDUE',
  'CRITICAL_MAINTENANCE',
]);

/**
 * Calculates separate fleet-record and selected-plan maintenance metrics.
 * Each metric counts a train at most once. Metrics may overlap with one another
 * because they describe distinct facts (for example, a DUE train may also be
 * in maintenance holding). Legacy currentStatus is not used as eligibility evidence.
 */
export function calculateFleetMaintenanceMetrics(
  fleet: readonly TrainSet[],
  eligibilityResults: readonly TrainEligibilityResult[] = [],
  maintenanceHoldingTrainIds: readonly string[] = [],
): FleetMaintenanceMetrics {
  const uniqueFleet = new Map<string, TrainSet>();
  for (const train of fleet) {
    const key = normalizeTrainId(train.trainId);
    if (key && !uniqueFleet.has(key)) uniqueFleet.set(key, train);
  }

  const eligibilityByTrainId = new Map(
    eligibilityResults.map((result) => [normalizeTrainId(result.trainId), result]),
  );
  const holdingIds = new Set(maintenanceHoldingTrainIds.map(normalizeTrainId));

  let maintenanceMarkedDueCount = 0;
  let maintenanceMarkedOverdueCount = 0;
  let mileageThresholdReachedCount = 0;
  let mileageApproachingThresholdCount = 0;
  let maintenanceEligibilityBlockedCount = 0;
  let maintenanceHoldingCount = 0;

  for (const [trainId, train] of uniqueFleet) {
    if (train.maintenanceStatus === 'DUE') maintenanceMarkedDueCount += 1;
    if (train.maintenanceStatus === 'OVERDUE') maintenanceMarkedOverdueCount += 1;

    if (Number.isFinite(train.mileage)) {
      if (train.mileage >= FLEET_MAINTENANCE_THRESHOLDS.illustrativeMileageLimitKm) {
        mileageThresholdReachedCount += 1;
      } else if (train.mileage >= FLEET_MAINTENANCE_THRESHOLDS.approachingMileageStartKm) {
        mileageApproachingThresholdCount += 1;
      }
    }

    const eligibility = eligibilityByTrainId.get(trainId);
    if (eligibility && !eligibility.eligibleForDeployment && (
      train.operationalStatus === 'MAINTENANCE'
      || eligibility.rejectionReasons.some((reason) => MAINTENANCE_REJECTION_CODES.has(reason.code))
    )) {
      maintenanceEligibilityBlockedCount += 1;
    }

    if (holdingIds.has(trainId)) maintenanceHoldingCount += 1;
  }

  return {
    maintenanceMarkedDueCount,
    maintenanceMarkedOverdueCount,
    mileageThresholdReachedCount,
    mileageApproachingThresholdCount,
    maintenanceEligibilityBlockedCount,
    maintenanceHoldingCount,
  };
}
