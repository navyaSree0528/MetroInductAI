import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { connectAuthEmulator, getAuth, getIdTokenResult, GoogleAuthProvider, type User } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, doc, getDocFromServer } from 'firebase/firestore';

// Emulator use is opt-in and only available in Vite's explicit emulator development mode.
const viteEnvironment = (import.meta as ImportMeta & { env?: ImportMetaEnv }).env;
// Node-based local tests can supply the same VITE_* values through their process environment.
const firebaseEnvironment = viteEnvironment
  ?? (typeof process !== 'undefined' ? process.env as ImportMetaEnv : undefined);
export const isFirebaseEmulatorMode = Boolean(viteEnvironment?.DEV
  && viteEnvironment.MODE === 'emulator'
  && viteEnvironment.VITE_USE_FIREBASE_EMULATORS === 'true');

function requiredFirebaseSetting(value: string | undefined, name: string): string {
  const normalized = value?.trim();
  if (!normalized) {
    throw new Error(`Missing ${name}. Copy .env.example to .env.local and provide the Firebase web configuration.`);
  }
  return normalized;
}

function initializeFirebaseServices() {
  if (isFirebaseEmulatorMode) {
    const app = initializeApp({
      apiKey: 'emulator-only',
      authDomain: 'localhost',
      projectId: 'demo-metroinductai-maintenance',
      appId: '1:123:web:emulator-only',
    });
    return { app, db: getFirestore(app) };
  }

  const firebaseOptions: FirebaseOptions = {
    apiKey: requiredFirebaseSetting(firebaseEnvironment?.VITE_FIREBASE_API_KEY, 'VITE_FIREBASE_API_KEY'),
    authDomain: requiredFirebaseSetting(firebaseEnvironment?.VITE_FIREBASE_AUTH_DOMAIN, 'VITE_FIREBASE_AUTH_DOMAIN'),
    projectId: requiredFirebaseSetting(firebaseEnvironment?.VITE_FIREBASE_PROJECT_ID, 'VITE_FIREBASE_PROJECT_ID'),
    appId: requiredFirebaseSetting(firebaseEnvironment?.VITE_FIREBASE_APP_ID, 'VITE_FIREBASE_APP_ID'),
  };
  const databaseId = requiredFirebaseSetting(firebaseEnvironment?.VITE_FIREBASE_DATABASE_ID, 'VITE_FIREBASE_DATABASE_ID');
  const app = initializeApp(firebaseOptions);
  return { app, db: getFirestore(app, databaseId) };
}

const firebaseServices = initializeFirebaseServices();
const app = firebaseServices.app;
export const db = firebaseServices.db;

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

if (isFirebaseEmulatorMode) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  console.info('Firebase Emulator mode enabled: Auth and Firestore use localhost with the isolated demo project.');
}

/** Resolve only an actual Firebase principal after persisted auth restoration completes. */
export async function getAuthenticatedFirebaseUser(): Promise<User | null> {
  await auth.authStateReady();
  const user = auth.currentUser;
  return user && !user.isAnonymous ? user : null;
}

/** Client-side guard matching the trusted custom claims required by depot/train/schedule rules. */
export async function hasTrustedDepotWriteAccess(user: User | null, depotId: string): Promise<boolean> {
  if (!user || user.isAnonymous || !depotId) return false;
  try {
    const { claims } = await getIdTokenResult(user);
    return claims.role === 'SYSTEM_ADMIN' || (claims.role === 'DEPOT_MANAGER' && claims.depotId === depotId);
  } catch {
    return false;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Test connectivity to ensure live cloud storage is operational
export async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'depots', 'connection-test'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firebase client is offline. Verify network connectivity.');
    }
  }
}
