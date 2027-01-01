import type { MmtsImportMetadataRecord, MmtsImportPreview } from '../types/mmtsRailwayData';

export type MmtsImportMetadataWriteResult =
  | { status: 'CREATED'; record: MmtsImportMetadataRecord }
  | { status: 'DUPLICATE'; recordId: string };

/** Builds a metadata-only record. The CSV rows stay in local memory and are never promoted. */
export function buildMmtsImportMetadataRecord(
  preview: MmtsImportPreview,
  depotId: string,
  recordedBy: string,
  recordedAt = new Date().toISOString(),
): MmtsImportMetadataRecord {
  const sha256 = preview.contentSha256.trim().toLowerCase();
  if (!depotId.trim() || !recordedBy.trim()) throw new Error('A depot and authenticated reviewer are required.');
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('The CSV content hash is invalid; import metadata was not saved.');
  if (!preview.fileName.trim() || preview.fileName.length > 500) throw new Error('The source filename is missing or too long.');
  const counts = [preview.totalRows, preview.validRows, preview.invalidRows, preview.needsReviewRows];
  if (counts.some((count) => !Number.isSafeInteger(count) || count < 0)) throw new Error('Validation row counts are invalid.');
  if (!Number.isFinite(Date.parse(preview.provenance.receivedAt)) || !Number.isFinite(Date.parse(recordedAt))) {
    throw new Error('Import timestamps must be valid ISO-compatible dates.');
  }

  const id = `mmtsimp_${preview.datasetKind}_${sha256}`;
  return {
    id,
    depotId,
    datasetKind: preview.datasetKind,
    fileName: preview.fileName,
    contentSha256: sha256,
    sourceSystem: preview.provenance.sourceSystem,
    sourceSnapshotIds: preview.provenance.sourceSnapshotIds.slice(0, 20),
    sourceReferences: preview.provenance.sourceReferences.slice(0, 20),
    receivedAt: preview.provenance.receivedAt,
    recordedAt,
    recordedBy,
    validationStatus: preview.status,
    totalRows: preview.totalRows,
    validRows: preview.validRows,
    invalidRows: preview.invalidRows,
    needsReviewRows: preview.needsReviewRows,
    dataProvenance: 'IMPORTED',
    verificationStatus: 'UNVERIFIED',
    availableForPlanning: false,
  };
}

/**
 * Saves an import audit record only. This does not save CSV rows or make a dataset
 * available to forecasting/planning. Stable content IDs prevent duplicate metadata.
 */
export async function recordMmtsImportMetadata(
  depotId: string,
  expectedUid: string,
  preview: MmtsImportPreview,
): Promise<MmtsImportMetadataWriteResult> {
  const [{ db, getAuthenticatedFirebaseUser, hasTrustedDepotWriteAccess }, firestore] = await Promise.all([
    import('../firebase'),
    import('firebase/firestore'),
  ]);
  const user = await getAuthenticatedFirebaseUser();
  if (!user || user.uid !== expectedUid) throw new Error('Sign in with the expected Firebase account to record import metadata.');
  if (!(await hasTrustedDepotWriteAccess(user, depotId))) throw new Error('A trusted write claim for this depot is required. Local demo profiles cannot save import metadata.');
  const record = buildMmtsImportMetadataRecord(preview, depotId, user.uid);
  const reference = firestore.doc(db, 'depots', depotId, 'importMetadata', record.id);
  return firestore.runTransaction(db, async (transaction) => {
    const existing = await transaction.get(reference);
    if (existing.exists()) return { status: 'DUPLICATE', recordId: record.id };
    transaction.set(reference, record);
    return { status: 'CREATED', record };
  });
}
