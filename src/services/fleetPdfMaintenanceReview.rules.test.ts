import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { after, before, beforeEach } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  type Auth,
} from 'firebase/auth';
import * as firestoreSdk from 'firebase/firestore';
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc as setDocFirestore,
  runTransaction,
  setDoc,
  Timestamp,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import type { FleetPdfMaintenanceFinding } from './fleetPdfMaintenanceFindings';
import { applyPdfMaintenanceFindingReview } from './fleetPdfMaintenanceReview';
import {
  createFirestorePdfMaintenanceReviewAdapter,
  createPdfMaintenanceReviewPersistence,
  getPdfMaintenanceFindingId,
  getPdfMaintenanceFindingLocalKey,
  hashPdfDocument,
} from './fleetPdfMaintenanceReviewPersistence';

const DEMO_PROJECT_ID = 'demo-metroinductai-maintenance';
const FINDING_ID = 'a'.repeat(64);
const DOCUMENT_HASH = 'b'.repeat(64);
const firestoreEmulatorEndpoint = process.env.FIRESTORE_EMULATOR_HOST ?? '';
const firestoreEmulatorMatch = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(firestoreEmulatorEndpoint);
const firestoreEmulatorHost = firestoreEmulatorMatch?.[1] ?? '127.0.0.1';
const firestoreEmulatorPort = firestoreEmulatorMatch ? Number(firestoreEmulatorMatch[2]) : 8081;
const LOCAL_EMULATOR_AVAILABLE = Boolean(firestoreEmulatorMatch)
  && (!process.env.GCLOUD_PROJECT || process.env.GCLOUD_PROJECT === DEMO_PROJECT_ID);
let environment: RulesTestEnvironment;
let ownerApp: FirebaseApp;
let otherApp: FirebaseApp;
let unauthenticatedApp: FirebaseApp;
let ownerDb: Firestore;
let otherDb: Firestore;
let unauthenticatedDb: Firestore;
let ownerAuth: Auth;
let ownerUid = '';
let otherUid = '';

const finding: FleetPdfMaintenanceFinding = {
  fileName: 'synthetic-maintenance.pdf',
  pageNumber: 1,
  sourceText: 'Train T-101 mileage: 42,000 km',
  trainId: 'T-101',
  field: 'mileage',
  value: '42,000 km',
  extractionStatus: 'EXTRACTED',
  verificationStatus: 'UNVERIFIED',
};

function findingPath(uid = ownerUid, id = FINDING_ID) {
  return `users/${uid}/maintenanceReviews/${id}`;
}

function validRecord(uid = ownerUid, id = FINDING_ID) {
  const timestamp = Timestamp.now();
  return {
    id,
    documentHash: DOCUMENT_HASH,
    fileName: finding.fileName,
    trainId: finding.trainId,
    field: finding.field,
    originalExtractedValue: finding.value,
    correctedValue: null,
    sourceText: finding.sourceText,
    pageNumber: finding.pageNumber,
    reviewStatus: 'ACCEPTED',
    reviewerId: uid,
    reviewedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
    verificationStatus: 'UNVERIFIED',
  };
}

function validMaintenanceHistoryEvent(uid: string, id = 'M-001') {
  return {
    eventId: id, trainsetId: 'T-101', depotId: 'depot-a', maintenanceType: 'INSPECTION',
    inspectionDate: '2026-02-10', maintenanceStartDate: null, maintenanceCompletionDate: null,
    odometerKm: 42000, inspectionResult: 'PASS', findingOrDescription: 'Synthetic test fixture',
    actionTaken: null, nextDueDate: null, dataProvenance: 'SYNTHETIC_DEMO', sourceReference: 'test-fixture.csv',
    validationStatus: 'VALID', importedAt: '2026-02-10T00:00:00.000Z', importedBy: uid,
    verificationStatus: 'UNVERIFIED',
  };
}

function persistenceFor(uid = ownerUid, db = ownerDb) {
  const adapter = createFirestorePdfMaintenanceReviewAdapter(firestoreSdk, db, () => uid);
  return createPdfMaintenanceReviewPersistence(adapter, () => uid, () => '2026-12-04T12:00:00.000Z');
}

function emulatorTest(name: string, fn: () => void | Promise<void>) {
  test(name, { skip: LOCAL_EMULATOR_AVAILABLE ? false : 'Run through npm run test:firestore-rules to use only the local demo emulator.' }, fn);
}

before(async () => {
  if (!LOCAL_EMULATOR_AVAILABLE) return;
  const rules = await readFile(new URL('../../firestore.rules', import.meta.url), 'utf8');
  environment = await initializeTestEnvironment({
    projectId: DEMO_PROJECT_ID,
    firestore: { host: firestoreEmulatorHost, port: firestoreEmulatorPort, rules },
  });

  // Test apps use local emulator endpoints and emulator-only credentials.
  const config = { apiKey: 'emulator-only', authDomain: 'localhost', projectId: DEMO_PROJECT_ID, appId: '1:123:web:emulator-only' };
  ownerApp = initializeApp(config, 'maintenance-rules-owner');
  ownerAuth = getAuth(ownerApp);
  connectAuthEmulator(ownerAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
  ownerUid = (await createUserWithEmailAndPassword(ownerAuth, 'owner@example.test', 'emulator-password')).user.uid;
  ownerDb = firestoreSdk.getFirestore(ownerApp);
  connectFirestoreEmulator(ownerDb, firestoreEmulatorHost, firestoreEmulatorPort);

  otherApp = initializeApp(config, 'maintenance-rules-other');
  const otherAuth = getAuth(otherApp);
  connectAuthEmulator(otherAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
  otherUid = (await createUserWithEmailAndPassword(otherAuth, 'other@example.test', 'emulator-password')).user.uid;
  otherDb = firestoreSdk.getFirestore(otherApp);
  connectFirestoreEmulator(otherDb, firestoreEmulatorHost, firestoreEmulatorPort);

  unauthenticatedApp = initializeApp(config, 'maintenance-rules-unauthenticated');
  unauthenticatedDb = firestoreSdk.getFirestore(unauthenticatedApp);
  connectFirestoreEmulator(unauthenticatedDb, firestoreEmulatorHost, firestoreEmulatorPort);

});

beforeEach(async () => {
  if (environment) await environment.clearFirestore();
});

after(async () => {
  await environment?.cleanup();
  await Promise.all([ownerApp, otherApp, unauthenticatedApp].filter(Boolean).map(deleteApp));
});

emulatorTest('unauthenticated users cannot read or create maintenance reviews', async () => {
  const reference = doc(unauthenticatedDb, findingPath());
  await assertFails(getDoc(reference));
  await assertFails(setDoc(reference, validRecord()));
});

emulatorTest('signed-in users without trusted operational claims cannot write depots, trains, or schedules', async () => {
  await assertFails(setDocFirestore(doc(ownerDb, 'depots', 'depot-a'), { name: 'attempt' }));
  await assertFails(setDocFirestore(doc(ownerDb, 'depots', 'depot-a', 'trains', 'T-101'), { trainId: 'T-101' }));
  await assertFails(setDocFirestore(doc(ownerDb, 'depots', 'depot-a', 'reports', 'report-a'), { title: 'attempt' }));
  await assertFails(setDocFirestore(doc(ownerDb, 'depots', 'depot-a', 'decisions', 'decision-a'), { action: 'attempt' }));
  await assertFails(setDocFirestore(doc(ownerDb, 'depots', 'depot-a', 'schedules', 'schedule-a'), { id: 'schedule-a' }));
});

emulatorTest('trusted depot manager claim can write only its assigned depot', async () => {
  const managerDb = environment.authenticatedContext(ownerUid, { role: 'DEPOT_MANAGER', depotId: 'depot-a' }).firestore();
  const wrongDepotManagerDb = environment.authenticatedContext(ownerUid, { role: 'DEPOT_MANAGER', depotId: 'depot-b' }).firestore();
  await assertSucceeds(managerDb.doc('depots/depot-a').set({ name: 'permitted' }));
  await assertSucceeds(managerDb.doc('depots/depot-a/trains/T-101').set({ trainId: 'T-101' }));
  await assertSucceeds(managerDb.doc('depots/depot-a/reports/report-a').set({ title: 'permitted' }));
  await assertSucceeds(managerDb.doc('depots/depot-a/decisions/decision-a').set({ action: 'permitted' }));
  const createdAt = Timestamp.now();
  await assertSucceeds(managerDb.doc('depots/depot-a/schedules/schedule-a').set({
    id: 'schedule-a', depotId: 'depot-a', currentVersionId: 'version-a', currentVersionNumber: 1,
    currentStatus: 'GENERATED', createdAt, updatedAt: createdAt, createdBy: ownerUid, simulated: true,
  }));
  await assertSucceeds(managerDb.doc('depots/depot-a/schedules/schedule-a/versions/version-a').set({
    id: 'version-a', scheduleId: 'schedule-a', depotId: 'depot-a', versionNumber: 1,
    status: 'GENERATED', action: 'GENERATED', plan: {}, actor: { id: ownerUid }, createdAt, simulated: true,
  }));
  await assertFails(managerDb.doc('depots/depot-a/schedules/schedule-a/versions/version-a').update({ status: 'APPROVED' }));
  await assertFails(managerDb.doc('depots/depot-b').set({ name: 'denied' }));
  await assertFails(wrongDepotManagerDb.doc('depots/depot-a/trains/T-102').set({ trainId: 'T-102' }));
});

emulatorTest('maintenance history creation requires a trusted depot claim and an existing depot train', async () => {
  const managerDb = environment.authenticatedContext(ownerUid, { role: 'DEPOT_MANAGER', depotId: 'depot-a' }).firestore();
  const wrongDepotManagerDb = environment.authenticatedContext(ownerUid, { role: 'DEPOT_MANAGER', depotId: 'depot-b' }).firestore();
  const event = validMaintenanceHistoryEvent(ownerUid);
  await assertFails(setDocFirestore(doc(ownerDb, 'depots/depot-a/maintenanceEvents/M-001'), event));
  await assertFails(setDocFirestore(doc(wrongDepotManagerDb, 'depots/depot-a/maintenanceEvents/M-001'), event));
  await assertFails(setDocFirestore(doc(unauthenticatedDb, 'depots/depot-a/maintenanceEvents/M-001'), event));
  await assertSucceeds(setDocFirestore(doc(managerDb, 'depots/depot-a/trains/T-101'), { trainId: 'T-101', depotId: 'depot-a' }));
  await assertSucceeds(setDocFirestore(doc(managerDb, 'depots/depot-a/maintenanceEvents/M-001'), event));
  const syntheticSourceEvent = {
    ...validMaintenanceHistoryEvent(ownerUid, 'M-SYN-001'),
    dataProvenance: 'SYNTHETIC', validationStatus: 'UNVERIFIED', sourceDepotId: 'SIM-DEPOT-A',
    sourceMaintenanceType: 'PERIODIC_INSPECTION', sourceInspectionResult: 'PASSED', sourceValidationStatus: 'SIMULATION_ONLY',
  };
  await assertSucceeds(setDocFirestore(doc(managerDb, 'depots/depot-a/maintenanceEvents/M-SYN-001'), syntheticSourceEvent));
  await assertFails(setDocFirestore(doc(managerDb, 'depots/depot-a/maintenanceEvents/M-SYN-BAD'), {
    ...syntheticSourceEvent, eventId: 'M-SYN-BAD', sourceDepotId: 'UNAPPROVED-DEPOT',
  }));
  await assertFails(updateDoc(doc(managerDb, 'depots/depot-a/maintenanceEvents/M-001'), { inspectionResult: 'FAIL' }));
  await assertFails(deleteDoc(doc(managerDb, 'depots/depot-a/maintenanceEvents/M-001')));
  await assertFails(setDocFirestore(doc(managerDb, 'depots/depot-a/maintenanceEvents/M-002'), { ...event, eventId: 'M-002', trainsetId: 'T-112' }));
});

emulatorTest('operational reads require trusted depot claims and stay within the claimed depot', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await adminDb.doc('depots/depot-a').set({ name: 'fixture-a' });
    await adminDb.doc('depots/depot-a/trains/T-101').set({ trainId: 'T-101' });
    await adminDb.doc('depots/depot-b').set({ name: 'fixture-b' });
    await adminDb.doc('depots/depot-b/trains/T-202').set({ trainId: 'T-202' });
  });
  const noClaimsDb = environment.authenticatedContext(ownerUid).firestore();
  const depotAManagerDb = environment.authenticatedContext(ownerUid, { role: 'DEPOT_MANAGER', depotId: 'depot-a' }).firestore();
  const adminDb = environment.authenticatedContext(otherUid, { role: 'SYSTEM_ADMIN' }).firestore();
  await assertFails(getDoc(doc(noClaimsDb, 'depots', 'depot-a')));
  await assertSucceeds(getDoc(doc(depotAManagerDb, 'depots', 'depot-a')));
  await assertSucceeds(getDoc(doc(depotAManagerDb, 'depots', 'depot-a', 'trains', 'T-101')));
  await assertFails(getDoc(doc(depotAManagerDb, 'depots', 'depot-b')));
  await assertFails(getDoc(doc(depotAManagerDb, 'depots', 'depot-b', 'trains', 'T-202')));
  await assertSucceeds(getDoc(doc(adminDb, 'depots', 'depot-b')));
  await assertSucceeds(getDoc(doc(adminDb, 'depots', 'depot-b', 'trains', 'T-202')));
});

emulatorTest('authenticated users cannot list other users’ profile documents', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await context.firestore().doc(`users/${ownerUid}`).set({ uid: ownerUid, displayName: 'Owner fixture' });
    await context.firestore().doc(`users/${otherUid}`).set({ uid: otherUid, displayName: 'Other fixture' });
  });
  await assertFails(getDocs(collection(ownerDb, 'users')));
});

emulatorTest('trusted administrator claim can write across depots', async () => {
  const adminDb = environment.authenticatedContext(ownerUid, { role: 'SYSTEM_ADMIN' }).firestore();
  await assertSucceeds(adminDb.doc('depots/depot-a/trains/T-101').set({ trainId: 'T-101' }));
  await assertSucceeds(adminDb.doc('depots/depot-b/trains/T-102').set({ trainId: 'T-102' }));
});

emulatorTest('MMTS import metadata is depot-scoped, immutable, and remains unverified', async () => {
  const importId = `mmtsimp_stations_${'c'.repeat(64)}`;
  const managerDb = environment.authenticatedContext(ownerUid, { role: 'DEPOT_MANAGER', depotId: 'depot-a' }).firestore();
  const otherDepotDb = environment.authenticatedContext(otherUid, { role: 'DEPOT_MANAGER', depotId: 'depot-b' }).firestore();
  const record = {
    id: importId,
    depotId: 'depot-a',
    datasetKind: 'stations',
    fileName: 'stations.csv',
    contentSha256: 'c'.repeat(64),
    sourceSystem: 'HYDERABAD_MMTS',
    sourceSnapshotIds: ['scr-2021'],
    sourceReferences: ['https://example.invalid/source'],
    receivedAt: '2026-12-01T10:00:00.000Z',
    recordedAt: '2026-12-01T11:00:00.000Z',
    recordedBy: ownerUid,
    validationStatus: 'NEEDS_REVIEW',
    totalRows: 4,
    validRows: 3,
    invalidRows: 0,
    needsReviewRows: 1,
    dataProvenance: 'IMPORTED',
    verificationStatus: 'UNVERIFIED',
    availableForPlanning: false,
  };
  const reference = doc(managerDb, 'depots', 'depot-a', 'importMetadata', importId);
  await assertSucceeds(setDocFirestore(reference, record));
  await assertFails(getDoc(doc(otherDepotDb, 'depots', 'depot-a', 'importMetadata', importId)));
  await assertFails(updateDoc(reference, { verificationStatus: 'VERIFIED', availableForPlanning: true }));
  await assertFails(deleteDoc(reference));
});

emulatorTest('import metadata cannot be created by an unauthenticated or wrong-depot user', async () => {
  const importId = `mmtsimp_stations_${'d'.repeat(64)}`;
  const record = {
    id: importId, depotId: 'depot-a', datasetKind: 'stations', fileName: 'stations.csv', contentSha256: 'd'.repeat(64),
    sourceSystem: 'HYDERABAD_MMTS', sourceSnapshotIds: [], sourceReferences: [], receivedAt: '2026-12-01T10:00:00.000Z',
    recordedAt: '2026-12-01T11:00:00.000Z', recordedBy: ownerUid, validationStatus: 'VALID', totalRows: 1,
    validRows: 1, invalidRows: 0, needsReviewRows: 0, dataProvenance: 'IMPORTED', verificationStatus: 'UNVERIFIED', availableForPlanning: false,
  };
  const wrongDepotDb = environment.authenticatedContext(otherUid, { role: 'DEPOT_MANAGER', depotId: 'depot-b' }).firestore();
  await assertFails(setDocFirestore(doc(unauthenticatedDb, 'depots', 'depot-a', 'importMetadata', importId), record));
  await assertFails(setDocFirestore(doc(wrongDepotDb, 'depots', 'depot-a', 'importMetadata', importId), record));
});

emulatorTest('audit logs require a trusted depot role and cannot impersonate another actor or depot', async () => {
  const audit = (id: string, userId = ownerUid, depotId = 'depot-a') => ({
    id, userId, depotId, action: 'SIMULATED_PERIOD_ADVANCED',
    details: 'Synthetic rules test event.', timestamp: new Date().toISOString(),
  });
  const managerDb = environment.authenticatedContext(ownerUid, { role: 'DEPOT_MANAGER', depotId: 'depot-a' }).firestore();

  await assertFails(setDocFirestore(doc(ownerDb, 'auditLogs', 'audit-no-claim'), audit('audit-no-claim')));
  await assertSucceeds(setDocFirestore(doc(managerDb, 'auditLogs', 'audit-owner'), audit('audit-owner')));
  await assertFails(setDocFirestore(doc(managerDb, 'auditLogs', 'audit-impersonated'), audit('audit-impersonated', otherUid)));
  await assertFails(setDocFirestore(doc(managerDb, 'auditLogs', 'audit-other-depot'), audit('audit-other-depot', ownerUid, 'depot-b')));
  const otherDepotManagerDb = environment.authenticatedContext(otherUid, { role: 'DEPOT_MANAGER', depotId: 'depot-b' }).firestore();
  const adminDb = environment.authenticatedContext(otherUid, { role: 'SYSTEM_ADMIN' }).firestore();
  await assertSucceeds(getDoc(doc(managerDb, 'auditLogs', 'audit-owner')));
  await assertFails(getDoc(doc(otherDepotManagerDb, 'auditLogs', 'audit-owner')));
  await assertSucceeds(getDoc(doc(adminDb, 'auditLogs', 'audit-owner')));
});

emulatorTest('authenticated owner can create and read their review record', async () => {
  const reference = doc(ownerDb, findingPath());
  await assertSucceeds(setDoc(reference, validRecord()));
  const snapshot = await assertSucceeds(getDoc(reference));
  assert.equal(snapshot.data()?.reviewerId, ownerUid);
  assert.equal(snapshot.data()?.verificationStatus, 'UNVERIFIED');
});

emulatorTest('another authenticated user cannot read the owner’s record', async () => {
  await assertSucceeds(setDoc(doc(ownerDb, findingPath()), validRecord()));
  await assertFails(getDoc(doc(otherDb, findingPath())));
  await assertFails(setDoc(doc(otherDb, findingPath(ownerUid, 'd'.repeat(64))), validRecord(ownerUid, 'd'.repeat(64))));
});

emulatorTest('owner can update permitted review fields', async () => {
  const reference = doc(ownerDb, findingPath());
  await assertSucceeds(setDoc(reference, validRecord()));
  await assertSucceeds(updateDoc(reference, {
    correctedValue: '42,100 km',
    reviewStatus: 'NEEDS_CORRECTION',
    reviewedAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  }));
});

emulatorTest('owner cannot change immutable source metadata', async () => {
  const reference = doc(ownerDb, findingPath());
  await assertSucceeds(setDoc(reference, validRecord()));
  await assertFails(updateDoc(reference, { sourceText: 'changed source' }));
  await assertFails(updateDoc(reference, { originalExtractedValue: 'invented value' }));
  await assertFails(updateDoc(reference, { documentHash: 'c'.repeat(64) }));
  await assertFails(updateDoc(reference, { fileName: 'other.pdf' }));
  await assertFails(updateDoc(reference, { trainId: 'T-999' }));
  await assertFails(updateDoc(reference, { field: 'cleaningStatus' }));
  await assertFails(updateDoc(reference, { pageNumber: 2 }));
});

emulatorTest('owner cannot change reviewer ownership', async () => {
  const reference = doc(ownerDb, findingPath());
  await assertSucceeds(setDoc(reference, validRecord()));
  await assertFails(updateDoc(reference, { reviewerId: otherUid }));
});

emulatorTest('verification status cannot change from UNVERIFIED', async () => {
  const reference = doc(ownerDb, findingPath());
  await assertSucceeds(setDoc(reference, validRecord()));
  await assertFails(updateDoc(reference, { verificationStatus: 'VERIFIED' }));
});

emulatorTest('review records cannot be deleted', async () => {
  const reference = doc(ownerDb, findingPath());
  await assertSucceeds(setDoc(reference, validRecord()));
  await assertFails(deleteDoc(reference));
});

emulatorTest('owner can look up a missing finding before its first creation', async () => {
  const snapshot = await assertSucceeds(getDoc(doc(ownerDb, findingPath())));
  assert.equal(snapshot.exists(), false);
});

emulatorTest('first-time transaction read followed by create succeeds for the path owner', async () => {
  const reference = doc(ownerDb, findingPath());
  await assertSucceeds(firestoreSdk.runTransaction(ownerDb, async (transaction) => {
    const existing = await transaction.get(reference);
    assert.equal(existing.exists(), false);
    transaction.set(reference, validRecord());
  }));
  assert.equal((await getDoc(reference)).exists(), true);
});

emulatorTest('duplicate finding IDs update one record rather than creating duplicates', async () => {
  const persistence = persistenceFor();
  const first = applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED');
  await persistence.save(DOCUMENT_HASH, finding, first);
  const revised = applyPdfMaintenanceFindingReview(finding, first, 'NEEDS_REVIEW');
  await persistence.save(DOCUMENT_HASH, finding, revised);
  const records = await assertSucceeds(getDocs(collection(ownerDb, 'users', ownerUid, 'maintenanceReviews')));
  assert.equal(records.size, 1);
});

emulatorTest('emulator persistence restores a synthetic finding after same-PDF re-upload without fleet/schedule writes', async () => {
  const persistence = persistenceFor();
  const syntheticPdf = new File(['synthetic PDF fixture only'], finding.fileName, { type: 'application/pdf' });
  const documentHash = await hashPdfDocument(syntheticPdf);
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'CORRECTED_PENDING_REVIEW', { correctedValue: '42,100 km' });
  await persistence.save(documentHash, finding, review);

  // Closing/reopening the scanner and uploading identical bytes repeats this lookup.
  const restored = await persistence.load(await hashPdfDocument(syntheticPdf), [finding]);
  const saved = restored[getPdfMaintenanceFindingLocalKey(finding)];
  assert.equal(saved?.reviewStatus, 'CORRECTED_PENDING_REVIEW');
  assert.equal(saved?.fileName, finding.fileName);
  assert.equal(saved?.pageNumber, finding.pageNumber);
  assert.equal(saved?.originalExtractedValue, finding.value);
  assert.equal(saved?.correctedValue, '42,100 km');
  assert.equal(saved?.verificationStatus, 'UNVERIFIED');

  let collectionCounts: number[] = [];
  await environment.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    const trains = await getDocs(collection(adminDb, 'depots', 'synthetic', 'trains'));
    const schedules = await getDocs(collection(adminDb, 'depots', 'synthetic', 'schedules'));
    collectionCounts = [trains.size, schedules.size];
  });
  assert.deepEqual(collectionCounts, [0, 0]);
  const id = await getPdfMaintenanceFindingId(documentHash, finding, ownerUid);
  assert.equal((await getDoc(doc(ownerDb, findingPath(ownerUid, id)))).exists(), true);
});

emulatorTest('failed emulator write remains retryable and produces one record after retry', async () => {
  const realAdapter = createFirestorePdfMaintenanceReviewAdapter(firestoreSdk, ownerDb, () => ownerUid);
  let failOnce = true;
  const adapter = {
    get: (id: string) => realAdapter.get(id),
    async upsert(record: Parameters<typeof realAdapter.upsert>[0]) {
      if (failOnce) {
        failOnce = false;
        throw new Error('synthetic transient failure');
      }
      return realAdapter.upsert(record);
    },
  };
  const persistence = createPdfMaintenanceReviewPersistence(adapter, () => ownerUid);
  const review = applyPdfMaintenanceFindingReview(finding, undefined, 'ACCEPTED');
  await assert.rejects(persistence.save(DOCUMENT_HASH, finding, review), /not confirmed as saved/);
  assert.equal((await getDocs(collection(ownerDb, 'users', ownerUid, 'maintenanceReviews'))).size, 0);
  await persistence.save(DOCUMENT_HASH, finding, review);
  assert.equal((await getDocs(collection(ownerDb, 'users', ownerUid, 'maintenanceReviews'))).size, 1);
});
