import type { TrainAvailabilityStatus, TrainSet } from '../types';

export interface LegacyTrainMigrationPreview {
  trainId: string;
  proposedOperationalStatus?: TrainAvailabilityStatus;
  unresolvedFields: string[];
  reviewNotes: string[];
  requiresReview: boolean;
}

/**
 * Read-only preview for legacy Firestore/cache records. It never writes data
 * and deliberately does not invent certificates, mileage limits, or dates.
 */
export function previewLegacyTrainMigration(train: TrainSet): LegacyTrainMigrationPreview {
  const reviewNotes: string[] = [];
  let proposedOperationalStatus = train.operationalStatus;

  if (!proposedOperationalStatus) {
    switch (train.currentStatus) {
      case 'MAINTENANCE':
        proposedOperationalStatus = 'MAINTENANCE';
        reviewNotes.push('Mapped the explicit legacy MAINTENANCE status to MAINTENANCE.');
        break;
      case 'STANDBY':
        proposedOperationalStatus = 'STANDBY';
        reviewNotes.push('Mapped the explicit legacy STANDBY status to STANDBY; eligibility checks still apply.');
        break;
      case 'DEPOT_STATIONARY':
        proposedOperationalStatus = 'DEPOT_STATIONARY';
        reviewNotes.push('Mapped the explicit legacy DEPOT_STATIONARY status to DEPOT_STATIONARY.');
        break;
      case 'DEPLOYED':
        proposedOperationalStatus = 'UNAVAILABLE';
        reviewNotes.push('Legacy DEPLOYED does not show when the assignment ends; conservatively proposed UNAVAILABLE pending review.');
        break;
    }
  }

  const unresolvedFields: string[] = [];
  if (!train.fitnessCertificate) unresolvedFields.push('fitnessCertificate');
  if (train.mileageLimitKm === undefined) unresolvedFields.push('mileageLimitKm');
  if (!train.maintenanceDueDate) unresolvedFields.push('maintenanceDueDate');
  if (!train.operationalStatus && train.currentStatus === 'DEPLOYED') unresolvedFields.push('currentAssignment');
  if (!train.operationalStatus && !proposedOperationalStatus) unresolvedFields.push('operationalStatus');

  return {
    trainId: train.trainId,
    ...(proposedOperationalStatus ? { proposedOperationalStatus } : {}),
    unresolvedFields,
    reviewNotes,
    requiresReview: unresolvedFields.length > 0 || reviewNotes.some((note) => note.includes('pending review')),
  };
}
