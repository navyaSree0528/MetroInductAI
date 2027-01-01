import type { OperatingPeriod, TrainSet } from '../types';
import {
  assessFleetReadiness,
  type FleetDeadlineAssessment,
  type FleetReadinessClassification,
} from './fleetReadinessAssessment';
import type { TrainEligibilityRules } from './trainEligibility';

export type FutureFleetRiskCategory =
  | 'CONFIRMED_CURRENT_BLOCKER'
  | 'UPCOMING_DEADLINE_RISK'
  | 'OVERDUE_DEADLINE'
  | 'MISSING_INFORMATION'
  | 'INVALID_INFORMATION';

export type FutureAvailabilityInformationStatus = 'ELIGIBLE_FOR_SELECTED_PERIOD' | 'UNKNOWN';

export interface FutureAvailabilityInformation {
  /** This is an information state, not a predicted return-to-service date. */
  status: FutureAvailabilityInformationStatus;
  estimatedReturnToServiceAt: null;
  reason: string;
}

export interface FutureFleetDeadlineRisk {
  trainId: string;
  currentReadiness: FleetReadinessClassification;
  deadlineType: FleetDeadlineAssessment['field'];
  deadline: FleetDeadlineAssessment;
  riskCategory: FutureFleetRiskCategory;
  deadlineFallsWithinSelectedPeriod: boolean;
  /** Overall eligibility result for the selected period. */
  eligibilityEvaluatorBlocksTrain: boolean;
  /** True only when the evaluator's blocking reason relates to this deadline type. */
  deadlineRelatedEligibilityBlocker: boolean;
  eligibilityBlockingReasons: string[];
  reason: string;
  dataProvenance: NonNullable<TrainSet['dataProvenance']>;
  verificationStatus: NonNullable<TrainSet['verificationStatus']>;
}

export interface FutureFleetReadinessSummary {
  totalTrainCount: number;
  currentReadyTrainCount: number;
  currentBlockedTrainCount: number;
  needsDataTrainCount: number;
  upcomingMaintenanceTrainCount: number;
  upcomingCertificationExpiryTrainCount: number;
  overdueMaintenanceTrainCount: number;
  expiredCertificateTrainCount: number;
  potentialFutureReadinessRiskTrainCount: number;
  unknownFutureAvailabilityTrainCount: number;
}

export interface FutureFleetReadinessMonitoringResult {
  assessmentAt: string;
  selectedPlanningPeriod: OperatingPeriod;
  deadlineHorizonDays: number;
  /** The complete reused Task 2B result is retained as the source of readiness truth. */
  readinessAssessment: ReturnType<typeof assessFleetReadiness>;
  risks: FutureFleetDeadlineRisk[];
  futureAvailabilityByTrainId: Record<string, FutureAvailabilityInformation>;
  summary: FutureFleetReadinessSummary;
}

export interface MonitorFutureFleetReadinessInput {
  fleet: readonly TrainSet[];
  selectedPlanningPeriod: OperatingPeriod;
  assessmentAt: string;
  /** Rolling deadline window; select 1, 7, 30, or another explicit number of days. */
  deadlineHorizonDays: number;
  rules?: TrainEligibilityRules;
}

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
const MAINTENANCE_BLOCKERS = new Set([
  'UNDER_MAINTENANCE',
  'MAINTENANCE_DUE',
  'MAINTENANCE_OVERDUE',
  'CRITICAL_MAINTENANCE',
]);
const CERTIFICATE_BLOCKERS = new Set([
  'CERTIFICATE_INVALID',
  'CERTIFICATE_EXPIRED',
  'CERTIFICATE_SUSPENDED',
  'CERTIFICATE_UNKNOWN',
  'CERTIFICATE_NOT_VALID_FOR_PERIOD',
]);

function dateMilliseconds(value: string): number {
  const result = Date.parse(value);
  if (!Number.isFinite(result)) throw new RangeError('Planning period and assessment timestamp must be valid date/time values.');
  return result;
}

function isWithinSelectedPeriod(deadline: FleetDeadlineAssessment, period: OperatingPeriod): boolean {
  if (deadline.recordedDate === null) return false;
  const deadlineAt = Date.parse(deadline.recordedDate);
  return Number.isFinite(deadlineAt)
    && deadlineAt >= Date.parse(period.start)
    && deadlineAt < Date.parse(period.end);
}

function riskCategory(
  deadline: FleetDeadlineAssessment,
  deadlineRelatedEligibilityBlocker: boolean,
): FutureFleetRiskCategory {
  if (deadline.status === 'MISSING') return 'MISSING_INFORMATION';
  if (deadline.status === 'INVALID') return 'INVALID_INFORMATION';
  if (deadlineRelatedEligibilityBlocker) return 'CONFIRMED_CURRENT_BLOCKER';
  if (deadline.status === 'OVERDUE') return 'OVERDUE_DEADLINE';
  return 'UPCOMING_DEADLINE_RISK';
}

function isWithinMonitoringHorizon(deadline: FleetDeadlineAssessment): boolean {
  return deadline.status === 'UPCOMING' || deadline.status === 'OVERDUE';
}

function riskReason(
  deadline: FleetDeadlineAssessment,
  category: FutureFleetRiskCategory,
): string {
  const label = deadline.field === 'maintenanceDueDate' ? 'Maintenance due date' : 'Certificate expiry date';
  switch (category) {
    case 'CONFIRMED_CURRENT_BLOCKER': return `${label} is associated with an existing eligibility blocker for the selected period.`;
    case 'UPCOMING_DEADLINE_RISK': return `${label} falls within the monitoring horizon; this is a deadline risk, not a predicted failure or confirmed future unavailability.`;
    case 'OVERDUE_DEADLINE': return `${label} is earlier than the assessment timestamp.`;
    case 'MISSING_INFORMATION': return `${label} is not recorded; absence is unknown and is not treated as proof that the requirement is clear.`;
    case 'INVALID_INFORMATION': return `${label} is recorded but cannot be interpreted as a valid deadline.`;
  }
}

function uniqueTrainCount(items: readonly FutureFleetDeadlineRisk[]): number {
  return new Set(items.map((item) => item.trainId.trim().toLocaleUpperCase())).size;
}

/**
 * Evaluates recorded deadline risks using Task 2B and the existing eligibility
 * evaluator. Monitoring horizons are rolling from `assessmentAt`; the selected
 * operating period is half-open [start, end). No completion or breakdown dates
 * are inferred from due dates, mileage, or maintenance status.
 */
export function monitorFutureFleetReadiness(
  input: MonitorFutureFleetReadinessInput,
): FutureFleetReadinessMonitoringResult {
  const assessmentAtMilliseconds = dateMilliseconds(input.assessmentAt);
  const periodStart = dateMilliseconds(input.selectedPlanningPeriod.start);
  const periodEnd = dateMilliseconds(input.selectedPlanningPeriod.end);
  if (periodStart >= periodEnd) throw new RangeError('selectedPlanningPeriod.start must be before its end.');
  if (periodStart < assessmentAtMilliseconds) {
    throw new RangeError('selectedPlanningPeriod must start at or after assessmentAt.');
  }
  if (periodEnd <= assessmentAtMilliseconds) {
    throw new RangeError('selectedPlanningPeriod must end after assessmentAt.');
  }
  if (!Number.isFinite(input.deadlineHorizonDays) || input.deadlineHorizonDays < 0) {
    throw new RangeError('deadlineHorizonDays must be a finite, non-negative number.');
  }

  const readinessAssessment = assessFleetReadiness({
    fleet: input.fleet,
    operatingPeriod: input.selectedPlanningPeriod,
    assessmentAt: input.assessmentAt,
    deadlineHorizonDays: input.deadlineHorizonDays,
    ...(input.rules ? { rules: input.rules } : {}),
  });
  const horizonEnd = assessmentAtMilliseconds + input.deadlineHorizonDays * DAY_MILLISECONDS;
  if (!Number.isFinite(horizonEnd)) throw new RangeError('deadlineHorizonDays is too large to represent.');

  const risks: FutureFleetDeadlineRisk[] = [];
  const futureAvailabilityByTrainId: Record<string, FutureAvailabilityInformation> = {};

  for (const assessment of readinessAssessment.trains) {
    const trainKey = assessment.trainId.trim().toLocaleUpperCase();
    const eligibleForSelectedPeriod = assessment.readiness === 'READY';
    futureAvailabilityByTrainId[trainKey] = eligibleForSelectedPeriod
      ? {
        status: 'ELIGIBLE_FOR_SELECTED_PERIOD',
        estimatedReturnToServiceAt: null,
        reason: 'Existing readiness evaluation passes for the selected period; no date beyond this period is estimated.',
      }
      : {
        status: 'UNKNOWN',
        estimatedReturnToServiceAt: null,
        reason: 'No supported repair start, expected completion, work progress, parts, or resource availability data exists to estimate return to service.',
      };

    const deadlineEntries: Array<{
      deadline: FleetDeadlineAssessment;
      blockerCodes: ReadonlySet<string>;
    }> = [
      { deadline: assessment.maintenanceDeadline, blockerCodes: MAINTENANCE_BLOCKERS },
      { deadline: assessment.certificationDeadline, blockerCodes: CERTIFICATE_BLOCKERS },
    ];
    for (const { deadline, blockerCodes } of deadlineEntries) {
      const deadlineWithinSelectedPeriod = isWithinSelectedPeriod(deadline, input.selectedPlanningPeriod);
      const deadlineWithinMonitoringHorizon = isWithinMonitoringHorizon(deadline)
        && (deadline.status !== 'UPCOMING' || (
          deadline.recordedDate !== null
          && Date.parse(deadline.recordedDate) <= horizonEnd
        ));
      const eligibilityBlockingReasons = assessment.eligibility.rejectionReasons
        .filter((reason) => blockerCodes.has(reason.code))
        .map((reason) => reason.message);
      const hasCurrentDeadlineBlocker = eligibilityBlockingReasons.length > 0;
      const include = deadline.status === 'MISSING'
        || deadline.status === 'INVALID'
        || deadlineWithinSelectedPeriod
        || deadlineWithinMonitoringHorizon
        || hasCurrentDeadlineBlocker;
      if (!include) continue;

      const category = riskCategory(deadline, hasCurrentDeadlineBlocker);
      risks.push({
        trainId: assessment.trainId,
        currentReadiness: assessment.readiness,
        deadlineType: deadline.field,
        deadline,
        riskCategory: category,
        deadlineFallsWithinSelectedPeriod: deadlineWithinSelectedPeriod,
        eligibilityEvaluatorBlocksTrain: !assessment.eligibility.eligibleForDeployment,
        deadlineRelatedEligibilityBlocker: hasCurrentDeadlineBlocker,
        eligibilityBlockingReasons,
        reason: [riskReason(deadline, category), ...eligibilityBlockingReasons].join(' '),
        dataProvenance: assessment.dataProvenance,
        verificationStatus: assessment.verificationStatus,
      });
    }
  }

  const upcomingMaintenanceRisks = risks.filter((risk) => risk.deadlineType === 'maintenanceDueDate'
    && (risk.deadline.status === 'UPCOMING' || risk.deadlineFallsWithinSelectedPeriod));
  const upcomingCertificateRisks = risks.filter((risk) => risk.deadlineType === 'fitnessCertificate.validUntil'
    && (risk.deadline.status === 'UPCOMING' || risk.deadlineFallsWithinSelectedPeriod));
  const overdueMaintenanceRisks = risks.filter((risk) => risk.deadlineType === 'maintenanceDueDate' && risk.deadline.status === 'OVERDUE');
  const expiredCertificateTrainIds = readinessAssessment.trains
    .filter((assessment) => assessment.certificationDeadline.status === 'OVERDUE'
      || assessment.eligibility.rejectionReasons.some((reason) => reason.code === 'CERTIFICATE_EXPIRED'))
    .map((assessment) => assessment.trainId);
  const potentialRiskTrains = risks.filter((risk) => risk.deadlineFallsWithinSelectedPeriod
    || risk.riskCategory === 'UPCOMING_DEADLINE_RISK'
    || risk.riskCategory === 'OVERDUE_DEADLINE'
    || risk.riskCategory === 'CONFIRMED_CURRENT_BLOCKER'
    || risk.riskCategory === 'MISSING_INFORMATION'
    || risk.riskCategory === 'INVALID_INFORMATION');

  return {
    assessmentAt: readinessAssessment.assessmentAt,
    selectedPlanningPeriod: { ...input.selectedPlanningPeriod },
    deadlineHorizonDays: input.deadlineHorizonDays,
    readinessAssessment,
    risks,
    futureAvailabilityByTrainId,
    summary: {
      totalTrainCount: readinessAssessment.summary.totalTrainCount,
      currentReadyTrainCount: readinessAssessment.summary.readyCount,
      currentBlockedTrainCount: readinessAssessment.summary.blockedCount,
      needsDataTrainCount: readinessAssessment.summary.needsDataCount,
      upcomingMaintenanceTrainCount: uniqueTrainCount(upcomingMaintenanceRisks),
      upcomingCertificationExpiryTrainCount: uniqueTrainCount(upcomingCertificateRisks),
      overdueMaintenanceTrainCount: uniqueTrainCount(overdueMaintenanceRisks),
      expiredCertificateTrainCount: new Set(expiredCertificateTrainIds.map((id) => id.trim().toLocaleUpperCase())).size,
      potentialFutureReadinessRiskTrainCount: uniqueTrainCount(potentialRiskTrains),
      unknownFutureAvailabilityTrainCount: Object.values(futureAvailabilityByTrainId).filter((value) => value.status === 'UNKNOWN').length,
    },
  };
}
