import type { MaintenanceBatchTrainProposal, MaintenanceImportField, TrainSet } from '../types';
import type { FleetPdfMaintenanceFinding } from './fleetPdfMaintenanceFindings';
import type { PdfMaintenanceFindingReview } from './fleetPdfMaintenanceReview';

export interface PdfMaintenanceProposalResult {
  proposals: MaintenanceBatchTrainProposal[];
  conflictingTrainIds: string[];
  unsupportedAcceptedFindings: number;
}

function acceptedValue(field: FleetPdfMaintenanceFinding['field'], value: string): { field: MaintenanceImportField; value: number | string | boolean } | null {
  if (field === 'mileage') {
    const normalized = value.trim().replace(/,/g, '').replace(/\s*(?:km|kms|kilomet(?:er|re)s?)\s*$/i, '');
    if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null;
    const mileage = Number(normalized);
    return Number.isFinite(mileage) && mileage >= 0 ? { field, value: mileage } : null;
  }
  if (field === 'cleaningStatus') {
    const normalized = value.trim().toUpperCase().replace(/[\s-]+/g, '_');
    return normalized === 'CLEAN' || normalized === 'DIRTY' || normalized === 'IN_PROGRESS'
      ? { field, value: normalized }
      : null;
  }
  if (field === 'operationalReadiness') {
    const normalized = value.trim().toLowerCase();
    if (['true', 'ready', 'operational', 'yes'].includes(normalized)) return { field, value: true };
    if (['false', 'not ready', 'not operational', 'no'].includes(normalized)) return { field, value: false };
  }
  // Maintenance descriptions remain narrative review evidence. They are never
  // converted into an approved TrainMaintenanceStatus by text matching.
  return null;
}

export function createAcceptedPdfMaintenanceProposals(
  findings: readonly FleetPdfMaintenanceFinding[],
  reviews: Readonly<Record<string, PdfMaintenanceFindingReview>>,
  currentFleet: readonly TrainSet[],
  getReviewKey: (finding: FleetPdfMaintenanceFinding) => string,
): PdfMaintenanceProposalResult {
  const fleetById = new Map<string, TrainSet[]>();
  for (const train of currentFleet) {
    const key = train.trainId.trim().toUpperCase();
    fleetById.set(key, [...(fleetById.get(key) ?? []), train]);
  }
  const byTrain = new Map<string, {
    train: TrainSet;
    fileName: string;
    fields: Map<MaintenanceImportField, Array<{ value: number | string | boolean; reference: string }>>;
  }>();
  let unsupportedAcceptedFindings = 0;

  for (const finding of findings) {
    const review = reviews[getReviewKey(finding)];
    if (!review || review.reviewStatus !== 'ACCEPTED') continue;
    const trainId = finding.trainId?.trim().toUpperCase();
    const matchingTrains = trainId ? fleetById.get(trainId) : undefined;
    const parsed = acceptedValue(finding.field, review.correctedValue?.trim() || review.originalExtractedValue);
    if (!trainId || matchingTrains?.length !== 1 || !parsed) {
      unsupportedAcceptedFindings += 1;
      continue;
    }
    const train = matchingTrains[0];
    const entry = byTrain.get(trainId) ?? { train, fileName: finding.fileName, fields: new Map() };
    const current = entry.fields.get(parsed.field) ?? [];
    current.push({ value: parsed.value, reference: `page ${finding.pageNumber}` });
    entry.fields.set(parsed.field, current);
    byTrain.set(trainId, entry);
  }

  const proposals: MaintenanceBatchTrainProposal[] = [];
  const conflictingTrainIds: string[] = [];
  for (const [trainId, entry] of byTrain) {
    const conflicting = [...entry.fields.values()].some((values) => new Set(values.map((item) => JSON.stringify(item.value))).size > 1);
    if (conflicting) {
      conflictingTrainIds.push(trainId);
      continue;
    }
    const fields = [...entry.fields.entries()].flatMap(([field, values]) => {
      const proposedValue = values[0]?.value;
      const currentValue = entry.train[field];
      return proposedValue !== undefined && !Object.is(currentValue, proposedValue)
        ? [{ field, currentValue, proposedValue, sourceReferences: values.map((item) => item.reference) }]
        : [];
    });
    if (fields.length > 0) proposals.push({ trainId, documentId: entry.train.id, sourceFileName: entry.fileName, fields });
  }
  return { proposals, conflictingTrainIds, unsupportedAcceptedFindings };
}
