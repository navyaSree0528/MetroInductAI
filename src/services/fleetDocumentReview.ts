import type { TrainSet } from '../types';
import type {
  FleetDocumentField,
  FleetDocumentParseResult,
  FleetDocumentSourceReference,
  FleetDocumentValue,
  ParsedFleetDocumentRecord,
} from './fleetDocumentParser';

export interface FleetDocumentFieldProposal {
  proposedValue: FleetDocumentValue;
  sourceReference: FleetDocumentSourceReference;
  rawValue: string;
}

export interface FleetDocumentFieldComparison {
  field: FleetDocumentField;
  currentValue: FleetDocumentValue;
  proposedValue: FleetDocumentValue;
  proposals: FleetDocumentFieldProposal[];
}

export interface MatchedFleetDocumentReview {
  trainId: string;
  sourceReferences: FleetDocumentSourceReference[];
  fields: FleetDocumentFieldComparison[];
}

export interface UnknownFleetDocumentReview {
  trainId: string;
  sourceReferences: FleetDocumentSourceReference[];
  proposedFields: Array<{ field: FleetDocumentField; proposedValue: FleetDocumentValue; proposals: FleetDocumentFieldProposal[] }>;
}

export interface ConflictingFleetDocumentReview {
  trainId: string;
  trainExists: boolean;
  sourceReferences: FleetDocumentSourceReference[];
  conflictingFields: Array<{
    field: FleetDocumentField;
    proposals: Array<{ proposedValue: FleetDocumentValue; sourceReferences: FleetDocumentSourceReference[]; rawValues: string[] }>;
  }>;
}

export interface InvalidFleetDocumentReview {
  trainId: string | null;
  sourceRow: number;
  sourceReference?: FleetDocumentSourceReference;
  errors: string[];
}

export interface FleetDocumentReviewResult {
  changedRecords: MatchedFleetDocumentReview[];
  unchangedRecords: MatchedFleetDocumentReview[];
  unknownRecords: UnknownFleetDocumentReview[];
  conflicts: ConflictingFleetDocumentReview[];
  invalidRecords: InvalidFleetDocumentReview[];
  summary: {
    matchedRecords: number;
    recordsWithChanges: number;
    unchangedRecords: number;
    unknownTrainIds: number;
    conflicts: number;
    invalidRows: number;
  };
}

interface GroupedProposal {
  proposedValue: FleetDocumentValue;
  proposals: FleetDocumentFieldProposal[];
}

function normalizeTrainId(trainId: string): string {
  return trainId.trim().toUpperCase();
}

function getRawFieldValue(record: ParsedFleetDocumentRecord, field: FleetDocumentField): string {
  const headerValue = Object.entries(record.sourceReference.rawValues)
    .find(([header]) => header.trim().toLowerCase() === field.toLowerCase())?.[1];
  return headerValue ?? String(record.updates[field] ?? '');
}

function getInvalidTrainId(sourceReference?: FleetDocumentSourceReference): string | null {
  if (!sourceReference) return null;
  const value = Object.entries(sourceReference.rawValues)
    .find(([header]) => header.trim().toLowerCase() === 'trainid')?.[1]?.trim();
  return value || null;
}

export function compareFleetDocumentToCurrentFleet(
  parsed: FleetDocumentParseResult,
  currentFleet: readonly TrainSet[],
): FleetDocumentReviewResult {
  const fleetById = new Map<string, TrainSet>();
  for (const train of currentFleet) {
    const key = normalizeTrainId(train.trainId);
    if (key && !fleetById.has(key)) fleetById.set(key, train);
  }

  const invalidByRow = new Map<number, InvalidFleetDocumentReview>();
  for (const error of parsed.errors) {
    if (error.sourceRow === null || error.sourceRow < 2) continue;
    const existing = invalidByRow.get(error.sourceRow);
    if (existing) {
      existing.errors.push(error.message);
      existing.sourceReference ??= error.sourceReference;
    } else {
      invalidByRow.set(error.sourceRow, {
        trainId: getInvalidTrainId(error.sourceReference),
        sourceRow: error.sourceRow,
        sourceReference: error.sourceReference,
        errors: [error.message],
      });
    }
  }

  const groupedRecords = new Map<string, ParsedFleetDocumentRecord[]>();
  for (const record of parsed.records) {
    if (invalidByRow.has(record.sourceReference.sourceRow)) continue;
    const key = normalizeTrainId(record.trainId);
    const group = groupedRecords.get(key) ?? [];
    group.push(record);
    groupedRecords.set(key, group);
  }

  const changedRecords: MatchedFleetDocumentReview[] = [];
  const unchangedRecords: MatchedFleetDocumentReview[] = [];
  const unknownRecords: UnknownFleetDocumentReview[] = [];
  const conflicts: ConflictingFleetDocumentReview[] = [];

  for (const records of groupedRecords.values()) {
    records.sort((left, right) => left.sourceReference.sourceRow - right.sourceReference.sourceRow);
    const trainId = records[0].trainId;
    const sourceReferences = records.map((record) => record.sourceReference);
    const proposalsByField = new Map<FleetDocumentField, Map<FleetDocumentValue, FleetDocumentFieldProposal[]>>();

    for (const record of records) {
      for (const [field, proposedValue] of Object.entries(record.updates) as Array<[FleetDocumentField, FleetDocumentValue]>) {
        const valuesForField = proposalsByField.get(field) ?? new Map<FleetDocumentValue, FleetDocumentFieldProposal[]>();
        const proposals = valuesForField.get(proposedValue) ?? [];
        proposals.push({
          proposedValue,
          sourceReference: record.sourceReference,
          rawValue: getRawFieldValue(record, field),
        });
        valuesForField.set(proposedValue, proposals);
        proposalsByField.set(field, valuesForField);
      }
    }

    const fleetTrain = fleetById.get(normalizeTrainId(trainId));
    const conflictingFields = [...proposalsByField.entries()]
      .filter(([, values]) => values.size > 1)
      .map(([field, values]) => ({
        field,
        proposals: [...values.values()].map((proposals) => ({
          proposedValue: proposals[0].proposedValue,
          sourceReferences: proposals.map((proposal) => proposal.sourceReference),
          rawValues: proposals.map((proposal) => proposal.rawValue),
        })),
      }));

    if (conflictingFields.length > 0) {
      conflicts.push({ trainId, trainExists: Boolean(fleetTrain), sourceReferences, conflictingFields });
      continue;
    }

    if (!fleetTrain) {
      unknownRecords.push({
        trainId,
        sourceReferences,
        proposedFields: [...proposalsByField.entries()].map(([field, values]) => {
          const proposals = [...values.values()][0];
          return { field, proposedValue: proposals[0].proposedValue, proposals };
        }),
      });
      continue;
    }

    const fields = [...proposalsByField.entries()].map(([field, values]) => {
      const proposals = [...values.values()][0];
      return {
        field,
        currentValue: fleetTrain[field],
        proposedValue: proposals[0].proposedValue,
        proposals,
      };
    });
    const review = { trainId, sourceReferences, fields };
    if (fields.some((field) => !Object.is(field.currentValue, field.proposedValue))) changedRecords.push(review);
    else unchangedRecords.push(review);
  }

  const invalidRecords = [...invalidByRow.values()].sort((a, b) => a.sourceRow - b.sourceRow);
  return {
    changedRecords,
    unchangedRecords,
    unknownRecords,
    conflicts,
    invalidRecords,
    summary: {
      matchedRecords: changedRecords.length + unchangedRecords.length,
      recordsWithChanges: changedRecords.length,
      unchangedRecords: unchangedRecords.length,
      unknownTrainIds: unknownRecords.length,
      conflicts: conflicts.length,
      invalidRows: invalidRecords.length,
    },
  };
}
