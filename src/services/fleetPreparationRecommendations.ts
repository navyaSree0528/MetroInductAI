import type { TrainRejectionReasonCode, TrainSet } from '../types';
import type {
  FleetDeadlineAssessment,
  FleetReadinessClassification,
} from './fleetReadinessAssessment';
import type {
  FutureFleetDeadlineRisk,
  FutureFleetReadinessMonitoringResult,
} from './futureFleetReadinessMonitoring';
import type { PlanningSummary } from './planningSummary';

export type FleetPreparationRecommendationCategory =
  | 'MAINTENANCE'
  | 'CERTIFICATION'
  | 'CLEANING_READINESS'
  | 'OPERATIONAL_READINESS'
  | 'OPERATIONAL_RESTRICTION'
  | 'DATA_VERIFICATION';

export type FleetPreparationRecommendationPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type FleetPreparationActionCode =
  | 'SCHEDULE_MAINTENANCE_REVIEW'
  | 'REVIEW_MAINTENANCE_DEADLINE'
  | 'VERIFY_MAINTENANCE_RECORD'
  | 'REVIEW_MILEAGE_LIMIT'
  | 'SCHEDULE_CERTIFICATION_REVIEW'
  | 'VERIFY_CERTIFICATE_RECORD'
  | 'PREPARE_CLEANING'
  | 'VERIFY_OPERATIONAL_READINESS'
  | 'REVIEW_OPERATIONAL_AVAILABILITY'
  | 'REVIEW_ACTIVE_RESTRICTION'
  | 'REVIEW_ASSIGNMENT_CONFLICT'
  | 'VERIFY_FLEET_RECORD'
  | 'REVIEW_STANDBY_ELIGIBILITY';

export interface FleetPreparationEvidence {
  source: 'FUTURE_READINESS_MONITOR' | 'READINESS_ASSESSMENT' | 'ELIGIBILITY_EVALUATOR' | 'FLEET_PROVENANCE' | 'PLANNING_SUMMARY';
  field: string;
  value: string | number | boolean | null;
}

export type FleetPreparationShortageType = 'DEPLOYMENT' | 'STANDBY';
export type FleetPreparationShortageImpact = 'COULD_CONTRIBUTE' | 'NO_CURRENT_SHORTAGE_SIGNAL' | 'NOT_ASSESSABLE';

export interface FleetPreparationRecommendation {
  recommendationId: string;
  trainId: string;
  category: FleetPreparationRecommendationCategory;
  actionCode: FleetPreparationActionCode;
  recommendedAction: string;
  priority: FleetPreparationRecommendationPriority;
  explanation: string;
  evidence: FleetPreparationEvidence[];
  currentReadiness: FleetReadinessClassification;
  relatedDeadline: FleetDeadlineAssessment | null;
  dataProvenance: NonNullable<TrainSet['dataProvenance']>;
  verificationStatus: NonNullable<TrainSet['verificationStatus']>;
  humanReviewRequired: true;
  shortageImpact: FleetPreparationShortageImpact;
  relatedShortages: FleetPreparationShortageType[];
}

export type PlanningShortageContextStatus =
  | 'NOT_PROVIDED'
  | 'INCONSISTENT_SUMMARY'
  | 'PERIOD_MISMATCH'
  | 'FLEET_COUNT_MISMATCH'
  | 'REQUIREMENTS_UNAVAILABLE'
  | 'ALIGNED_COUNTS';

export interface FleetPreparationShortageAwareness {
  status: PlanningShortageContextStatus;
  requiredDeploymentTrains: number | null;
  eligibleTrainCount: number | null;
  deploymentShortfall: number | null;
  standbyShortfall: number | null;
  potentiallyAffectedDeploymentTrainCount: number;
  potentiallyAffectedStandbyTrainCount: number;
  potentiallyAffectedUniqueTrainCount: number;
  limitation: string | null;
}

export interface FleetPreparationRecommendationSummary {
  totalRecommendations: number;
  criticalRecommendations: number;
  highPriorityRecommendations: number;
  mediumPriorityRecommendations: number;
  lowPriorityRecommendations: number;
  uniqueTrainsRequiringAttention: number;
  recommendationsByCategory: Record<FleetPreparationRecommendationCategory, number>;
  shortageAwareness: FleetPreparationShortageAwareness;
}

export interface FleetPreparationRecommendationsResult {
  assessmentAt: string;
  selectedPlanningPeriod: FutureFleetReadinessMonitoringResult['selectedPlanningPeriod'];
  recommendations: FleetPreparationRecommendation[];
  summary: FleetPreparationRecommendationSummary;
}

export interface GenerateFleetPreparationRecommendationsInput {
  monitoring: FutureFleetReadinessMonitoringResult;
  planningSummary?: PlanningSummary | null;
}

const MAINTENANCE_BLOCKERS = new Set<TrainRejectionReasonCode>([
  'UNDER_MAINTENANCE', 'MAINTENANCE_DUE', 'MAINTENANCE_OVERDUE', 'CRITICAL_MAINTENANCE',
]);
const CERTIFICATION_BLOCKERS = new Set<TrainRejectionReasonCode>([
  'CERTIFICATE_INVALID', 'CERTIFICATE_EXPIRED', 'CERTIFICATE_SUSPENDED', 'CERTIFICATE_UNKNOWN',
  'CERTIFICATE_NOT_VALID_FOR_PERIOD',
]);
const CERTIFICATE_DATA_REASON = /fitness certificate|certificate validity date/i;
const MAINTENANCE_DEADLINE_DATA_REASON = /maintenance due date/i;

function isVerified(
  provenance: NonNullable<TrainSet['dataProvenance']>,
  verification: NonNullable<TrainSet['verificationStatus']>,
): boolean {
  return verification === 'VERIFIED' && (provenance === 'USER_PROVIDED' || provenance === 'IMPORTED');
}

function priorityFor(input: {
  readiness: FleetReadinessClassification;
  verified: boolean;
  risk?: FutureFleetDeadlineRisk;
  criticalRestriction?: boolean;
}): FleetPreparationRecommendationPriority {
  const { readiness, verified, risk, criticalRestriction = false } = input;
  if (verified && (criticalRestriction || (risk?.deadlineRelatedEligibilityBlocker && (
    risk.deadline.status === 'OVERDUE' || risk.deadlineFallsWithinSelectedPeriod
  )))) return 'CRITICAL';
  if (verified && (readiness === 'BLOCKED' || risk?.deadline.status === 'OVERDUE')) return 'HIGH';
  if (readiness === 'NEEDS_DATA' || readiness === 'BLOCKED' || risk?.deadlineFallsWithinSelectedPeriod) return 'MEDIUM';
  if (risk?.deadline.status === 'UPCOMING') return 'MEDIUM';
  return 'LOW';
}

function deadlineEvidence(risk: FutureFleetDeadlineRisk): FleetPreparationEvidence[] {
  return [
    { source: 'FUTURE_READINESS_MONITOR', field: risk.deadline.field, value: risk.deadline.recordedDate },
    { source: 'FUTURE_READINESS_MONITOR', field: `${risk.deadline.field}.status`, value: risk.deadline.status },
    { source: 'FUTURE_READINESS_MONITOR', field: 'deadlineFallsWithinSelectedPeriod', value: risk.deadlineFallsWithinSelectedPeriod },
    ...risk.eligibilityBlockingReasons.map((reason) => ({
      source: 'ELIGIBILITY_EVALUATOR' as const,
      field: 'blockingReason',
      value: reason,
    })),
  ];
}

function shortageContext(
  monitoring: FutureFleetReadinessMonitoringResult,
  planningSummary: PlanningSummary | null | undefined,
): FleetPreparationShortageAwareness {
  const unavailable = (status: PlanningShortageContextStatus, limitation: string): FleetPreparationShortageAwareness => ({
    status,
    requiredDeploymentTrains: null,
    eligibleTrainCount: null,
    deploymentShortfall: null,
    standbyShortfall: null,
    potentiallyAffectedDeploymentTrainCount: 0,
    potentiallyAffectedStandbyTrainCount: 0,
    potentiallyAffectedUniqueTrainCount: 0,
    limitation,
  });
  if (!planningSummary) return unavailable('NOT_PROVIDED', 'No period-matched planning summary was supplied.');
  if (!planningSummary.hasConsistentSnapshot) return unavailable('INCONSISTENT_SUMMARY', 'The supplied planning summary failed its own snapshot consistency checks.');
  const period = planningSummary.selectedOperatingPeriod;
  if (!period || period.start !== monitoring.selectedPlanningPeriod.start || period.end !== monitoring.selectedPlanningPeriod.end) {
    return unavailable('PERIOD_MISMATCH', 'The planning summary does not describe the monitored operating period.');
  }
  const evaluatorEligibleCount = monitoring.readinessAssessment.trains
    .filter((assessment) => assessment.eligibility.eligibleForDeployment).length;
  if (planningSummary.totalFleetCount !== monitoring.readinessAssessment.summary.totalTrainCount
    || planningSummary.eligibleTrainCount !== evaluatorEligibleCount) {
    return unavailable('FLEET_COUNT_MISMATCH', 'Planning and readiness fleet counts do not align; shortage impact was not inferred.');
  }
  if (planningSummary.requiredTrainEstimate === null
    || planningSummary.eligibleTrainCount === null
    || planningSummary.deploymentShortfall === null
    || planningSummary.standbyShortfall === null) {
    return unavailable('REQUIREMENTS_UNAVAILABLE', 'One or more existing deployment or standby requirement values are unavailable.');
  }
  return {
    status: 'ALIGNED_COUNTS',
    requiredDeploymentTrains: planningSummary.requiredTrainEstimate,
    eligibleTrainCount: planningSummary.eligibleTrainCount,
    deploymentShortfall: planningSummary.deploymentShortfall,
    standbyShortfall: planningSummary.standbyShortfall,
    potentiallyAffectedDeploymentTrainCount: 0,
    potentiallyAffectedStandbyTrainCount: 0,
    potentiallyAffectedUniqueTrainCount: 0,
    limitation: 'Counts and period align, but the project has no shared fleet content hash; exact snapshot identity is not proven. Resolving a recommendation is not assumed to make a train eligible or eliminate a shortage.',
  };
}

/**
 * Generates deterministic, advisory-only preparation recommendations from
 * Task 2B/2C outputs. It has no persistence or mutation dependencies.
 */
export function generateFleetPreparationRecommendations(
  input: GenerateFleetPreparationRecommendationsInput,
): FleetPreparationRecommendationsResult {
  const monitoring = input.monitoring;
  const shortage = shortageContext(monitoring, input.planningSummary);
  const assessmentById = new Map(monitoring.readinessAssessment.trains.map((assessment) => [
    assessment.trainId.trim().toLocaleUpperCase(), assessment,
  ]));
  const recommendationMap = new Map<string, FleetPreparationRecommendation>();

  const addRecommendation = (proposal: Omit<FleetPreparationRecommendation,
    'recommendationId' | 'humanReviewRequired' | 'shortageImpact' | 'relatedShortages'>) => {
    const assessment = assessmentById.get(proposal.trainId.trim().toLocaleUpperCase());
    const relatedShortages: FleetPreparationShortageType[] = [];
    if (shortage.status === 'ALIGNED_COUNTS' && assessment) {
      if ((shortage.deploymentShortfall ?? 0) > 0 && !assessment.eligibility.eligibleForDeployment) relatedShortages.push('DEPLOYMENT');
      if ((shortage.standbyShortfall ?? 0) > 0 && !assessment.eligibility.eligibleForStandby) relatedShortages.push('STANDBY');
    }
    const shortageImpact: FleetPreparationShortageImpact = shortage.status !== 'ALIGNED_COUNTS'
      ? 'NOT_ASSESSABLE'
      : relatedShortages.length > 0 ? 'COULD_CONTRIBUTE' : 'NO_CURRENT_SHORTAGE_SIGNAL';
    const evidenceIdentity = proposal.evidence.map((item) => `${item.source}:${item.field}:${String(item.value)}`).join('|');
    const identity = [proposal.trainId.trim().toLocaleUpperCase(), proposal.category, proposal.actionCode, evidenceIdentity].join('::');
    if (recommendationMap.has(identity)) return;
    recommendationMap.set(identity, {
      ...proposal,
      explanation: relatedShortages.length > 0
        ? `${proposal.explanation} This unresolved issue could contribute to a ${relatedShortages.map((type) => type.toLocaleLowerCase()).join(' and ')} shortage; review does not establish clearance or guarantee that the shortage will be eliminated.`
        : proposal.explanation,
      recommendationId: encodeURIComponent(identity),
      humanReviewRequired: true,
      shortageImpact,
      relatedShortages,
    });
  };

  for (const risk of monitoring.risks) {
    const assessment = assessmentById.get(risk.trainId.trim().toLocaleUpperCase());
    if (!assessment) continue;
    const verified = isVerified(risk.dataProvenance, risk.verificationStatus);
    const common = {
      trainId: risk.trainId,
      currentReadiness: risk.currentReadiness,
      relatedDeadline: risk.deadline,
      dataProvenance: risk.dataProvenance,
      verificationStatus: risk.verificationStatus,
      evidence: deadlineEvidence(risk),
    };

    if (risk.riskCategory === 'MISSING_INFORMATION' || risk.riskCategory === 'INVALID_INFORMATION') {
      const isMaintenance = risk.deadlineType === 'maintenanceDueDate';
      addRecommendation({
        ...common,
        category: 'DATA_VERIFICATION',
        actionCode: isMaintenance ? 'VERIFY_MAINTENANCE_RECORD' : 'VERIFY_CERTIFICATE_RECORD',
        recommendedAction: isMaintenance ? 'Verify the recorded maintenance deadline and source record.' : 'Verify the fitness certificate record and validity dates.',
        priority: priorityFor({ readiness: risk.currentReadiness, verified, risk }),
        explanation: `${risk.reason} Check source documentation; do not infer completion, renewal, or clearance.`,
      });
    } else if (risk.deadlineType === 'maintenanceDueDate') {
      const approachingSelectedPeriod = risk.deadlineFallsWithinSelectedPeriod;
      const overdue = risk.deadline.status === 'OVERDUE';
      addRecommendation({
        ...common,
        category: 'MAINTENANCE',
        actionCode: overdue || risk.deadlineRelatedEligibilityBlocker ? 'SCHEDULE_MAINTENANCE_REVIEW' : 'REVIEW_MAINTENANCE_DEADLINE',
        recommendedAction: overdue || risk.deadlineRelatedEligibilityBlocker
          ? 'Schedule a maintenance review with authorized depot staff.'
          : 'Review maintenance requirements before the recorded due date.',
        priority: priorityFor({ readiness: risk.currentReadiness, verified, risk }),
        explanation: `${risk.reason} A due date is not a completion or return-to-service date.`,
      });
    } else {
      const needsImmediateReview = risk.deadline.status === 'OVERDUE' || risk.deadlineRelatedEligibilityBlocker;
      addRecommendation({
        ...common,
        category: 'CERTIFICATION',
        actionCode: needsImmediateReview ? 'SCHEDULE_CERTIFICATION_REVIEW' : 'VERIFY_CERTIFICATE_RECORD',
        recommendedAction: needsImmediateReview
          ? 'Schedule a certificate and inspection status review.'
          : 'Review the recorded certificate expiry before the deadline.',
        priority: priorityFor({ readiness: risk.currentReadiness, verified, risk }),
        explanation: `${risk.reason} No automatic certificate renewal or approval is implied.`,
      });
    }
  }

  for (const assessment of monitoring.readinessAssessment.trains) {
    const verified = isVerified(assessment.dataProvenance, assessment.verificationStatus);
    for (const warning of assessment.eligibility.warnings) {
      if (warning.code !== 'MILEAGE_NEAR_LIMIT') continue;
      addRecommendation({
        trainId: assessment.trainId,
        category: 'MAINTENANCE',
        actionCode: 'REVIEW_MILEAGE_LIMIT',
        recommendedAction: 'Review mileage against this train’s configured mileage limit.',
        priority: priorityFor({ readiness: assessment.readiness, verified }),
        explanation: `${warning.message} This is an evaluator warning, not a maintenance diagnosis.`,
        evidence: [{ source: 'ELIGIBILITY_EVALUATOR', field: warning.code, value: warning.message }],
        currentReadiness: assessment.readiness,
        relatedDeadline: null,
        dataProvenance: assessment.dataProvenance,
        verificationStatus: assessment.verificationStatus,
      });
    }

    for (const reason of assessment.blockingReasons) {
      const common = {
        trainId: assessment.trainId,
        currentReadiness: assessment.readiness,
        relatedDeadline: null,
        dataProvenance: assessment.dataProvenance,
        verificationStatus: assessment.verificationStatus,
        evidence: [{ source: 'ELIGIBILITY_EVALUATOR' as const, field: reason.code, value: reason.message }],
        explanation: `${reason.message} Review the source record and resolve it through the authorized workflow; this recommendation does not clear the restriction.`,
      };
      if (reason.code === 'CLEANING_REQUIRED' || reason.code === 'CLEANING_IN_PROGRESS') {
        addRecommendation({
          ...common,
          category: 'CLEANING_READINESS',
          actionCode: 'PREPARE_CLEANING',
          recommendedAction: 'Complete or confirm cleaning, then reassess readiness.',
          priority: priorityFor({ readiness: assessment.readiness, verified }),
        });
      } else if (reason.code === 'NOT_OPERATIONALLY_READY') {
        addRecommendation({
          ...common,
          category: 'OPERATIONAL_READINESS',
          actionCode: 'VERIFY_OPERATIONAL_READINESS',
          recommendedAction: 'Review the recorded operational-readiness status and its evidence.',
          priority: priorityFor({ readiness: assessment.readiness, verified }),
        });
      } else if (reason.code === 'UNDER_MAINTENANCE' || reason.code === 'MAINTENANCE_DUE' || reason.code === 'MAINTENANCE_OVERDUE') {
        addRecommendation({
          ...common,
          category: 'MAINTENANCE',
          actionCode: 'SCHEDULE_MAINTENANCE_REVIEW',
          recommendedAction: 'Schedule a maintenance review with authorized depot staff.',
          priority: priorityFor({ readiness: assessment.readiness, verified }),
        });
      } else if (reason.code === 'CRITICAL_MAINTENANCE' || reason.code === 'ACTIVE_RESTRICTION') {
        addRecommendation({
          ...common,
          category: 'OPERATIONAL_RESTRICTION',
          actionCode: 'REVIEW_ACTIVE_RESTRICTION',
          recommendedAction: 'Review the active restriction with authorized depot staff.',
          priority: priorityFor({
            readiness: assessment.readiness,
            verified,
            criticalRestriction: reason.code === 'CRITICAL_MAINTENANCE',
          }),
        });
      } else if (reason.code === 'MILEAGE_LIMIT_EXCEEDED') {
        addRecommendation({
          ...common,
          category: 'MAINTENANCE',
          actionCode: 'REVIEW_MILEAGE_LIMIT',
          recommendedAction: 'Review recorded mileage and the configured train mileage limit.',
          priority: priorityFor({ readiness: assessment.readiness, verified }),
        });
      } else if (reason.code === 'UNAVAILABLE' || reason.code === 'CONFLICTING_SCHEDULE_ASSIGNMENT') {
        addRecommendation({
          ...common,
          category: reason.code === 'UNAVAILABLE' ? 'OPERATIONAL_READINESS' : 'OPERATIONAL_RESTRICTION',
          actionCode: reason.code === 'UNAVAILABLE' ? 'REVIEW_OPERATIONAL_AVAILABILITY' : 'REVIEW_ASSIGNMENT_CONFLICT',
          recommendedAction: reason.code === 'UNAVAILABLE'
            ? 'Verify the recorded availability and any source-supported availability information.'
            : 'Resolve or verify the overlapping schedule assignment before planning.',
          priority: priorityFor({ readiness: assessment.readiness, verified }),
        });
      }
    }

    for (const dataReason of assessment.needsDataReasons) {
      if (CERTIFICATE_DATA_REASON.test(dataReason) || MAINTENANCE_DEADLINE_DATA_REASON.test(dataReason)) continue;
      addRecommendation({
        trainId: assessment.trainId,
        category: 'DATA_VERIFICATION',
        actionCode: 'VERIFY_FLEET_RECORD',
        recommendedAction: 'Verify the missing or invalid fleet information before relying on this readiness result.',
        priority: priorityFor({ readiness: assessment.readiness, verified }),
        explanation: `${dataReason} This is an information-quality issue; it is not evidence that physical maintenance is required.`,
        evidence: [{ source: 'READINESS_ASSESSMENT', field: 'needsDataReason', value: dataReason }],
        currentReadiness: assessment.readiness,
        relatedDeadline: null,
        dataProvenance: assessment.dataProvenance,
        verificationStatus: assessment.verificationStatus,
      });
    }

    if ((assessment.dataProvenance === 'IMPORTED' || assessment.dataProvenance === 'USER_PROVIDED' || assessment.dataProvenance === 'UNKNOWN')
      && assessment.verificationStatus !== 'VERIFIED') {
      addRecommendation({
        trainId: assessment.trainId,
        category: 'DATA_VERIFICATION',
        actionCode: 'VERIFY_FLEET_RECORD',
        recommendedAction: 'Review the imported or user-provided fleet record and its source before operational reliance.',
        priority: priorityFor({ readiness: assessment.readiness, verified }),
        explanation: 'The record is not marked verified. Review provenance and supporting source information; no operational fact is inferred.',
        evidence: [
          { source: 'FLEET_PROVENANCE', field: 'dataProvenance', value: assessment.dataProvenance },
          { source: 'FLEET_PROVENANCE', field: 'verificationStatus', value: assessment.verificationStatus },
        ],
        currentReadiness: assessment.readiness,
        relatedDeadline: null,
        dataProvenance: assessment.dataProvenance,
        verificationStatus: assessment.verificationStatus,
      });
    }

    if (assessment.eligibility.rejectionReasons.some((reason) => reason.code === 'NOT_STANDBY_ELIGIBLE')
      && shortage.status === 'ALIGNED_COUNTS' && (shortage.standbyShortfall ?? 0) > 0) {
      addRecommendation({
        trainId: assessment.trainId,
        category: 'OPERATIONAL_RESTRICTION',
        actionCode: 'REVIEW_STANDBY_ELIGIBILITY',
        recommendedAction: 'Review whether the recorded standby eligibility decision has current supporting authorization.',
        priority: priorityFor({ readiness: assessment.readiness, verified }),
        explanation: 'The selected period has a standby shortfall and this train is not standby-eligible. Review does not grant standby approval or guarantee that the shortfall will be resolved.',
        evidence: [
          { source: 'ELIGIBILITY_EVALUATOR', field: 'NOT_STANDBY_ELIGIBLE', value: true },
          { source: 'PLANNING_SUMMARY', field: 'standbyShortfall', value: shortage.standbyShortfall },
        ],
        currentReadiness: assessment.readiness,
        relatedDeadline: null,
        dataProvenance: assessment.dataProvenance,
        verificationStatus: assessment.verificationStatus,
      });
    }
  }

  const recommendations = [...recommendationMap.values()].sort((left, right) => {
    const priorityOrder: Record<FleetPreparationRecommendationPriority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return priorityOrder[left.priority] - priorityOrder[right.priority]
      || left.trainId.localeCompare(right.trainId)
      || left.recommendationId.localeCompare(right.recommendationId);
  });

  const recommendationsByCategory: Record<FleetPreparationRecommendationCategory, number> = {
    MAINTENANCE: 0,
    CERTIFICATION: 0,
    CLEANING_READINESS: 0,
    OPERATIONAL_READINESS: 0,
    OPERATIONAL_RESTRICTION: 0,
    DATA_VERIFICATION: 0,
  };
  const potentiallyAffectedDeploymentTrainIds = new Set<string>();
  const potentiallyAffectedStandbyTrainIds = new Set<string>();
  for (const recommendation of recommendations) {
    recommendationsByCategory[recommendation.category] += 1;
    if (recommendation.relatedShortages.includes('DEPLOYMENT')) potentiallyAffectedDeploymentTrainIds.add(recommendation.trainId.toLocaleUpperCase());
    if (recommendation.relatedShortages.includes('STANDBY')) potentiallyAffectedStandbyTrainIds.add(recommendation.trainId.toLocaleUpperCase());
  }
  const affectedUniqueTrainIds = new Set([
    ...potentiallyAffectedDeploymentTrainIds,
    ...potentiallyAffectedStandbyTrainIds,
  ]);
  const summary: FleetPreparationRecommendationSummary = {
    totalRecommendations: recommendations.length,
    criticalRecommendations: recommendations.filter((item) => item.priority === 'CRITICAL').length,
    highPriorityRecommendations: recommendations.filter((item) => item.priority === 'HIGH').length,
    mediumPriorityRecommendations: recommendations.filter((item) => item.priority === 'MEDIUM').length,
    lowPriorityRecommendations: recommendations.filter((item) => item.priority === 'LOW').length,
    uniqueTrainsRequiringAttention: new Set(recommendations.map((item) => item.trainId.trim().toLocaleUpperCase())).size,
    recommendationsByCategory,
    shortageAwareness: {
      ...shortage,
      potentiallyAffectedDeploymentTrainCount: potentiallyAffectedDeploymentTrainIds.size,
      potentiallyAffectedStandbyTrainCount: potentiallyAffectedStandbyTrainIds.size,
      potentiallyAffectedUniqueTrainCount: affectedUniqueTrainIds.size,
    },
  };

  return {
    assessmentAt: monitoring.assessmentAt,
    selectedPlanningPeriod: { ...monitoring.selectedPlanningPeriod },
    recommendations,
    summary,
  };
}
