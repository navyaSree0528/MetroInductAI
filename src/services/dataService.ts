import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  runTransaction,
  type DocumentData,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, isFirebaseEmulatorMode, getAuthenticatedFirebaseUser, hasTrustedDepotWriteAccess, OperationType } from '../firebase';
import {
  TrainSet, MaintenanceReportRecord, InductionDecisionPlan, AuditLogEntry, DepotConfig,
  InductionScheduleRecord, InductionScheduleVersion, ScheduleActorMetadata, ScheduleLifecycleAction,
} from '../types';
import { DEFAULT_DEPOT, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { createGeneratedScheduleVersion, createScheduleTransitionVersion, runScheduleWrite } from './scheduleLifecycle';

const LOCAL_STORAGE_FLEET_KEY = 'metro_fleet_cache';

function cachedFleetKey(uid: string): string { return `${LOCAL_STORAGE_FLEET_KEY}:${uid}`; }
function cachedFleetFor(uid: string): TrainSet[] {
  try {
    const cached = localStorage.getItem(cachedFleetKey(uid));
    return cached ? JSON.parse(cached) as TrainSet[] : INITIAL_DEMO_FLEET;
  } catch { return INITIAL_DEMO_FLEET; }
}
async function requireDepotWriter(depotId: string, expectedUid?: string) {
  const user = await getAuthenticatedFirebaseUser();
  if (!user || (expectedUid && user.uid !== expectedUid)) throw new Error('A Firebase-authenticated user is required. Demo profiles cannot access Firestore.');
  if (!(await hasTrustedDepotWriteAccess(user, depotId))) throw new Error('A trusted depot write claim is required. Sign-in alone does not grant depot authorization.');
  return user;
}

// Helper to seed initial depot and fleet into Firestore
export async function seedInitialDepotData(depotId: string = DEFAULT_DEPOT.id, expectedUid?: string): Promise<void> {
  // Demo records are useful in isolated emulator runs only. Never seed them into
  // a configured Firebase project, even when a trusted manager claim is present.
  if (!isFirebaseEmulatorMode) return;
  const user = await requireDepotWriter(depotId, expectedUid);

  try {
    // 1. Seed Depot
    const depotRef = doc(db, 'depots', depotId);
    await setDoc(depotRef, DEFAULT_DEPOT, { merge: true });

    // 2. Check if trains already exist
    const trainsCollection = collection(db, 'depots', depotId, 'trains');
    const existingSnap = await getDocs(trainsCollection);

    if (existingSnap.empty) {
      console.log('Seeding initial fleet trains to Firestore...');
      for (const train of INITIAL_DEMO_FLEET) {
        await setDoc(doc(db, 'depots', depotId, 'trains', train.id), train);
      }
    }
  } catch (error) {
    console.warn('Firestore seeding encountered error, utilizing local cache fallback:', error);
    if (auth.currentUser?.uid === user.uid) localStorage.setItem(cachedFleetKey(user.uid), JSON.stringify(INITIAL_DEMO_FLEET));
  }
}

// Fetch all trains for a depot with real-time listener
export function subscribeToFleet(
  depotId: string,
  expectedUid: string,
  onUpdate: (trains: TrainSet[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!expectedUid || !auth.currentUser || auth.currentUser.isAnonymous || auth.currentUser.uid !== expectedUid) {
    onUpdate(INITIAL_DEMO_FLEET);
    return () => {};
  }
  const path = `depots/${depotId}/trains`;
  let active = true;
  try {
    const q = collection(db, 'depots', depotId, 'trains');
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        if (!active || auth.currentUser?.uid !== expectedUid) return;
        if (!snapshot.empty) {
          const trains: TrainSet[] = [];
          snapshot.forEach((docSnap) => {
            trains.push(docSnap.data() as TrainSet);
          });
          trains.sort((a, b) => a.trainId.localeCompare(b.trainId));
          localStorage.setItem(cachedFleetKey(expectedUid), JSON.stringify(trains));
          onUpdate(trains);
        } else {
          // If empty, return initial demo fleet
          onUpdate(cachedFleetFor(expectedUid));
        }
      },
      (error) => {
        if (!active || auth.currentUser?.uid !== expectedUid) return;
        console.warn('Realtime subscription error; using this user’s cache or the local synthetic fleet.', error);
        onUpdate(cachedFleetFor(expectedUid));
        if (onError) onError(error);
      }
    );
    return () => { active = false; unsubscribe(); };
  } catch (err) {
    active = false;
    onUpdate(cachedFleetFor(expectedUid));
    if (onError && err instanceof Error) onError(err);
    return () => { active = false; };
  }
}

// Update single train state in Firestore
export async function updateTrainState(depotId: string, train: TrainSet): Promise<void> {
  const user = await requireDepotWriter(depotId);
  const path = `depots/${depotId}/trains/${train.id}`;
  try {
    const trainRef = doc(db, 'depots', depotId, 'trains', train.id);
    await setDoc(trainRef, { ...train, updatedAt: new Date().toISOString() }, { merge: true });

    // Update local cache
    const cached = localStorage.getItem(cachedFleetKey(user.uid));
    if (cached) {
      const fleet: TrainSet[] = JSON.parse(cached);
      const updated = fleet.map((t) => (t.id === train.id ? train : t));
      if (auth.currentUser?.uid === user.uid) localStorage.setItem(cachedFleetKey(user.uid), JSON.stringify(updated));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// Batch apply maintenance diff changes to trains
export async function applyTrainDiffUpdates(
  depotId: string,
  updatedTrains: TrainSet[],
  userId: string,
  fileName: string
): Promise<void> {
  for (const train of updatedTrains) {
    await updateTrainState(depotId, train);
  }

  // Record audit log
  await recordAuditLog({
    id: `audit-${Date.now()}`,
    userId,
    depotId,
    action: 'MAINTENANCE_DIFF_APPROVED',
    details: `Applied verified OCR maintenance report changes from document: ${fileName} across ${updatedTrains.length} train sets.`,
    timestamp: new Date().toISOString(),
  });
}

// Save Maintenance Report to Firestore
export async function saveMaintenanceReport(
  depotId: string,
  report: MaintenanceReportRecord
): Promise<void> {
  await requireDepotWriter(depotId);
  const path = `depots/${depotId}/reports/${report.id}`;
  try {
    const reportRef = doc(db, 'depots', depotId, 'reports', report.id);
    await setDoc(reportRef, report);
  } catch (error) {
    console.warn('Could not persist report to Firestore:', error);
  }
}

// Save Induction Decision
export async function saveInductionDecision(
  depotId: string,
  decision: InductionDecisionPlan,
  userId: string
): Promise<void> {
  const user = await requireDepotWriter(depotId, userId);
  const path = `depots/${depotId}/decisions/${decision.id}`;
  try {
    const decisionRef = doc(db, 'depots', depotId, 'decisions', decision.id);
    await setDoc(decisionRef, decision);

    await recordAuditLog({
      id: `audit-${Date.now()}`,
      userId: user.uid,
      depotId,
      action: 'SIMULATED_PLAN_SAVED',
      details: `Saved an illustrative generated plan for period ${decision.timePeriod}: ${decision.deployedTrainIds.length} deployment candidates, ${decision.standbyTrainIds.length} standby candidates, ${decision.maintenanceTrainIds.length} maintenance-category trains. No approval or dispatch occurred.`,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.warn('Decision storage fallback:', error);
  }
}

export interface ScheduleLifecycleSnapshot {
  schedule: InductionScheduleRecord;
  version: InductionScheduleVersion;
}

function scheduleVersionCollection(depotId: string, scheduleId: string) {
  return collection(db, 'depots', depotId, 'schedules', scheduleId, 'versions');
}

/** Creates a schedule root and immutable GENERATED snapshot in one Firestore transaction. */
export async function createSimulatedSchedule(
  depotId: string,
  plan: InductionDecisionPlan,
  actor: ScheduleActorMetadata,
): Promise<ScheduleLifecycleSnapshot> {
  await requireDepotWriter(depotId, actor.actorId);
  const scheduleId = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const version = createGeneratedScheduleVersion(scheduleId, depotId, plan, actor, versionId, createdAt);
  const schedule: InductionScheduleRecord = {
    id: scheduleId,
    depotId,
    currentVersionId: version.id,
    currentVersionNumber: version.versionNumber,
    currentStatus: version.status,
    createdAt,
    updatedAt: createdAt,
    createdBy: { ...actor },
    simulated: true,
  };
  const scheduleRef = doc(db, 'depots', depotId, 'schedules', scheduleId);
  const versionRef = doc(scheduleVersionCollection(depotId, scheduleId), versionId);

  return runScheduleWrite(() => runTransaction(db, async (transaction) => {
    const [existingSchedule, existingVersion] = await Promise.all([
      transaction.get(scheduleRef), transaction.get(versionRef),
    ]);
    if (existingSchedule.exists() || existingVersion.exists()) throw new Error('Schedule identifier collision.');
    transaction.set(scheduleRef, schedule);
    transaction.set(versionRef, version as unknown as DocumentData);
    return { schedule, version };
  }));
}

/** Appends a lifecycle snapshot and advances the pointer atomically; prior versions are never updated. */
export async function transitionSimulatedSchedule(
  depotId: string,
  scheduleId: string,
  action: ScheduleLifecycleAction,
  actor: ScheduleActorMetadata,
  options: { reviewNote?: string; rejectionReason?: string; revisedPlan?: InductionDecisionPlan } = {},
): Promise<ScheduleLifecycleSnapshot> {
  await requireDepotWriter(depotId, actor.actorId);
  const versionId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const scheduleRef = doc(db, 'depots', depotId, 'schedules', scheduleId);
  const versionCollection = scheduleVersionCollection(depotId, scheduleId);
  const nextVersionRef = doc(versionCollection, versionId);

  return runScheduleWrite(() => runTransaction(db, async (transaction) => {
    const scheduleSnapshot = await transaction.get(scheduleRef);
    if (!scheduleSnapshot.exists()) throw new Error('Schedule does not exist.');
    const schedule = scheduleSnapshot.data() as InductionScheduleRecord;
    if (schedule.depotId !== depotId || schedule.simulated !== true) throw new Error('Schedule metadata is invalid.');

    const currentVersionRef = doc(versionCollection, schedule.currentVersionId);
    const [currentVersionSnapshot, duplicateVersionSnapshot] = await Promise.all([
      transaction.get(currentVersionRef), transaction.get(nextVersionRef),
    ]);
    if (!currentVersionSnapshot.exists() || duplicateVersionSnapshot.exists()) throw new Error('Schedule history is unavailable.');
    const currentVersion = currentVersionSnapshot.data() as InductionScheduleVersion;
    if (currentVersion.id !== schedule.currentVersionId || currentVersion.versionNumber !== schedule.currentVersionNumber ||
      currentVersion.status !== schedule.currentStatus || currentVersion.scheduleId !== scheduleId ||
      currentVersion.depotId !== depotId || currentVersion.simulated !== true) {
      throw new Error('Schedule pointer does not match its current version.');
    }

    const version = createScheduleTransitionVersion(currentVersion, {
      action, actor, versionId, createdAt, ...options,
    });
    const updatedSchedule: InductionScheduleRecord = {
      ...schedule,
      currentVersionId: version.id,
      currentVersionNumber: version.versionNumber,
      currentStatus: version.status,
      updatedAt: createdAt,
    };
    transaction.set(nextVersionRef, version as unknown as DocumentData);
    transaction.update(scheduleRef, {
      currentVersionId: updatedSchedule.currentVersionId,
      currentVersionNumber: updatedSchedule.currentVersionNumber,
      currentStatus: updatedSchedule.currentStatus,
      updatedAt: updatedSchedule.updatedAt,
    });
    return { schedule: updatedSchedule, version };
  }));
}

export function subscribeToLatestSimulatedSchedule(
  depotId: string,
  expectedUid: string,
  onUpdate: (schedule: InductionScheduleRecord | null) => void,
  onError?: (error: Error) => void,
): () => void {
  if (!expectedUid || !auth.currentUser || auth.currentUser.isAnonymous || auth.currentUser.uid !== expectedUid) {
    onUpdate(null);
    return () => {};
  }
  let active = true;
  const latest = query(
    collection(db, 'depots', depotId, 'schedules'),
    orderBy('updatedAt', 'desc'),
    limit(1),
  );
  const unsubscribe = onSnapshot(latest, (snapshot) => {
    if (!active || auth.currentUser?.uid !== expectedUid) return;
    const schedule = snapshot.empty ? null : snapshot.docs[0].data() as InductionScheduleRecord;
    onUpdate(schedule);
  }, (error) => { if (active && auth.currentUser?.uid === expectedUid) onError?.(error); });
  return () => { active = false; unsubscribe(); };
}

export function subscribeToScheduleVersions(
  depotId: string,
  scheduleId: string,
  expectedUid: string,
  onUpdate: (versions: InductionScheduleVersion[]) => void,
  onError?: (error: Error) => void,
): () => void {
  if (!expectedUid || !auth.currentUser || auth.currentUser.isAnonymous || auth.currentUser.uid !== expectedUid) {
    onUpdate([]);
    return () => {};
  }
  let active = true;
  const history = query(scheduleVersionCollection(depotId, scheduleId), orderBy('versionNumber', 'asc'));
  const unsubscribe = onSnapshot(history, (snapshot) => {
    if (!active || auth.currentUser?.uid !== expectedUid) return;
    onUpdate(snapshot.docs.map((item) => item.data() as InductionScheduleVersion));
  }, (error) => { if (active && auth.currentUser?.uid === expectedUid) onError?.(error); });
  return () => { active = false; unsubscribe(); };
}

// Record an Audit Log
export async function recordAuditLog(entry: AuditLogEntry): Promise<boolean> {
  try {
    const user = await requireDepotWriter(entry.depotId, entry.userId);
    const logRef = doc(db, 'auditLogs', entry.id);
    await setDoc(logRef, { ...entry, userId: user.uid });
    return true;
  } catch (error) {
    console.warn('Audit log write was not confirmed.');
    return false;
  }
}
