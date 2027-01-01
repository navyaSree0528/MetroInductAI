import type {
  MaintenanceBatchTrainProposal,
  MaintenanceBatchTrainResult,
  TrainSet,
} from '../types';
import type { DepotMaintenanceEventRecord } from '../types/depotManagement';
import {
  saveSyntheticDemoImportSnapshot,
  type SyntheticDemoStorage,
} from './syntheticDemoImport';
import { validateMaintenanceBatchTrainProposal } from './maintenanceUpdateValidation';

interface LocalMaintenanceSnapshot {
  version: 1;
  configuredDepotId: string;
  importedAt: string;
  fleet: TrainSet[];
  maintenanceEvents: DepotMaintenanceEventRecord[];
}

export interface LocalMaintenanceBatchResult {
  fleet: TrainSet[];
  results: MaintenanceBatchTrainResult[];
}

/** Applies only explicitly accepted fields and persists the resulting local demo snapshot. */
export function applyReviewedMaintenanceBatchLocally(input: {
  depotId: string;
  proposals: readonly MaintenanceBatchTrainProposal[];
  currentFleet: readonly TrainSet[];
  maintenanceEvents: readonly DepotMaintenanceEventRecord[];
  storage: SyntheticDemoStorage;
  now?: string;
}): LocalMaintenanceBatchResult {
  const now = input.now ?? new Date().toISOString();
  const fleet = [...input.currentFleet];
  const results: MaintenanceBatchTrainResult[] = [];
  const seenTrainIds = new Set<string>();

  for (const proposal of input.proposals) {
    const normalizedTrainId = proposal.trainId.trim().toUpperCase();
    if (seenTrainIds.has(normalizedTrainId)) {
      results.push({ trainId: proposal.trainId, status: 'FAILED', changedFields: proposal.fields.map(({ field }) => field), error: 'Duplicate train proposal in this batch.' });
      continue;
    }
    seenTrainIds.add(normalizedTrainId);

    const invalidReason = validateMaintenanceBatchTrainProposal(proposal);
    if (invalidReason) {
      results.push({ trainId: proposal.trainId, status: 'FAILED', changedFields: proposal.fields.map(({ field }) => field), error: invalidReason });
      continue;
    }

    const trainIndex = fleet.findIndex((train) => train.id === proposal.documentId
      && train.trainId.trim().toUpperCase() === normalizedTrainId
      && train.depotId === input.depotId);
    if (trainIndex < 0) {
      results.push({ trainId: proposal.trainId, status: 'SKIPPED_CONFLICT', changedFields: proposal.fields.map(({ field }) => field), error: 'Train identity, document, or depot changed after preview.' });
      continue;
    }

    const currentTrain = fleet[trainIndex];
    if (proposal.fields.some(({ field, currentValue }) => !Object.is(currentTrain[field], currentValue))) {
      results.push({ trainId: proposal.trainId, status: 'SKIPPED_CONFLICT', changedFields: proposal.fields.map(({ field }) => field), error: 'Fleet values changed after preview; review the current values again.' });
      continue;
    }

    const changedFields = Object.fromEntries(proposal.fields.map(({ field, proposedValue }) => [field, proposedValue]));
    fleet[trainIndex] = {
      ...currentTrain,
      ...changedFields,
      dataProvenance: 'IMPORTED',
      verificationStatus: 'UNVERIFIED',
      updatedAt: now,
    };
    results.push({ trainId: proposal.trainId, status: 'SUCCESS', changedFields: proposal.fields.map(({ field }) => field) });
  }

  if (results.some((result) => result.status === 'SUCCESS')) {
    const snapshot: LocalMaintenanceSnapshot = {
      version: 1,
      configuredDepotId: input.depotId,
      importedAt: now,
      fleet,
      maintenanceEvents: [...input.maintenanceEvents],
    };
    try {
      saveSyntheticDemoImportSnapshot(snapshot, input.storage);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Browser-local persistence failed.';
      return {
        fleet: [...input.currentFleet],
        results: results.map((result) => result.status === 'SUCCESS' ? { ...result, status: 'FAILED', error: `Local save failed: ${message}` } : result),
      };
    }
  }

  return { fleet, results };
}
