import type { FleetPdfMaintenanceFinding } from './fleetPdfMaintenanceFindings';

export type PdfMaintenanceReviewStatus =
  | 'UNREVIEWED'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'NEEDS_REVIEW'
  | 'CORRECTED_PENDING_REVIEW';

export type PdfMaintenanceReviewAction = Exclude<PdfMaintenanceReviewStatus, 'UNREVIEWED'>;

export interface PdfMaintenanceFindingReview {
  field: FleetPdfMaintenanceFinding['field'];
  trainId: string | null;
  fileName: string;
  pageNumber: number;
  sourceText: string;
  originalExtractedValue: string;
  correctedValue: string | null;
  reviewStatus: PdfMaintenanceReviewStatus;
  reviewerId: string | null;
  reviewedAt: string | null;
  verificationStatus: 'UNVERIFIED';
}

export function getPdfMaintenanceFindingReview(
  finding: FleetPdfMaintenanceFinding,
  current?: PdfMaintenanceFindingReview,
): PdfMaintenanceFindingReview {
  return current ?? {
    field: finding.field,
    trainId: finding.trainId,
    fileName: finding.fileName,
    pageNumber: finding.pageNumber,
    sourceText: finding.sourceText,
    originalExtractedValue: finding.value,
    correctedValue: null,
    reviewStatus: 'UNREVIEWED',
    reviewerId: null,
    reviewedAt: null,
    verificationStatus: 'UNVERIFIED',
  };
}

export function applyPdfMaintenanceFindingReview(
  finding: FleetPdfMaintenanceFinding,
  current: PdfMaintenanceFindingReview | undefined,
  action: PdfMaintenanceReviewAction,
  options: { correctedValue?: string; reviewedAt?: string } = {},
): PdfMaintenanceFindingReview {
  const existing = getPdfMaintenanceFindingReview(finding, current);
  const correctedValue = options.correctedValue;
  if (action === 'CORRECTED_PENDING_REVIEW' && (!correctedValue || !correctedValue.trim())) {
    throw new Error('Enter a corrected value before saving it for review.');
  }

  return {
    ...existing,
    originalExtractedValue: finding.value,
    correctedValue: action === 'CORRECTED_PENDING_REVIEW' ? correctedValue! : existing.correctedValue,
    reviewStatus: action,
    // No verified identity is passed to this local-only workflow.
    reviewerId: null,
    reviewedAt: options.reviewedAt ?? new Date().toISOString(),
    verificationStatus: 'UNVERIFIED',
  };
}

export function isPdfMaintenanceFindingAccepted(
  review: PdfMaintenanceFindingReview | undefined,
): boolean {
  return review?.reviewStatus === 'ACCEPTED';
}
