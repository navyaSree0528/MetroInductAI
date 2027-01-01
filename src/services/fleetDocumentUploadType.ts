export type FleetDocumentUploadType = 'CSV' | 'PDF' | 'UNSUPPORTED';

const PDF_SIGNATURE = new TextEncoder().encode('%PDF-');

/** Classifies uploads from their extension and a small content signature check. */
export function classifyFleetDocumentUpload(
  fileName: string,
  headerBytes: Uint8Array,
): FleetDocumentUploadType {
  const extension = fileName.split('.').pop()?.toLowerCase();
  const signatureWindow = headerBytes.subarray(0, Math.min(headerBytes.length, 1024));
  const containsPdfSignature = signatureWindow.some((_, index) =>
    PDF_SIGNATURE.every((byte, offset) => signatureWindow[index + offset] === byte),
  );

  // Content wins over a misleading CSV extension, so PDF bytes never enter the CSV parser.
  if (containsPdfSignature || extension === 'pdf') return 'PDF';
  if (extension === 'csv') return 'CSV';
  return 'UNSUPPORTED';
}
