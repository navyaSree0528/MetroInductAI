import type {
  InductionDecisionPlan,
  InductionScheduleVersion,
  ScheduleActorMetadata,
  ScheduleLifecycleAction,
  ScheduleLifecycleStatus,
  ScheduleVersionAction,
} from '../types';

export class ScheduleLifecycleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScheduleLifecycleError';
  }
}

export class SchedulePersistenceError extends Error {
  constructor() {
    super('Schedule changes could not be saved. No successful review action was confirmed; check the connection and reload before retrying.');
    this.name = 'SchedulePersistenceError';
  }
}

export interface ScheduleVersionActionInput {
  action: ScheduleLifecycleAction;
  actor: ScheduleActorMetadata;
  versionId: string;
  createdAt: string;
  reviewNote?: string;
  rejectionReason?: string;
  revisedPlan?: InductionDecisionPlan;
}

function copyPlan(plan: InductionDecisionPlan): InductionDecisionPlan {
  return JSON.parse(JSON.stringify(plan)) as InductionDecisionPlan;
}

function requireActor(actor: ScheduleActorMetadata): void {
  if (!actor.actorId.trim() || !actor.actorLabel.trim()) {
    throw new ScheduleLifecycleError('A reviewer label is required for the simulated review record.');
  }
}

export function createGeneratedScheduleVersion(
  scheduleId: string,
  depotId: string,
  plan: InductionDecisionPlan,
  actor: ScheduleActorMetadata,
  versionId: string,
  createdAt: string,
): InductionScheduleVersion {
  requireActor(actor);
  if (!scheduleId.trim() || !depotId.trim() || !versionId.trim() || plan.depotId !== depotId) {
    throw new ScheduleLifecycleError('The generated plan and simulated schedule identifiers must match.');
  }
  return {
    id: versionId,
    scheduleId,
    depotId,
    versionNumber: 1,
    status: 'GENERATED',
    action: 'GENERATED',
    plan: copyPlan(plan),
    actor: { ...actor },
    createdAt,
    parentVersionId: null,
    reviewNote: null,
    rejectionReason: null,
    changedPlanFields: [],
    simulated: true,
  };
}

function changedFields(previous: InductionDecisionPlan, next: InductionDecisionPlan): string[] {
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  return [...keys].filter((key) => JSON.stringify(previous[key as keyof InductionDecisionPlan]) !==
    JSON.stringify(next[key as keyof InductionDecisionPlan])).sort();
}

const NEXT_STATE: Partial<Record<ScheduleLifecycleAction, ScheduleLifecycleStatus>> = {
  SUBMIT_FOR_REVIEW: 'UNDER_REVIEW',
  APPROVE: 'APPROVED',
  REJECT: 'REJECTED',
  REVISE: 'GENERATED',
};

const VERSION_ACTION: Record<ScheduleLifecycleAction, ScheduleVersionAction> = {
  SUBMIT_FOR_REVIEW: 'SUBMITTED_FOR_REVIEW',
  APPROVE: 'APPROVED',
  REJECT: 'REJECTED',
  REVISE: 'REVISED',
};

export function createScheduleTransitionVersion(
  current: InductionScheduleVersion,
  input: ScheduleVersionActionInput,
): InductionScheduleVersion {
  requireActor(input.actor);
  const expectedState: Record<ScheduleLifecycleAction, ScheduleLifecycleStatus> = {
    SUBMIT_FOR_REVIEW: 'GENERATED',
    APPROVE: 'UNDER_REVIEW',
    REJECT: 'UNDER_REVIEW',
    REVISE: 'REJECTED',
  };
  if (current.status !== expectedState[input.action]) {
    throw new ScheduleLifecycleError(`Cannot ${input.action.toLowerCase().replaceAll('_', ' ')} a schedule in ${current.status} status.`);
  }

  const rejectionReason = input.rejectionReason?.trim() ?? '';
  if (input.action === 'REJECT' && !rejectionReason) {
    throw new ScheduleLifecycleError('A non-empty rejection reason is required.');
  }
  if (rejectionReason.length > 500 || (input.reviewNote?.length ?? 0) > 500) {
    throw new ScheduleLifecycleError('Review notes and rejection reasons must be 500 characters or fewer.');
  }
  if (input.action === 'REVISE' && !input.revisedPlan) {
    throw new ScheduleLifecycleError('A regenerated plan is required to create a rejected-plan revision.');
  }

  const plan = input.action === 'REVISE' ? input.revisedPlan! : current.plan;
  if (!input.versionId.trim() || plan.depotId !== current.depotId) {
    throw new ScheduleLifecycleError('The revised plan must remain in the same depot schedule.');
  }
  return {
    id: input.versionId,
    scheduleId: current.scheduleId,
    depotId: current.depotId,
    versionNumber: current.versionNumber + 1,
    status: NEXT_STATE[input.action]!,
    action: VERSION_ACTION[input.action],
    plan: copyPlan(plan),
    actor: { ...input.actor },
    createdAt: input.createdAt,
    parentVersionId: current.id,
    reviewNote: input.reviewNote?.trim() || null,
    rejectionReason: input.action === 'REJECT' ? rejectionReason : null,
    changedPlanFields: input.action === 'REVISE' ? changedFields(current.plan, plan) : [],
    simulated: true,
  };
}

/** Wraps Firestore transaction failures so callers cannot mistake them for saved review actions. */
export async function runScheduleWrite<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof ScheduleLifecycleError) throw error;
    throw new SchedulePersistenceError();
  }
}
