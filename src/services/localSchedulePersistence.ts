import type {
  InductionDecisionPlan,
  InductionScheduleRecord,
  InductionScheduleVersion,
  OperatingPeriod,
  ScheduleActorMetadata,
} from '../types';
import { createGeneratedScheduleVersion } from './scheduleLifecycle';
import { parseInductionScheduleRecord, parseInductionScheduleVersion } from './scheduleLifecycle';

const STORAGE_PREFIX = 'railsync_local_demo_schedule_v1';
export const LOCAL_SCHEDULE_PROVENANCE = 'LOCAL DEMO · NOT VERIFIED' as const;

export interface LocalScheduleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LocalScheduleSnapshot {
  version: 1;
  depotId: string;
  provenance: typeof LOCAL_SCHEDULE_PROVENANCE;
  savedAt: string;
  planningSnapshotKey: string;
  fleetSnapshotReference: string;
  proposalFingerprint: string;
  savedProposalFingerprints: string[];
  source: 'MAPPO' | 'RULE-BASED';
  schedule: InductionScheduleRecord;
  versions: InductionScheduleVersion[];
}

export interface SaveLocalScheduleInput {
  depotId: string;
  plan: InductionDecisionPlan;
  actor: ScheduleActorMetadata;
  planningSnapshotKey: string;
  currentPlanningSnapshotKey: string;
  currentOperatingPeriod: OperatingPeriod;
  fleetSnapshotReference: string;
  source: 'MAPPO' | 'RULE-BASED';
  savedAt: string;
  createId?: () => string;
}

export type SaveLocalScheduleResult =
  | { status: 'SAVED'; snapshot: LocalScheduleSnapshot }
  | { status: 'DUPLICATE'; snapshot: LocalScheduleSnapshot };

function storageKey(depotId: string): string { return `${STORAGE_PREFIX}:${depotId}`; }

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
  }
  return value;
}

function fingerprint(plan: InductionDecisionPlan, planningSnapshotKey: string, fleetSnapshotReference: string, source: SaveLocalScheduleInput['source']): string {
  const { id: _id, timestamp: _timestamp, ...stablePlan } = plan;
  return JSON.stringify(canonical({ stablePlan, planningSnapshotKey, fleetSnapshotReference, source }));
}

function parseSnapshot(value: unknown, depotId: string): LocalScheduleSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Partial<LocalScheduleSnapshot>;
  if (candidate.version !== 1 || candidate.depotId !== depotId || candidate.provenance !== LOCAL_SCHEDULE_PROVENANCE
    || typeof candidate.savedAt !== 'string' || !Number.isFinite(Date.parse(candidate.savedAt))
    || typeof candidate.planningSnapshotKey !== 'string' || !candidate.planningSnapshotKey
    || typeof candidate.fleetSnapshotReference !== 'string' || !candidate.fleetSnapshotReference
    || typeof candidate.proposalFingerprint !== 'string' || !candidate.proposalFingerprint
    || !Array.isArray(candidate.savedProposalFingerprints) || !candidate.savedProposalFingerprints.every((item) => typeof item === 'string')
    || (candidate.source !== 'MAPPO' && candidate.source !== 'RULE-BASED') || !Array.isArray(candidate.versions)
    || !candidate.schedule) return null;
  const schedule = parseInductionScheduleRecord(candidate.schedule, depotId);
  if (!schedule || schedule.id !== candidate.versions[0]?.scheduleId) return null;
  const versions = candidate.versions.map((version) => parseInductionScheduleVersion(version, depotId, schedule.id));
  if (versions.some((version) => version === null)) return null;
  const parsedVersions = versions as InductionScheduleVersion[];
  if (parsedVersions.length === 0 || parsedVersions.at(-1)?.id !== schedule.currentVersionId
    || parsedVersions.at(-1)?.versionNumber !== schedule.currentVersionNumber) return null;
  return { ...candidate, schedule, versions: parsedVersions } as LocalScheduleSnapshot;
}

export function loadLocalScheduleSnapshot(depotId: string, storage: LocalScheduleStorage = localStorage): LocalScheduleSnapshot | null {
  try {
    const raw = storage.getItem(storageKey(depotId));
    return raw ? parseSnapshot(JSON.parse(raw) as unknown, depotId) : null;
  } catch { return null; }
}

export function saveLocalScheduleProposal(
  input: SaveLocalScheduleInput,
  storage: LocalScheduleStorage = localStorage,
): SaveLocalScheduleResult {
  if (!input.depotId.trim() || input.plan.depotId !== input.depotId || !input.fleetSnapshotReference.trim()) {
    throw new Error('The schedule plan, depot, and fleet snapshot reference must match.');
  }
  if (!input.planningSnapshotKey || input.planningSnapshotKey !== input.currentPlanningSnapshotKey) {
    throw new Error('This schedule proposal is stale because its planning snapshot changed. Generate the proposal again.');
  }
  if (!input.plan.operatingPeriod?.start || !input.plan.operatingPeriod.end
    || !Number.isFinite(Date.parse(input.plan.operatingPeriod.start)) || !Number.isFinite(Date.parse(input.plan.operatingPeriod.end))) {
    throw new Error('The schedule proposal is missing a valid operating period.');
  }
  if (input.plan.operatingPeriod.start !== input.currentOperatingPeriod.start
    || input.plan.operatingPeriod.end !== input.currentOperatingPeriod.end
    || input.plan.operatingPeriod.operatingDate !== input.currentOperatingPeriod.operatingDate
    || input.plan.operatingPeriod.hour !== input.currentOperatingPeriod.hour
    || input.plan.operatingPeriod.timeZone !== input.currentOperatingPeriod.timeZone) {
    throw new Error('This schedule proposal is stale because its operating period changed. Generate the proposal again.');
  }

  const previous = loadLocalScheduleSnapshot(input.depotId, storage);
  const proposalFingerprint = fingerprint(input.plan, input.planningSnapshotKey, input.fleetSnapshotReference, input.source);
  if (previous?.savedProposalFingerprints.includes(proposalFingerprint)) return { status: 'DUPLICATE', snapshot: previous };

  const createId = input.createId ?? (() => `local-${crypto.randomUUID()}`);
  const scheduleId = previous?.schedule.id ?? `local-schedule-${crypto.randomUUID()}`;
  const versionId = createId();
  const versionNumber = (previous?.schedule.currentVersionNumber ?? 0) + 1;
  const baseVersion = createGeneratedScheduleVersion(scheduleId, input.depotId, input.plan, input.actor, versionId, input.savedAt);
  const version: InductionScheduleVersion = {
    ...baseVersion,
    versionNumber,
    parentVersionId: previous?.schedule.currentVersionId ?? null,
    action: versionNumber === 1 ? 'GENERATED' : 'REVISED',
    changedPlanFields: previous ? Object.keys(input.plan).filter((key) =>
      JSON.stringify(previous.versions.at(-1)?.plan[key as keyof InductionDecisionPlan])
        !== JSON.stringify(input.plan[key as keyof InductionDecisionPlan])).sort() : [],
  };
  const schedule: InductionScheduleRecord = previous ? {
    ...previous.schedule,
    currentVersionId: version.id,
    currentVersionNumber: version.versionNumber,
    currentStatus: 'GENERATED',
    updatedAt: input.savedAt,
  } : {
    id: scheduleId,
    depotId: input.depotId,
    currentVersionId: version.id,
    currentVersionNumber: version.versionNumber,
    currentStatus: 'GENERATED',
    createdAt: input.savedAt,
    updatedAt: input.savedAt,
    createdBy: { ...input.actor },
    simulated: true,
  };
  const snapshot: LocalScheduleSnapshot = {
    version: 1,
    depotId: input.depotId,
    provenance: LOCAL_SCHEDULE_PROVENANCE,
    savedAt: input.savedAt,
    planningSnapshotKey: input.planningSnapshotKey,
    fleetSnapshotReference: input.fleetSnapshotReference,
    proposalFingerprint,
    savedProposalFingerprints: [...(previous?.savedProposalFingerprints ?? []), proposalFingerprint],
    source: input.source,
    schedule,
    versions: [...(previous?.versions ?? []), version],
  };
  storage.setItem(storageKey(input.depotId), JSON.stringify(snapshot));
  return { status: 'SAVED', snapshot };
}

export function isLocalScheduleSnapshotCurrent(snapshot: LocalScheduleSnapshot, planningSnapshotKey: string, fleetSnapshotReference: string): boolean {
  return snapshot.planningSnapshotKey === planningSnapshotKey && snapshot.fleetSnapshotReference === fleetSnapshotReference;
}
