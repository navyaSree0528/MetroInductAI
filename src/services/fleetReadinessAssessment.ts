import type {
  FitnessCertificateStatus,
  OperatingPeriod,
  TrainEligibilityWarning,
  TrainRejectionReason,
  TrainSet,
} from '../types';
import {
  DEFAULT_TRAIN_ELIGIBILITY_RULES,
  evaluateTrainEligibility,
  type TrainEligibilityRules,
} from './trainEligibility';

export type FleetReadinessClassification = 'READY' | 'BLOCKED' | 'NEEDS_DATA';
export type FleetDeadlineStatus = 'UPCOMING' | 'OVERDUE' | 'OUTSIDE_HORIZON' | 'MISSING' | 'INVALID';

export interface FleetDeadlineAssessment {
  field: 'maintenanceDueDate' | 'fitnessCertificate.validUntil';
  status: FleetDeadlineStatus;
  /** Original recorded value, retained for audit and display. */
  recordedDate: string | null;
  /** Distance from assessmentAt in whole milliseconds when the date is valid. */
  offsetMilliseconds: number | null;
}

export type FleetReadinessWarning =
  | TrainEligibilityWarning
  | { code: 'MAINTENANCE_DEADLINE_UPCOMING'; message: string }
  | { code: 'CERTIFICATE_EXPIRY_UPCOMING'; message: string }
  | { code: 'MAINTENANCE_DEADLINE_MISSING'; message: string }
  | { code: 'MAINTENANCE_DEADLINE_INVALID'; message: string }
  | { code: 'CERTIFICATE_EXPIRY_MISSING'; message: string }
  | { code: 'CERTIFICATE_EXPIRY_INVALID'; message: string };

export interface FleetTrainReadinessAssessment {
  trainId: string;
  /** READY means eligible for deployment in the selected period. */
  readiness: FleetReadinessClassification;
  eligibility: ReturnType<typeof evaluateTrainEligibility>;
  /** Eligibility reasons that block deployment; standby-only reasons remain in eligibility. */
  blockingReasons: TrainRejectionReason[];
  /** Missing/invalid eligibility evidence. It does not include merely absent optional deadlines. */
  needsDataReasons: string[];
  warnings: FleetReadinessWarning[];
  maintenanceDeadline: FleetDeadlineAssessment;
  certificationDeadline: FleetDeadlineAssessment;
  dataProvenance: NonNullable<TrainSet['dataProvenance']>;
  verificationStatus: NonNullable<TrainSet['verificationStatus']>;
  assessmentAt: string;
}

export interface FleetReadinessAssessmentSummary {
  totalTrainCount: number;
  readyCount: number;
  blockedCount: number;
  needsDataCount: number;
}

export interface FleetReadinessAssessment {
  operatingPeriod: OperatingPeriod;
  assessmentAt: string;
  deadlineHorizonDays: number;
  summary: FleetReadinessAssessmentSummary;
  trains: FleetTrainReadinessAssessment[];
}

export interface AssessFleetReadinessInput {
  fleet: readonly TrainSet[];
  operatingPeriod: OperatingPeriod;
  /** Explicit to keep assessments reproducible and avoid reading the wall clock. */
  assessmentAt: string;
  /** Explicit project/UI choice; this is not an operational maintenance standard. */
  deadlineHorizonDays: number;
  rules?: TrainEligibilityRules;
}

function parseDate(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function deadlineAssessment(
  field: FleetDeadlineAssessment['field'],
  value: unknown,
  assessmentAtMilliseconds: number,
  horizonMilliseconds: number,
): FleetDeadlineAssessment {
  if (value === undefined || value === null || value === '') {
    return { field, status: 'MISSING', recordedDate: null, offsetMilliseconds: null };
  }
  const parsed = parseDate(value);
  if (parsed === null) {
    return {
      field,
      status: 'INVALID',
      recordedDate: typeof value === 'string' ? value : null,
      offsetMilliseconds: null,
    };
  }
  const offsetMilliseconds = parsed - assessmentAtMilliseconds;
  const status: FleetDeadlineStatus = offsetMilliseconds < 0
    ? 'OVERDUE'
    : offsetMilliseconds <= horizonMilliseconds
      ? 'UPCOMING'
      : 'OUTSIDE_HORIZON';
  return {
    field,
    status,
    recordedDate: typeof value === 'string' ? value : null,
    offsetMilliseconds,
  };
}

function requiredDataIssues(
  train: TrainSet,
  eligibility: ReturnType<typeof evaluateTrainEligibility>,
): string[] {
  const issues: string[] = [];
  const codes = new Set(eligibility.rejectionReasons.map((reason) => reason.code));
  const operationalStatuses = new Set(['AVAILABLE', 'UNAVAILABLE', 'MAINTENANCE', 'DEPOT_STATIONARY', 'DEPLOYED', 'STANDBY']);
  const maintenanceStatuses = new Set(['OK', 'DUE', 'OVERDUE', 'IN_PROGRESS']);
  const cleaningStatuses = new Set(['CLEAN', 'DIRTY', 'IN_PROGRESS']);
  const certificateStatuses = new Set(['VALID', 'INVALID', 'EXPIRED', 'SUSPENDED', 'UNKNOWN']);

  if (!train.operationalStatus || !operationalStatuses.has(train.operationalStatus)) {
    issues.push('Operational availability is missing or invalid.');
  }
  if (!maintenanceStatuses.has(train.maintenanceStatus)) issues.push('Maintenance status is missing or invalid.');
  if (!cleaningStatuses.has(train.cleaningStatus)) issues.push('Cleaning status is missing or invalid.');
  if (typeof train.operationalReadiness !== 'boolean') issues.push('Operational readiness is missing or invalid.');
  if (codes.has('MILEAGE_LIMIT_NOT_CONFIGURED')) issues.push('A valid mileage limit is missing.');
  if (!Number.isFinite(train.mileage) || train.mileage < 0) issues.push('Mileage is missing or invalid.');
  if (!train.fitnessCertificate || !certificateStatuses.has(train.fitnessCertificate.status)
    || train.fitnessCertificate.status === 'UNKNOWN') {
    issues.push('Fitness certificate information is missing or unknown.');
  } else {
    const certificate = train.fitnessCertificate;
    if (
      parseDate(certificate.validFrom) === null
      || parseDate(certificate.validUntil) === null
      || (parseDate(certificate.validFrom) ?? 0) >= (parseDate(certificate.validUntil) ?? 0)
    ) {
      issues.push('Fitness certificate validity dates are missing or invalid.');
    }
  }
  if (train.maintenanceDueDate && parseDate(train.maintenanceDueDate) === null) {
    issues.push('Recorded maintenance due date is invalid.');
  }
  if (codes.has('INVALID_OPERATING_PERIOD')) issues.push('The selected operating period is invalid.');

  return [...new Set(issues)];
}

function warningsFor(
  eligibilityWarnings: readonly TrainEligibilityWarning[],
  maintenanceDeadline: FleetDeadlineAssessment,
  certificationDeadline: FleetDeadlineAssessment,
): FleetReadinessWarning[] {
  const warnings: FleetReadinessWarning[] = [...eligibilityWarnings];
  if (maintenanceDeadline.status === 'UPCOMING') warnings.push({
    code: 'MAINTENANCE_DEADLINE_UPCOMING',
    message: 'The recorded maintenance due date falls within the assessment horizon.',
  });
  if (maintenanceDeadline.status === 'MISSING') warnings.push({
    code: 'MAINTENANCE_DEADLINE_MISSING',
    message: 'No maintenance due date is recorded; this is unknown, not evidence that maintenance is not due.',
  });
  if (maintenanceDeadline.status === 'INVALID') warnings.push({
    code: 'MAINTENANCE_DEADLINE_INVALID',
    message: 'The recorded maintenance due date cannot be interpreted.',
  });
  if (certificationDeadline.status === 'UPCOMING') warnings.push({
    code: 'CERTIFICATE_EXPIRY_UPCOMING',
    message: 'The recorded certificate expiry falls within the assessment horizon.',
  });
  if (certificationDeadline.status === 'MISSING') warnings.push({
    code: 'CERTIFICATE_EXPIRY_MISSING',
    message: 'No certificate expiry date is available.',
  });
  if (certificationDeadline.status === 'INVALID') warnings.push({
    code: 'CERTIFICATE_EXPIRY_INVALID',
    message: 'The recorded certificate validity dates cannot be interpreted.',
  });
  return warnings;
}

/**
 * Produces an immutable, period-specific view of existing evaluator results and
 * recorded deadlines. It does not estimate return-to-service dates or mutate
 * fleet records. `OUTSIDE_HORIZON` means a valid recorded date is beyond the
 * explicitly supplied horizon; equality with assessmentAt or the horizon end
 * is classified as `UPCOMING`.
 */
export function assessFleetReadiness(input: AssessFleetReadinessInput): FleetReadinessAssessment {
  const assessmentAtMilliseconds = parseDate(input.assessmentAt);
  if (assessmentAtMilliseconds === null) throw new RangeError('assessmentAt must be a valid date/time string.');
  if (!Number.isFinite(input.deadlineHorizonDays) || input.deadlineHorizonDays < 0) {
    throw new RangeError('deadlineHorizonDays must be a finite, non-negative number.');
  }
  const assessmentAt = new Date(assessmentAtMilliseconds).toISOString();
  const horizonMilliseconds = input.deadlineHorizonDays * 24 * 60 * 60 * 1000;
  const rules = input.rules ?? DEFAULT_TRAIN_ELIGIBILITY_RULES;

  const trains = input.fleet.map((train): FleetTrainReadinessAssessment => {
    const eligibility = evaluateTrainEligibility(train, input.operatingPeriod, rules);
    const blockingReasons = eligibility.rejectionReasons.filter((reason) => reason.appliesTo !== 'STANDBY');
    const needsDataReasons = requiredDataIssues(train, eligibility);
    const maintenanceDeadline = deadlineAssessment(
      'maintenanceDueDate', train.maintenanceDueDate, assessmentAtMilliseconds, horizonMilliseconds,
    );
    const certificate = train.fitnessCertificate;
    const certificationDeadline = deadlineAssessment(
      'fitnessCertificate.validUntil',
      certificate?.validUntil,
      assessmentAtMilliseconds,
      horizonMilliseconds,
    );
    if (certificate && (
      parseDate(certificate.validFrom) === null
      || parseDate(certificate.validUntil) === null
      || (parseDate(certificate.validFrom) ?? 0) >= (parseDate(certificate.validUntil) ?? 0)
    )) {
      certificationDeadline.status = 'INVALID';
    }

    const readiness: FleetReadinessClassification = needsDataReasons.length > 0
      ? 'NEEDS_DATA'
      : eligibility.eligibleForDeployment
        ? 'READY'
        : 'BLOCKED';

    return {
      trainId: train.trainId,
      readiness,
      eligibility,
      blockingReasons,
      needsDataReasons,
      warnings: warningsFor(eligibility.warnings, maintenanceDeadline, certificationDeadline),
      maintenanceDeadline,
      certificationDeadline,
      dataProvenance: train.dataProvenance ?? 'UNKNOWN',
      verificationStatus: train.verificationStatus ?? 'UNVERIFIED',
      assessmentAt,
    };
  });

  const summary = trains.reduce<FleetReadinessAssessmentSummary>((counts, train) => {
    counts.totalTrainCount += 1;
    if (train.readiness === 'READY') counts.readyCount += 1;
    else if (train.readiness === 'BLOCKED') counts.blockedCount += 1;
    else counts.needsDataCount += 1;
    return counts;
  }, { totalTrainCount: 0, readyCount: 0, blockedCount: 0, needsDataCount: 0 });

  return {
    operatingPeriod: { ...input.operatingPeriod },
    assessmentAt,
    deadlineHorizonDays: input.deadlineHorizonDays,
    summary,
    trains,
  };
}

/** Exposes the source status type without duplicating its allowed values. */
export type FleetReadinessCertificateStatus = FitnessCertificateStatus;
