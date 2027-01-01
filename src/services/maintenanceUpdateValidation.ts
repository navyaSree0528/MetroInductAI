import type { MaintenanceImportField, MaintenanceBatchTrainProposal } from '../types';

export function isValidMaintenanceUpdate(field: MaintenanceImportField, value: unknown): boolean {
  if (field === 'mileage') return typeof value === 'number' && Number.isFinite(value) && value >= 0;
  if (field === 'maintenanceStatus') return value === 'OK' || value === 'DUE' || value === 'OVERDUE' || value === 'IN_PROGRESS';
  if (field === 'cleaningStatus') return value === 'CLEAN' || value === 'DIRTY' || value === 'IN_PROGRESS';
  return field === 'operationalReadiness' && typeof value === 'boolean';
}

export function validateMaintenanceBatchTrainProposal(proposal: MaintenanceBatchTrainProposal): string | null {
  if (!proposal.trainId.trim() || !proposal.documentId.trim() || !proposal.sourceFileName.trim() || proposal.sourceFileName.length > 500 || proposal.fields.length === 0) {
    return 'Maintenance proposal is missing a train ID, source filename, or changed fields.';
  }
  const fields = new Set<MaintenanceImportField>();
  for (const field of proposal.fields) {
    if (fields.has(field.field)) return `Duplicate proposal for ${field.field}.`;
    if (!isValidMaintenanceUpdate(field.field, field.proposedValue)) return `Invalid proposed value for ${field.field}.`;
    if (!isValidMaintenanceUpdate(field.field, field.currentValue)) return `Invalid comparison value for ${field.field}.`;
    if (Object.is(field.currentValue, field.proposedValue)) return `No change was proposed for ${field.field}.`;
    fields.add(field.field);
  }
  return null;
}
