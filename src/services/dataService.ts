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
  type Unsubscribe,
  type DocumentData,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, isFirebaseEmulatorMode, getAuthenticatedFirebaseUser, hasTrustedDepotWriteAccess, OperationType } from '../firebase';
import {
  TrainSet, MaintenanceReportRecord, InductionDecisionPlan, AuditLogEntry, DepotConfig,
  InductionScheduleRecord, InductionScheduleVersion, ScheduleActorMetadata, ScheduleLifecycleAction,
  MaintenanceBatchTrainProposal, MaintenanceImportField,
} from '../types';
import { DEFAULT_DEPOT, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { createGeneratedScheduleVersion, createScheduleTransitionVersion, parseInductionScheduleRecord, parseInductionScheduleVersion, runScheduleWrite } from './scheduleLifecycle';
import { validateFleetSnapshot } from './fleetDocumentValidation';
import type { MaintenanceHistoryEvent, MaintenanceHistoryPersistResult } from './maintenanceHistoryImport';
import { persistMaintenanceHistoryBatch } from './maintenanceHistoryImport';
import type { DepotMaintenanceEventRecord } from '../types/depotManagement';
import { currentValuesMatchPreview, type SyntheticDemoFleetRow } from './syntheticDemoImport';
import { validateMaintenanceBatchTrainProposal } from './maintenanceUpdateValidation';

const LOCAL_STORAGE_FLEET_KEY = 'metro_fleet_cache';

function cachedFleetKey(uid: string): string { return `${LOCAL_STORAGE_FLEET_KEY}:${uid}`; }
function cachedFleetFor(uid: string, depotId: string): TrainSet[] {
  try {
    const cached = localStorage.getItem(cachedFleetKey(uid));
    if (!cached) return INITIAL_DEMO_FLEET;
    const decoded: unknown = JSON.parse(cached);
    if (!Array.isArray(decoded)) return INITIAL_DEMO_FLEET;
    const documents = decoded.map((data: unknown, index: number) => ({
      documentId: typeof data === 'object' && data !== null && 'id' in data && typeof data.id === 'string' ? data.id : `invalid-cache-entry-${index}`,
      data,
    }));
    const validated = validateFleetSnapshot(documents, depotId);
    return validated.ok ? validated.trains : INITIAL_DEMO_FLEET;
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
          const validated = validateFleetSnapshot(
            snapshot.docs.map((docSnap) => ({ documentId: docSnap.id, data: docSnap.data() })),
            depotId,
          );
          if (!validated.ok) {
            onError?.(new Error(`Fleet snapshot rejected: ${validated.issues.length} document(s) failed validation. No records from this snapshot were applied.`));
            return;
          }
          localStorage.setItem(cachedFleetKey(expectedUid), JSON.stringify(validated.trains));
          onUpdate(validated.trains);
        } else {
          // If empty, return initial demo fleet
          onUpdate(cachedFleetFor(expectedUid, depotId));
        }
      },
      (error) => {
        if (!active || auth.currentUser?.uid !== expectedUid) return;
        console.warn('Realtime subscription error; using this user’s cache or the local synthetic fleet.', error);
        onUpdate(cachedFleetFor(expectedUid, depotId));
        if (onError) onError(error);
      }
    );
    return () => { active = false; unsubscribe(); };
  } catch (err) {
    active = false;
    onUpdate(cachedFleetFor(expectedUid, depotId));
    if (onError && err instanceof Error) onError(err);
    return () => { active = false; };
  }
}

function asMaintenanceEventRecord(documentId: string, value: unknown, depotId: string): DepotMaintenanceEventRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const stringField = (key: string, nullable = false): string | null => {
    const field = data[key];
    return typeof field === 'string' ? field : nullable && field === null ? null : null;
  };
  const eventId = stringField('eventId');
  const trainsetId = stringField('trainsetId');
  const storedDepotId = stringField('depotId');
  const maintenanceType = stringField('maintenanceType');
  const inspectionDate = stringField('inspectionDate');
  const inspectionResult = stringField('inspectionResult');
  const dataProvenance = stringField('dataProvenance');
  const sourceReference = stringField('sourceReference');
  const validationStatus = stringField('validationStatus');
  const importedAt = stringField('importedAt');
  const importedBy = stringField('importedBy');
  const odometerKm = data.odometerKm;
  if (!eventId || eventId !== documentId || !trainsetId || !storedDepotId || storedDepotId !== depotId || !maintenanceType || !inspectionDate || !inspectionResult || !dataProvenance || !sourceReference || !validationStatus || !importedAt || !importedBy || (odometerKm !== null && (typeof odometerKm !== 'number' || !Number.isFinite(odometerKm) || odometerKm < 0))) return null;
  const mapProvenance = dataProvenance.toUpperCase().includes('SYNTHETIC') ? 'SYNTHETIC_DEMO' : 'IMPORTED_UNVERIFIED';
  const stringOrNull = (key: string): string | null => typeof data[key] === 'string' ? data[key] as string : null;
  return {
    eventId, depotId: storedDepotId, trainsetId, category: maintenanceType,
    description: stringOrNull('findingOrDescription'), scheduledAt: stringOrNull('inspectionDate'),
    actualStartAt: stringOrNull('maintenanceStartDate'), completedAt: stringOrNull('maintenanceCompletionDate'),
    status: inspectionResult, nextInspectionAt: stringOrNull('nextDueDate'), sourceReference,
    provenance: mapProvenance, verificationStatus: 'UNVERIFIED', inspectionDate,
    maintenanceType, odometerKm: typeof odometerKm === 'number' ? odometerKm : null,
    inspectionResult, findingOrDescription: stringOrNull('findingOrDescription'), actionTaken: stringOrNull('actionTaken'),
    declaredDataProvenance: dataProvenance, validationStatus, importedAt, importedBy,
    sourceDepotId: stringField('sourceDepotId') ?? undefined,
    sourceMaintenanceType: stringField('sourceMaintenanceType') ?? undefined,
    sourceInspectionResult: stringField('sourceInspectionResult') ?? undefined,
    sourceValidationStatus: stringField('sourceValidationStatus') ?? undefined,
  };
}

export interface SyntheticFleetWriteResult {
  trainId: string;
  status: 'SUCCESS' | 'SKIPPED_CONFLICT' | 'FAILED';
  updatedTrain?: TrainSet;
  error?: string;
}

/** One authorized transaction per synthetic demo train. Conflicts are rechecked against the saved document. */
export async function persistSyntheticDemoFleetRows(
  depotId: string,
  expectedUid: string,
  rows: readonly SyntheticDemoFleetRow[],
): Promise<SyntheticFleetWriteResult[]> {
  const results: SyntheticFleetWriteResult[] = [];
  for (const row of rows) {
    if (row.status !== 'READY') continue;
    try {
      const user = await requireDepotWriter(depotId, expectedUid);
      if (!row.mappedTrain || !row.proposedValues || row.mappedTrain.depotId !== depotId || row.proposedValues.dataProvenance !== 'SYNTHETIC_DEMO' || row.proposedValues.verificationStatus !== 'UNVERIFIED') {
        results.push({ trainId: row.trainId, status: 'SKIPPED_CONFLICT', error: 'Synthetic demo mapping or provenance is invalid.' });
        continue;
      }
      const trainRef = doc(db, 'depots', depotId, 'trains', row.mappedTrain.id);
      const result = await runTransaction(db, async (transaction): Promise<SyntheticFleetWriteResult> => {
        const snapshot = await transaction.get(trainRef);
        if (!snapshot.exists()) return { trainId: row.trainId, status: 'SKIPPED_CONFLICT', error: 'Train record no longer exists in the authorized depot.' };
        const validated = validateFleetSnapshot([{ documentId: snapshot.id, data: snapshot.data() }], depotId);
        if (!validated.ok || !currentValuesMatchPreview(validated.trains[0], row)) {
          return { trainId: row.trainId, status: 'SKIPPED_CONFLICT', error: 'Fleet record changed or failed validation after preview. Review the source again.' };
        }
        const updatedTrain: TrainSet = { ...validated.trains[0], ...row.proposedValues, updatedAt: new Date().toISOString() };
        transaction.set(trainRef, updatedTrain);
        return { trainId: row.trainId, status: 'SUCCESS', updatedTrain };
      });
      results.push(result);
      if (result.status === 'SUCCESS' && auth.currentUser?.uid === user.uid) {
        const cached = localStorage.getItem(cachedFleetKey(user.uid));
        if (cached) {
          const fleet: TrainSet[] = JSON.parse(cached);
          localStorage.setItem(cachedFleetKey(user.uid), JSON.stringify(fleet.map((train) => train.id === result.updatedTrain?.id ? result.updatedTrain : train)));
        }
      }
    } catch (error) {
      results.push({ trainId: row.trainId, status: 'FAILED', error: error instanceof Error ? error.message : 'Synthetic fleet record could not be saved.' });
    }
  }
  return results;
}

/** Subscribes to append-only depot history. Malformed documents are not exposed to application state. */
export function subscribeToMaintenanceHistory(
  depotId: string,
  expectedUid: string,
  onUpdate: (events: DepotMaintenanceEventRecord[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  if (!expectedUid || !auth.currentUser || auth.currentUser.isAnonymous || auth.currentUser.uid !== expectedUid) {
    onUpdate([]);
    return () => undefined;
  }
  try {
    return onSnapshot(collection(db, 'depots', depotId, 'maintenanceEvents'), (snapshot) => {
      if (auth.currentUser?.uid !== expectedUid) return;
      const events = snapshot.docs.map((item) => asMaintenanceEventRecord(item.id, item.data(), depotId));
      if (events.some((event) => event === null)) {
        onError?.(new Error('Maintenance history snapshot contains malformed or cross-depot documents; invalid records were withheld.'));
      }
      onUpdate(events.filter((event): event is DepotMaintenanceEventRecord => event !== null));
    }, (error) => onError?.(error));
  } catch (error) {
    onError?.(error instanceof Error ? error : new Error('Maintenance history could not be loaded.'));
    return () => undefined;
  }
}

/** Each event is created in its own transaction; imports are append-only and never update fleet documents. */
export async function importMaintenanceHistoryEvents(
  depotId: string,
  expectedUid: string,
  events: readonly MaintenanceHistoryEvent[],
): Promise<MaintenanceHistoryPersistResult[]> {
  await requireDepotWriter(depotId, expectedUid);
  return persistMaintenanceHistoryBatch(events, {
    async create(event) {
      const user = await requireDepotWriter(depotId, expectedUid);
      if (event.depotId !== depotId || !/^T-(?:10[1-9]|11[0-2])$/.test(event.trainsetId)) throw new Error('Event depot or trainset reference is invalid.');
      const eventRef = doc(db, 'depots', depotId, 'maintenanceEvents', event.eventId);
      await runTransaction(db, async (transaction) => {
        const existing = await transaction.get(eventRef);
        if (existing.exists()) throw new Error(`Maintenance event ${event.eventId} already exists.`);
        transaction.set(eventRef, {
          ...event,
          importedAt: new Date().toISOString(),
          importedBy: user.uid,
          verificationStatus: 'UNVERIFIED',
        });
      });
    },
  });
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

export type MaintenanceTrainTransactionResult =
  | { status: 'SUCCESS'; updatedTrain: TrainSet }
  | { status: 'SKIPPED_CONFLICT'; error: string };

/**
 * Applies one reviewed train update and its audit log atomically. The expected
 * values are read again inside the transaction so stale reviews cannot overwrite
 * concurrent fleet changes. Each train is its own transaction; a larger import
 * can therefore report partial completion without claiming batch atomicity.
 */
export async function applyReviewedMaintenanceTrainUpdate(
  depotId: string,
  expectedUid: string,
  proposal: MaintenanceBatchTrainProposal,
): Promise<MaintenanceTrainTransactionResult> {
  const user = await requireDepotWriter(depotId, expectedUid);
  const normalizedTrainId = proposal.trainId.trim().toUpperCase();
  const invalidProposal = validateMaintenanceBatchTrainProposal(proposal);
  if (invalidProposal) throw new Error(invalidProposal);

  const trainRef = doc(db, 'depots', depotId, 'trains', proposal.documentId);
  const auditRef = doc(collection(db, 'auditLogs'));
  const outcome = await runTransaction(db, async (transaction): Promise<MaintenanceTrainTransactionResult> => {
    const snapshot = await transaction.get(trainRef);
    if (!snapshot.exists()) return { status: 'SKIPPED_CONFLICT', error: 'Train record no longer exists in this depot.' };
    const currentValidation = validateFleetSnapshot([{ documentId: snapshot.id, data: snapshot.data() }], depotId);
    if (!currentValidation.ok) return { status: 'SKIPPED_CONFLICT', error: 'Fleet record is invalid; compare and validate the stored record before applying changes.' };
    const currentTrain = currentValidation.trains[0];
    if (currentTrain.depotId !== depotId || currentTrain.trainId.trim().toUpperCase() !== normalizedTrainId) {
      return { status: 'SKIPPED_CONFLICT', error: 'Train identity or depot changed after review.' };
    }
    if (proposal.fields.some(({ field, currentValue }) => !Object.is(currentTrain[field], currentValue))) {
      return { status: 'SKIPPED_CONFLICT', error: 'Fleet values changed after review; compare the document again before applying.' };
    }

    const changedFields = Object.fromEntries(proposal.fields.map(({ field, proposedValue }) => [field, proposedValue])) as Partial<Pick<TrainSet, MaintenanceImportField>>;
    const timestamp = new Date().toISOString();
    const updatedTrain: TrainSet = {
      ...currentTrain,
      ...changedFields,
      dataProvenance: 'IMPORTED',
      verificationStatus: 'UNVERIFIED',
      updatedAt: timestamp,
    };
    const auditEntry: AuditLogEntry = {
      id: auditRef.id,
      userId: user.uid,
      depotId,
      action: 'MAINTENANCE_IMPORT_APPLIED',
      details: JSON.stringify({
        sourceFileName: proposal.sourceFileName,
        trainId: normalizedTrainId,
        fields: proposal.fields.map(({ field, currentValue, proposedValue, sourceReferences }) => ({
          field, previousValue: currentValue, approvedValue: proposedValue,
          sourceReferences: (sourceReferences ?? []).slice(0, 12), sourceReferenceCount: sourceReferences?.length ?? 0,
        })),
        verificationStatus: 'UNVERIFIED',
      }),
      timestamp,
    };
    transaction.update(trainRef, {
      ...changedFields,
      dataProvenance: 'IMPORTED',
      verificationStatus: 'UNVERIFIED',
      updatedAt: timestamp,
    });
    transaction.set(auditRef, auditEntry);
    return { status: 'SUCCESS', updatedTrain };
  });
  if (outcome.status === 'SUCCESS' && auth.currentUser?.uid === user.uid) {
    try {
      const cached = localStorage.getItem(cachedFleetKey(user.uid));
      if (cached) {
        const fleet = JSON.parse(cached) as TrainSet[];
        localStorage.setItem(cachedFleetKey(user.uid), JSON.stringify(fleet.map((train) => train.id === outcome.updatedTrain.id ? outcome.updatedTrain : train)));
      }
    } catch {
      // Firestore commit is authoritative; a local cache write failure does not undo it.
    }
  }
  return outcome;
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
    handleFirestoreError(error, OperationType.WRITE, path);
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
    const auditRef = doc(db, 'auditLogs', `audit-${crypto.randomUUID()}`);
    const timestamp = new Date().toISOString();
    const auditEntry: AuditLogEntry = {
      id: auditRef.id,
      userId: user.uid,
      depotId,
      action: 'SIMULATED_PLAN_SAVED',
      details: `Saved an illustrative generated plan for period ${decision.timePeriod}: ${decision.deployedTrainIds.length} deployment candidates, ${decision.standbyTrainIds.length} standby candidates, ${decision.maintenanceTrainIds.length} maintenance-category trains. No approval or dispatch occurred.`,
      timestamp,
    };
    await runTransaction(db, async (transaction) => {
      transaction.set(decisionRef, decision);
      transaction.set(auditRef, auditEntry);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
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
    const schedule = snapshot.empty ? null : parseInductionScheduleRecord(snapshot.docs[0].data(), depotId);
    if (!snapshot.empty && !schedule) {
      onError?.(new Error('Schedule snapshot rejected: the latest record failed runtime validation. No malformed schedule data was applied.'));
      return;
    }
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
    const versions = snapshot.docs.map((item) => parseInductionScheduleVersion(item.data(), depotId, scheduleId));
    if (versions.some((version) => version === null)) {
      onError?.(new Error('Schedule version history rejected: one or more records failed runtime validation. No malformed version data was applied.'));
      return;
    }
    const validatedVersions = versions.filter((version): version is InductionScheduleVersion => version !== null);
    if (validatedVersions.some((version, index) => index > 0 && version.versionNumber <= validatedVersions[index - 1].versionNumber)) {
      onError?.(new Error('Schedule version history rejected: duplicate or out-of-order version numbers were detected.'));
      return;
    }
    onUpdate(validatedVersions);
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
