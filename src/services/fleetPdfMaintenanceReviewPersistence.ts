import type { FleetPdfMaintenanceFinding } from './fleetPdfMaintenanceFindings';
import type { PdfMaintenanceFindingReview } from './fleetPdfMaintenanceReview';
import type { Firestore } from 'firebase/firestore';

export type PersistedPdfReviewStatus = 'ACCEPTED' | 'REJECTED' | 'NEEDS_CORRECTION';

export interface PersistedPdfMaintenanceReview extends Omit<PdfMaintenanceFindingReview, 'reviewStatus' | 'reviewerId'> {
  id: string;
  documentHash: string;
  reviewerId: string;
  reviewStatus: PersistedPdfReviewStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PdfMaintenanceReviewPersistenceAdapter {
  get(id: string): Promise<PersistedPdfMaintenanceReview | null>;
  upsert(record: PersistedPdfMaintenanceReview): Promise<PersistedPdfMaintenanceReview>;
}

export class PdfMaintenanceReviewPersistenceError extends Error {
  constructor(readonly code: 'AUTH_REQUIRED' | 'DOCUMENT_HASH_REQUIRED' | 'LOAD_FAILED' | 'SAVE_FAILED', message: string) {
    super(message);
    this.name = 'PdfMaintenanceReviewPersistenceError';
  }
}

function reviewStatusForStorage(review: PdfMaintenanceFindingReview): PersistedPdfReviewStatus {
  if (review.reviewStatus === 'ACCEPTED' || review.reviewStatus === 'REJECTED') return review.reviewStatus;
  return 'NEEDS_CORRECTION';
}

function reviewStatusForUi(record: PersistedPdfMaintenanceReview): PdfMaintenanceFindingReview['reviewStatus'] {
  if (record.reviewStatus !== 'NEEDS_CORRECTION') return record.reviewStatus;
  return record.correctedValue === null ? 'NEEDS_REVIEW' : 'CORRECTED_PENDING_REVIEW';
}

export function toPdfMaintenanceFindingReview(record: PersistedPdfMaintenanceReview): PdfMaintenanceFindingReview {
  return { ...record, reviewStatus: reviewStatusForUi(record) };
}

function identityFor(finding: FleetPdfMaintenanceFinding): string {
  return JSON.stringify([
    finding.pageNumber,
    finding.trainId,
    finding.field,
    finding.sourceText,
    finding.value,
  ]);
}

async function sha256Hex(value: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Secure browser hashing is unavailable.');
  const copy = new ArrayBuffer(value.byteLength);
  new Uint8Array(copy).set(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function hashPdfDocument(file: File): Promise<string> {
  return sha256Hex(new Uint8Array(await file.arrayBuffer()));
}

/** Stable finding key used by persistence; it is based on source identity, never an array index. */
export async function getPdfMaintenanceFindingId(
  documentHash: string,
  finding: FleetPdfMaintenanceFinding,
  reviewerId: string,
): Promise<string> {
  if (!documentHash) throw new PdfMaintenanceReviewPersistenceError('DOCUMENT_HASH_REQUIRED', 'A document fingerprint is required before review records can be saved.');
  return sha256Hex(new TextEncoder().encode(`${documentHash}\u0000${reviewerId}\u0000${identityFor(finding)}`));
}

export function getPdfMaintenanceFindingLocalKey(finding: FleetPdfMaintenanceFinding): string {
  return identityFor(finding);
}

export function createPdfMaintenanceReviewPersistence(
  adapter: PdfMaintenanceReviewPersistenceAdapter,
  getReviewerId: () => string | null | Promise<string | null>,
  now: () => string = () => new Date().toISOString(),
) {
  const authenticatedReviewer = async () => {
    const reviewerId = await getReviewerId();
    if (!reviewerId) throw new PdfMaintenanceReviewPersistenceError('AUTH_REQUIRED', 'Sign in with Google to load or save persistent review records. Demo-role sessions are not authenticated.');
    return reviewerId;
  };

  return {
    async load(documentHash: string, findings: readonly FleetPdfMaintenanceFinding[]): Promise<Record<string, PdfMaintenanceFindingReview>> {
      const reviewerId = await authenticatedReviewer();
      if (!documentHash) throw new PdfMaintenanceReviewPersistenceError('DOCUMENT_HASH_REQUIRED', 'A document fingerprint is required to load saved review records.');
      try {
        const entries = await Promise.all(findings.map(async (finding) => {
          const id = await getPdfMaintenanceFindingId(documentHash, finding, reviewerId);
          const record = await adapter.get(id);
          if (!record) return null;
          return [identityFor(finding), toPdfMaintenanceFindingReview(record)] as const;
        }));
        return Object.fromEntries(entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null));
      } catch (error) {
        if (error instanceof PdfMaintenanceReviewPersistenceError) throw error;
        throw new PdfMaintenanceReviewPersistenceError('LOAD_FAILED', 'Saved PDF review records could not be loaded. Check the connection and Firestore access, then retry.');
      }
    },

    async save(
      documentHash: string,
      finding: FleetPdfMaintenanceFinding,
      review: PdfMaintenanceFindingReview,
    ): Promise<PersistedPdfMaintenanceReview> {
      const reviewerId = await authenticatedReviewer();
      if (!documentHash) throw new PdfMaintenanceReviewPersistenceError('DOCUMENT_HASH_REQUIRED', 'A document fingerprint is required before review records can be saved.');
      try {
        const id = await getPdfMaintenanceFindingId(documentHash, finding, reviewerId);
        const actionTime = now();
        return await adapter.upsert({
          ...review,
          id,
          documentHash,
          reviewerId,
          reviewStatus: reviewStatusForStorage(review),
          field: finding.field,
          trainId: finding.trainId,
          fileName: finding.fileName,
          pageNumber: finding.pageNumber,
          sourceText: finding.sourceText,
          originalExtractedValue: finding.value,
          correctedValue: review.correctedValue,
          verificationStatus: 'UNVERIFIED',
          reviewedAt: actionTime,
          createdAt: actionTime,
          updatedAt: actionTime,
        });
      } catch (error) {
        if (error instanceof PdfMaintenanceReviewPersistenceError) throw error;
        throw new PdfMaintenanceReviewPersistenceError('SAVE_FAILED', 'The review decision was not confirmed as saved. Your local change is preserved; retry when Firestore is available.');
      }
    },
  };
}

async function firestorePersistence() {
  const [{ auth, db }, firestore] = await Promise.all([
    import('../firebase'),
    import('firebase/firestore'),
  ]);
  await auth.authStateReady();
  const adapter = createFirestorePdfMaintenanceReviewAdapter(
    firestore,
    db,
    () => auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.uid : null,
  );
  const persistence = createPdfMaintenanceReviewPersistence(
    adapter,
    async () => {
      await auth.authStateReady();
      return auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.uid : null;
    },
  );
  return persistence;
}

/** Firestore adapter shared by the application and isolated emulator integration tests. */
export function createFirestorePdfMaintenanceReviewAdapter(
  firestore: typeof import('firebase/firestore'),
  db: Firestore,
  getReviewerId: () => string | null,
): PdfMaintenanceReviewPersistenceAdapter {
  const collectionForReviewer = () => {
    const reviewerId = getReviewerId();
    if (!reviewerId) throw new PdfMaintenanceReviewPersistenceError('AUTH_REQUIRED', 'Sign in to access saved review records.');
    return firestore.collection(db, 'users', reviewerId, 'maintenanceReviews');
  };

  return {
    async get(id) {
      const snapshot = await firestore.getDoc(firestore.doc(collectionForReviewer(), id));
      if (!snapshot.exists()) return null;
      const data = snapshot.data() as PersistedPdfMaintenanceReview & {
        reviewedAt: { toDate: () => Date };
        createdAt: { toDate: () => Date };
        updatedAt: { toDate: () => Date };
      };
      return {
        ...data,
        reviewedAt: data.reviewedAt.toDate().toISOString(),
        createdAt: data.createdAt.toDate().toISOString(),
        updatedAt: data.updatedAt.toDate().toISOString(),
      } as PersistedPdfMaintenanceReview;
    },
    async upsert(record) {
      const reference = firestore.doc(collectionForReviewer(), record.id);
      await firestore.runTransaction(db, async (transaction) => {
        const current = await transaction.get(reference);
        const timestamp = firestore.serverTimestamp();
        if (current.exists()) {
          transaction.update(reference, {
            correctedValue: record.correctedValue,
            reviewStatus: record.reviewStatus,
            reviewedAt: timestamp,
            updatedAt: timestamp,
          });
        } else {
          transaction.set(reference, {
            ...record,
            createdAt: timestamp,
            reviewedAt: timestamp,
            updatedAt: timestamp,
          });
        }
      });
      const saved = await firestore.getDoc(reference);
      if (!saved.exists()) throw new Error('Committed review record could not be read back.');
      const data = saved.data() as Omit<PersistedPdfMaintenanceReview, 'createdAt' | 'updatedAt' | 'reviewedAt'> & {
        createdAt: { toDate: () => Date };
        updatedAt: { toDate: () => Date };
        reviewedAt: { toDate: () => Date };
      };
      return {
        ...data,
        createdAt: data.createdAt.toDate().toISOString(),
        updatedAt: data.updatedAt.toDate().toISOString(),
        reviewedAt: data.reviewedAt.toDate().toISOString(),
      } as PersistedPdfMaintenanceReview;
    },
  };
}

export async function loadSavedPdfMaintenanceReviews(
  documentHash: string,
  findings: readonly FleetPdfMaintenanceFinding[],
): Promise<Record<string, PdfMaintenanceFindingReview>> {
  return (await firestorePersistence()).load(documentHash, findings);
}

export async function savePdfMaintenanceReview(
  documentHash: string,
  finding: FleetPdfMaintenanceFinding,
  review: PdfMaintenanceFindingReview,
): Promise<PersistedPdfMaintenanceReview> {
  return (await firestorePersistence()).save(documentHash, finding, review);
}
