import type {
  OperatingPeriod,
  TrainAvailabilityStatus,
  TrainEligibilityResult,
  TrainEligibilityWarning,
  TrainRejectionReason,
  TrainRejectionReasonCode,
  TrainSet,
} from '../types';

export type { TrainEligibilityResult, TrainEligibilityWarning, TrainRejectionReason, TrainRejectionReasonCode } from '../types';

export type PlannedOperatingPeriod = OperatingPeriod;

export type TrainEligibilityWarningCode = TrainEligibilityWarning['code'];

export interface TrainEligibilityRules {
  /** Warn at or above this fraction of the train's configured mileage limit. */
  mileageWarningThresholdRatio: number;
  /** Require CLEAN status before either deployment or standby eligibility. */
  requireCleanForService: boolean;
  /** Statuses that can be considered available for a new operating period. */
  availableOperationalStatuses: readonly TrainAvailabilityStatus[];
}

/**
 * Prototype defaults, not official railway standards. Configure these rules
 * from approved project policy before using this evaluator operationally.
 */
export const DEFAULT_TRAIN_ELIGIBILITY_RULES: TrainEligibilityRules = {
  mileageWarningThresholdRatio: 0.9,
  requireCleanForService: true,
  availableOperationalStatuses: ['AVAILABLE', 'STANDBY', 'DEPOT_STATIONARY'],
};

function parseInstant(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function overlaps(
  firstStart: number,
  firstEnd: number,
  secondStart: number,
  secondEnd: number
): boolean {
  // Operating periods use [start, end), so adjacent assignments do not overlap.
  return firstStart < secondEnd && secondStart < firstEnd;
}

/**
 * Evaluates whether a train can be considered for deployment or standby.
 * It is pure: it does not read the clock, mutate the train, assign a role,
 * generate random data, or access external services.
 *
 * A missing operational status, certificate, or mileage limit fails closed.
 * Certificate validity is checked over the complete [start, end) period.
 */
export function evaluateTrainEligibility(
  train: TrainSet,
  period: PlannedOperatingPeriod,
  rules: TrainEligibilityRules = DEFAULT_TRAIN_ELIGIBILITY_RULES
): TrainEligibilityResult {
  const rejectionReasons: TrainRejectionReason[] = [];
  const warnings: TrainEligibilityWarning[] = [];
  const addRejection = (
    code: TrainRejectionReasonCode,
    message: string,
    restrictionCode?: string,
    appliesTo: TrainRejectionReason['appliesTo'] = 'BOTH'
  ) => {
    rejectionReasons.push({ code, message, appliesTo, ...(restrictionCode ? { restrictionCode } : {}) });
  };

  const start = parseInstant(period.start);
  const end = parseInstant(period.end);
  if (start === null || end === null || start >= end) {
    addRejection('INVALID_OPERATING_PERIOD', 'The operating period must have valid ISO 8601 start and end instants, with start before end.');
    return {
      trainId: train.trainId,
      eligibleForDeployment: false,
      eligibleForStandby: false,
      rejectionReasons,
      warnings,
    };
  }

  if (!train.operationalStatus) {
    addRejection('UNKNOWN_OPERATIONAL_STATUS', 'Operational status is missing; the legacy currentStatus field is not enough to confirm period availability.');
  } else if (!rules.availableOperationalStatuses.includes(train.operationalStatus)) {
    addRejection('UNAVAILABLE', `Operational status ${train.operationalStatus} is not available for a new assignment.`);
  }

  if (train.maintenanceStatus === 'IN_PROGRESS') {
    addRejection('UNDER_MAINTENANCE', 'The train is currently under maintenance.');
  } else if (train.maintenanceStatus === 'DUE') {
    addRejection('MAINTENANCE_DUE', 'Maintenance is marked due for this prototype.');
  } else if (train.maintenanceStatus === 'OVERDUE') {
    addRejection('MAINTENANCE_OVERDUE', 'Maintenance is marked overdue for this prototype.');
  }

  if (train.maintenanceDueDate) {
    const dueAt = parseInstant(train.maintenanceDueDate);
    if (dueAt === null) {
      addRejection('MAINTENANCE_DUE', 'The configured maintenance due date is invalid.');
    } else if (dueAt < end && train.maintenanceStatus === 'OK') {
      addRejection('MAINTENANCE_DUE', 'Maintenance is due before the planned operating period ends.');
    }
  }

  for (const restriction of train.activeRestrictions ?? []) {
    if (!restriction.active) continue;
    if (restriction.criticalMaintenance) {
      addRejection('CRITICAL_MAINTENANCE', restriction.description, restriction.code);
    } else if (restriction.blocksDeployment) {
      addRejection('ACTIVE_RESTRICTION', restriction.description, restriction.code);
    }
  }

  const certificate = train.fitnessCertificate;
  if (!certificate) {
    addRejection('CERTIFICATE_UNKNOWN', 'No fitness certificate record is available.');
  } else {
    if (certificate.status === 'INVALID') {
      addRejection('CERTIFICATE_INVALID', 'The fitness certificate is marked invalid.');
    } else if (certificate.status === 'EXPIRED') {
      addRejection('CERTIFICATE_EXPIRED', 'The fitness certificate is marked expired.');
    } else if (certificate.status === 'SUSPENDED') {
      addRejection('CERTIFICATE_SUSPENDED', 'The fitness certificate is suspended.');
    } else if (certificate.status === 'UNKNOWN') {
      addRejection('CERTIFICATE_UNKNOWN', 'Fitness certificate status is unknown.');
    } else {
      const validFrom = parseInstant(certificate.validFrom);
      const validUntil = parseInstant(certificate.validUntil);
      if (validFrom === null || validUntil === null || validFrom >= validUntil) {
        addRejection('CERTIFICATE_INVALID', 'Fitness certificate validity dates are invalid.');
      } else if (validFrom > start || validUntil < end) {
        addRejection('CERTIFICATE_NOT_VALID_FOR_PERIOD', 'The certificate does not cover the complete planned operating period.');
      }
    }
  }

  if (train.mileageLimitKm === undefined || !Number.isFinite(train.mileageLimitKm) || train.mileageLimitKm <= 0) {
    addRejection('MILEAGE_LIMIT_NOT_CONFIGURED', 'A positive configured mileage limit is required.');
  } else if (!Number.isFinite(train.mileage) || train.mileage < 0) {
    addRejection('MILEAGE_LIMIT_EXCEEDED', 'Mileage is missing or invalid and cannot be shown to be within the configured limit.');
  } else if (train.mileage > train.mileageLimitKm) {
    addRejection('MILEAGE_LIMIT_EXCEEDED', `Mileage ${train.mileage} km exceeds the configured ${train.mileageLimitKm} km limit.`);
  } else if (
    train.mileage >= train.mileageLimitKm * rules.mileageWarningThresholdRatio &&
    rules.mileageWarningThresholdRatio > 0 &&
    rules.mileageWarningThresholdRatio <= 1
  ) {
    warnings.push({
      code: 'MILEAGE_NEAR_LIMIT',
      message: `Mileage is at or above ${Math.round(rules.mileageWarningThresholdRatio * 100)}% of the configured limit.`,
    });
  }

  if (train.cleaningStatus === 'IN_PROGRESS') {
    addRejection('CLEANING_IN_PROGRESS', 'Cleaning is in progress during evaluation; this prototype does not assume cleaning will finish in time.');
  } else if (rules.requireCleanForService && train.cleaningStatus === 'DIRTY') {
    addRejection('CLEANING_REQUIRED', 'The train is dirty and must be cleaned before service.');
  }

  if (!train.operationalReadiness) {
    addRejection('NOT_OPERATIONALLY_READY', 'The train is not marked operationally ready.');
  }

  const assignment = train.currentAssignment;
  if (assignment) {
    const assignedStart = parseInstant(assignment.periodStart);
    const assignedEnd = parseInstant(assignment.periodEnd);
    if (
      assignedStart === null ||
      assignedEnd === null ||
      assignedStart >= assignedEnd ||
      overlaps(start, end, assignedStart, assignedEnd)
    ) {
      addRejection('CONFLICTING_SCHEDULE_ASSIGNMENT', 'The train has an invalid or overlapping schedule assignment.');
    }
  }

  const eligibleForDeployment = rejectionReasons.length === 0;
  if (eligibleForDeployment && train.standbyEligible === false) {
    addRejection(
      'NOT_STANDBY_ELIGIBLE',
      'The train is otherwise serviceable but is not approved for standby consideration.',
      undefined,
      'STANDBY'
    );
  }

  return {
    trainId: train.trainId,
    eligibleForDeployment,
    eligibleForStandby: eligibleForDeployment && train.standbyEligible !== false,
    rejectionReasons,
    warnings,
  };
}
