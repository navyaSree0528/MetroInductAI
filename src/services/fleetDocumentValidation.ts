import type { TrainSet } from '../types';

export interface FleetDocumentIssue {
  documentId: string;
  reasons: string[];
}

export type FleetSnapshotValidationResult =
  | { ok: true; trains: TrainSet[] }
  | { ok: false; issues: FleetDocumentIssue[] };

const OPERATIONAL_STATUSES = ['DEPLOYED', 'STANDBY', 'MAINTENANCE', 'DEPOT_STATIONARY'] as const;
const AVAILABILITY_STATUSES = ['AVAILABLE', 'UNAVAILABLE', 'MAINTENANCE', 'DEPOT_STATIONARY', 'DEPLOYED', 'STANDBY'] as const;
const MAINTENANCE_STATUSES = ['OK', 'DUE', 'OVERDUE', 'IN_PROGRESS'] as const;
const CLEANING_STATUSES = ['CLEAN', 'DIRTY', 'IN_PROGRESS'] as const;
const CERTIFICATE_STATUSES = ['VALID', 'INVALID', 'EXPIRED', 'SUSPENDED', 'UNKNOWN'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === 'string' && values.includes(value as T);
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value));
}

function validateDocument(value: unknown, documentId: string, depotId: string): { train?: TrainSet; reasons: string[] } {
  if (!isRecord(value)) return { reasons: ['Document data is not an object.'] };
  const reasons: string[] = [];
  const requireString = (field: string, nonEmpty = true) => {
    const entry = value[field];
    if (typeof entry !== 'string' || (nonEmpty && !entry.trim())) reasons.push(`${field} must be ${nonEmpty ? 'a non-empty ' : 'a '}string.`);
  };
  const requireNumber = (field: string, minimum: number, exclusive = false) => {
    const entry = value[field];
    if (typeof entry !== 'number' || !Number.isFinite(entry) || (exclusive ? entry <= minimum : entry < minimum)) {
      reasons.push(`${field} must be a finite number ${exclusive ? 'greater than' : 'at least'} ${minimum}.`);
    }
  };
  const optionalDate = (field: string) => {
    if (value[field] !== undefined && value[field] !== null && !isIsoDate(value[field])) reasons.push(`${field} must be a valid date/time string or null.`);
  };

  for (const field of ['id', 'trainId', 'depotId', 'trainType', 'lastMaintenanceDate', 'updatedAt']) requireString(field);
  requireNumber('passengerCapacity', 0, true);
  requireNumber('mileage', 0);
  requireNumber('trackNumber', 0);
  if (!isOneOf(value.maintenanceStatus, MAINTENANCE_STATUSES)) reasons.push('maintenanceStatus has an unknown value.');
  if (!isOneOf(value.cleaningStatus, CLEANING_STATUSES)) reasons.push('cleaningStatus has an unknown value.');
  if (!isOneOf(value.currentStatus, OPERATIONAL_STATUSES)) reasons.push('currentStatus has an unknown value.');
  if (typeof value.operationalReadiness !== 'boolean') reasons.push('operationalReadiness must be a boolean.');

  if (value.operationalStatus !== undefined && !isOneOf(value.operationalStatus, AVAILABILITY_STATUSES)) reasons.push('operationalStatus has an unknown value.');
  if (value.mileageLimitKm !== undefined && (typeof value.mileageLimitKm !== 'number' || !Number.isFinite(value.mileageLimitKm) || value.mileageLimitKm <= 0)) reasons.push('mileageLimitKm must be a positive finite number.');
  optionalDate('maintenanceDueDate');
  optionalDate('lastCleaningDate');
  if (value.standbyEligible !== undefined && typeof value.standbyEligible !== 'boolean') reasons.push('standbyEligible must be a boolean.');
  if (value.dataProvenance !== undefined && !isOneOf(value.dataProvenance, ['SYNTHETIC_DEMO', 'USER_PROVIDED', 'IMPORTED', 'UNKNOWN'])) reasons.push('dataProvenance has an unknown value.');
  if (value.verificationStatus !== undefined && !isOneOf(value.verificationStatus, ['UNVERIFIED', 'VERIFIED'])) reasons.push('verificationStatus has an unknown value.');

  if (value.fitnessCertificate !== undefined && value.fitnessCertificate !== null) {
    const cert = value.fitnessCertificate;
    if (!isRecord(cert) || !isOneOf(cert.status, CERTIFICATE_STATUSES) || !isIsoDate(cert.validFrom) || !isIsoDate(cert.validUntil) ||
      (cert.certificateId !== undefined && typeof cert.certificateId !== 'string') ||
      (cert.issuingAuthority !== undefined && typeof cert.issuingAuthority !== 'string')) {
      reasons.push('fitnessCertificate is incomplete or malformed.');
    }
  }
  if (value.currentAssignment !== undefined && value.currentAssignment !== null) {
    const assignment = value.currentAssignment;
    if (!isRecord(assignment) || typeof assignment.scheduleId !== 'string' || !assignment.scheduleId.trim() ||
      !isIsoDate(assignment.periodStart) || !isIsoDate(assignment.periodEnd) ||
      !isOneOf(assignment.assignmentType, ['DEPLOYMENT', 'STANDBY', 'MAINTENANCE'])) {
      reasons.push('currentAssignment is incomplete or malformed.');
    }
  }
  if (value.activeRestrictions !== undefined && (!Array.isArray(value.activeRestrictions) || value.activeRestrictions.some((restriction) =>
    !isRecord(restriction) || typeof restriction.code !== 'string' || !restriction.code.trim() ||
    typeof restriction.description !== 'string' || typeof restriction.active !== 'boolean' ||
    typeof restriction.blocksDeployment !== 'boolean' ||
    (restriction.criticalMaintenance !== undefined && typeof restriction.criticalMaintenance !== 'boolean')))) {
    reasons.push('activeRestrictions contains an incomplete or malformed restriction.');
  }

  if (typeof value.id === 'string' && value.id !== documentId) reasons.push('Document ID does not match the stored train id field.');
  if (typeof value.depotId === 'string' && value.depotId !== depotId) reasons.push('Stored depotId does not match the subscribed depot.');
  if (reasons.length > 0) return { reasons };

  // Keep all source fields, including fields this client does not know yet. No
  // malformed known value is coerced or replaced with an assumed default.
  return { train: value as unknown as TrainSet, reasons };
}

export function validateFleetSnapshot(
  documents: readonly { documentId: string; data: unknown }[],
  depotId: string,
): FleetSnapshotValidationResult {
  const trains: TrainSet[] = [];
  const issues: FleetDocumentIssue[] = [];
  const trainIds = new Set<string>();
  for (const document of documents) {
    const result = validateDocument(document.data, document.documentId, depotId);
    if (result.train) {
      const normalizedId = result.train.trainId.trim().toUpperCase();
      if (trainIds.has(normalizedId)) issues.push({ documentId: document.documentId, reasons: ['Duplicate trainId exists in the fleet snapshot.'] });
      else {
        trainIds.add(normalizedId);
        trains.push(result.train);
      }
    } else {
      issues.push({ documentId: document.documentId, reasons: result.reasons });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  trains.sort((first, second) => first.trainId.localeCompare(second.trainId));
  return { ok: true, trains };
}
