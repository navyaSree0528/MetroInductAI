import type {
  InductionScheduleRecord,
  InductionScheduleVersion,
  InductionDecisionPlan,
  ScheduleActorMetadata,
  ScheduleLifecycleAction,
  ScheduleLifecycleStatus,
  ScheduleVersionAction,
} from '../types';

const SCHEDULE_STATUSES: ReadonlySet<string> = new Set(['GENERATED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED']);
const VERSION_ACTIONS: ReadonlySet<string> = new Set(['GENERATED', 'SUBMITTED_FOR_REVIEW', 'APPROVED', 'REJECTED', 'REVISED']);

/** Runtime Firestore boundary: unknown or malformed schedule documents are never cast into app state. */
export function parseInductionScheduleRecord(value: unknown, expectedDepotId: string): InductionScheduleRecord | null {
  if (!isObject(value)) return null;
  if (typeof value.id !== 'string' || !value.id.trim()
    || value.depotId !== expectedDepotId
    || typeof value.currentVersionId !== 'string' || !value.currentVersionId.trim()
    || !Number.isSafeInteger(value.currentVersionNumber) || (value.currentVersionNumber as number) < 1
    || typeof value.currentStatus !== 'string' || !SCHEDULE_STATUSES.has(value.currentStatus)
    || !validDateString(value.createdAt) || !validDateString(value.updatedAt)
    || value.simulated !== true || !isActor(value.createdBy)) return null;
  return value as unknown as InductionScheduleRecord;
}

/** Validate schedule version envelopes and planning summary fields before exposing Firestore data. */
export function parseInductionScheduleVersion(value: unknown, expectedDepotId: string, expectedScheduleId: string): InductionScheduleVersion | null {
  if (!isObject(value) || value.depotId !== expectedDepotId || value.scheduleId !== expectedScheduleId
    || typeof value.id !== 'string' || !value.id.trim()
    || !Number.isSafeInteger(value.versionNumber) || (value.versionNumber as number) < 1
    || typeof value.status !== 'string' || !SCHEDULE_STATUSES.has(value.status)
    || typeof value.action !== 'string' || !VERSION_ACTIONS.has(value.action)
    || !validDateString(value.createdAt) || value.simulated !== true
    || !(value.parentVersionId === null || typeof value.parentVersionId === 'string')
    || !(value.reviewNote === null || typeof value.reviewNote === 'string')
    || !(value.rejectionReason === null || typeof value.rejectionReason === 'string')
    || !Array.isArray(value.changedPlanFields) || !value.changedPlanFields.every((item) => typeof item === 'string')
    || !isActor(value.actor) || !isPlan(value.plan, expectedDepotId)) return null;
  return value as unknown as InductionScheduleVersion;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isActor(value: unknown): boolean {
  return isObject(value) && typeof value.actorId === 'string' && value.actorId.trim().length > 0
    && typeof value.actorLabel === 'string' && value.actorLabel.trim().length > 0;
}

function isPlan(value: unknown, depotId: string): value is InductionDecisionPlan {
  return isObject(value) && value.depotId === depotId && typeof value.id === 'string' && value.id.trim().length > 0
    && typeof value.timePeriod === 'string' && validDateString(value.timestamp)
    && ['predictedDemand', 'requiredTrains', 'lookaheadScore', 'lookaheadProjectedDeficit', 'futureReserveMargin', 'reward']
      .every((key) => typeof value[key] === 'number' && Number.isFinite(value[key]))
    && ['deployedTrainIds', 'standbyTrainIds', 'maintenanceTrainIds'].every((key) => Array.isArray(value[key]) && (value[key] as unknown[]).every((item) => typeof item === 'string'))
    && isObject(value.rationale);
}

function validDateString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value));
}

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
