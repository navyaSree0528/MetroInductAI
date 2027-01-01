import type { DepotConfig, TrainEligibilityResult, TrainSet } from '../types';
import type {
  BuildDepotManagementInput,
  DepotAssignmentProposal,
  DepotAssignmentValidationIssue,
  DepotAssignmentValidationResult,
  DepotDataProvenance,
  DepotManagementRecord,
  DepotManagementSnapshot,
  DepotRegisterRow,
  DepotRecordValidationIssue,
} from '../types/depotManagement';

const NO_WRITE_LIMITATION = 'Depot-to-trainset assignment writes are not implemented by the current persistence contract. Existing depot-scoped train updates remain unchanged.';
const DAY_MS = 86_400_000;

export function createDepotManagementRecord(
  depot: DepotConfig,
  fleet: readonly TrainSet[],
  options: { provenance?: DepotDataProvenance; operatorOrRailway?: string | null } = {},
): DepotManagementRecord {
  return {
    depot: { ...depot },
    operatorOrRailway: options.operatorOrRailway ?? null,
    operationalStatus: 'UNKNOWN',
    recordedOccupancy: null,
    assignedTrainsetIds: unique(fleet.filter((train) => train.depotId === depot.id).map((train) => train.trainId)),
    maintenanceCapabilities: [],
    inspections: [],
    maintenanceEvents: [],
    provenance: options.provenance ?? 'UNKNOWN',
    verificationStatus: 'UNVERIFIED',
    sourceReference: null,
  };
}

export function buildDepotManagementSnapshot(input: BuildDepotManagementInput): DepotManagementSnapshot {
  const at = Date.parse(input.assessmentAt);
  if (!Number.isFinite(at)) throw new RangeError('assessmentAt must be a valid timestamp.');
  const upcomingWindowDays = input.upcomingWindowDays ?? 30;
  if (!Number.isFinite(upcomingWindowDays) || upcomingWindowDays < 0) throw new RangeError('upcomingWindowDays must be a non-negative finite number.');
  const records = input.depots.map((record) => ({ ...record, depot: { ...record.depot }, assignedTrainsetIds: unique(record.assignedTrainsetIds), inspections: [...record.inspections], maintenanceEvents: [...record.maintenanceEvents] }));
  const depotById = new Map(records.map((record) => [record.depot.id, record]));
  const trainById = new Map(input.fleet.map((train) => [normalize(train.trainId), train]));
  const eligibilityById = new Map((input.eligibilityResults ?? []).map((result) => [normalize(result.trainId), result]));
  const warnings: DepotManagementSnapshot['warnings'] = [];
  for (const issue of validateDepotManagementRecords(records)) {
    warnings.push({ code: issue.code === 'DUPLICATE_DEPOT_ID' ? 'DUPLICATE_DEPOT_RECORD' : 'DEPOT_RECORD_INVALID', depotId: issue.depotId, message: issue.message });
  }
  const assignments = new Map<string, string[]>();

  for (const record of records) {
    const depotId = record.depot.id;
    if (record.verificationStatus !== 'VERIFIED' || record.provenance !== 'VERIFIED_OPERATIONAL') {
      warnings.push({ code: 'UNVERIFIED_DATA', depotId, message: `Depot ${record.depot.name} record is ${record.provenance.toLowerCase().replaceAll('_', ' ')} and unverified.` });
    }
    if (record.recordedOccupancy !== null && record.recordedOccupancy > record.depot.totalCapacity) {
      warnings.push({ code: 'RECORDED_OCCUPANCY_OVER_CAPACITY', depotId, message: `Recorded physical occupancy (${record.recordedOccupancy}) exceeds configured stabling capacity (${record.depot.totalCapacity}).` });
    }
    if (record.assignedTrainsetIds.length > record.depot.totalCapacity) {
      warnings.push({ code: 'REGISTERED_FLEET_OVER_CONFIGURED_CAPACITY', depotId, message: `Registered trainset count (${record.assignedTrainsetIds.length}) exceeds configured stabling capacity (${record.depot.totalCapacity}); physical occupancy is not established by register membership.` });
    }
    for (const trainId of record.assignedTrainsetIds) {
      const id = normalize(trainId);
      const list = assignments.get(id) ?? [];
      list.push(depotId); assignments.set(id, list);
      const train = trainById.get(id);
      if (!train) warnings.push({ code: 'TRAINSET_DEPOT_REFERENCE_UNKNOWN', depotId, trainsetId: trainId, message: `Depot register references trainset ${trainId}, which is absent from the current fleet snapshot.` });
      else if (train.depotId !== depotId) warnings.push({ code: 'TRAINSET_DEPOT_REFERENCE_UNKNOWN', depotId, trainsetId: trainId, message: `Register assignment for ${trainId} does not match its recorded fleet depotId.` });
      if (record.operationalStatus === 'INACTIVE') warnings.push({ code: 'TRAINSET_ASSIGNED_TO_INACTIVE_DEPOT', depotId, trainsetId: trainId, message: `${trainId} is recorded under an inactive depot.` });
    }
    for (const inspection of record.inspections) {
      const scheduled = parseDate(inspection.scheduledAt);
      const completed = parseDate(inspection.completedAt);
      if (inspection.scheduledAt && scheduled === null) warnings.push({ code: 'MAINTENANCE_RECORD_INCOMPLETE', depotId, recordId: inspection.inspectionId, message: `Inspection ${inspection.inspectionId} has an invalid scheduled date.` });
      else if (scheduled !== null && scheduled < at && completed === null && !isCompleted(inspection.status)) warnings.push({ code: 'INSPECTION_OVERDUE', depotId, recordId: inspection.inspectionId, message: `Inspection ${inspection.inspectionId} is past its recorded schedule and has no completion record.` });
      if (inspection.verificationStatus !== 'VERIFIED') warnings.push({ code: 'UNVERIFIED_DATA', depotId, recordId: inspection.inspectionId, message: `Inspection ${inspection.inspectionId} is unverified.` });
    }
    for (const event of record.maintenanceEvents) {
      const eventDates = [event.scheduledAt, event.actualStartAt, event.completedAt, event.nextInspectionAt];
      if (eventDates.some((value) => value !== null && parseDate(value) === null) || !event.eventId || !event.trainsetId || !event.category || !event.status) {
        warnings.push({ code: 'MAINTENANCE_RECORD_INCOMPLETE', depotId, trainsetId: event.trainsetId || undefined, recordId: event.eventId || undefined, message: `Maintenance event ${event.eventId || '(missing ID)'} has missing or invalid fields.` });
      }
      const scheduled = parseDate(event.scheduledAt);
      const completed = parseDate(event.completedAt);
      if (scheduled !== null && scheduled < at && completed === null && !isCompleted(event.status)) warnings.push({ code: 'MAINTENANCE_OVERDUE', depotId, trainsetId: event.trainsetId, recordId: event.eventId, message: `Maintenance event ${event.eventId} is past its recorded schedule without a completion record.` });
      else if (scheduled !== null && scheduled >= at && scheduled <= at + upcomingWindowDays * DAY_MS && completed === null) warnings.push({ code: 'MAINTENANCE_UPCOMING', depotId, trainsetId: event.trainsetId, recordId: event.eventId, message: `Maintenance event ${event.eventId} is scheduled within the next ${upcomingWindowDays} days.` });
      if (event.verificationStatus !== 'VERIFIED') warnings.push({ code: 'UNVERIFIED_DATA', depotId, trainsetId: event.trainsetId, recordId: event.eventId, message: `Maintenance event ${event.eventId} is unverified.` });
    }
  }

  for (const [trainId, depots] of assignments) if (depots.length > 1) {
    for (const depotId of depots) warnings.push({ code: 'DUPLICATE_TRAINSET_ASSIGNMENT', depotId, trainsetId: trainId, message: `${trainId} appears in more than one depot register.` });
  }

  const assignedToKnownDepots = new Set(records.flatMap((record) => record.assignedTrainsetIds.map(normalize)));
  for (const train of input.fleet) {
    if (!train.depotId?.trim()) warnings.push({ code: 'TRAINSET_DEPOT_REFERENCE_MISSING', depotId: null, trainsetId: train.trainId, message: `${train.trainId} has no recorded depot reference.` });
    else if (!depotById.has(train.depotId)) warnings.push({ code: 'TRAINSET_DEPOT_REFERENCE_UNKNOWN', depotId: train.depotId, trainsetId: train.trainId, message: `${train.trainId} references depot ${train.depotId}, which is not in the loaded depot snapshot.` });
    else if (!assignedToKnownDepots.has(normalize(train.trainId))) warnings.push({ code: 'TRAINSET_DEPOT_REFERENCE_MISSING', depotId: train.depotId, trainsetId: train.trainId, message: `${train.trainId} has a depotId but is absent from that depot's loaded register.` });
    if (train.verificationStatus !== 'VERIFIED' || train.dataProvenance === 'SYNTHETIC_DEMO' || train.dataProvenance === 'UNKNOWN') {
      warnings.push({ code: 'UNVERIFIED_DATA', depotId: train.depotId || null, trainsetId: train.trainId, message: `${train.trainId} is ${train.dataProvenance ?? 'UNKNOWN'} / ${train.verificationStatus ?? 'UNVERIFIED'}.` });
    }
    if (train.maintenanceStatus !== 'OK' && !train.maintenanceDueDate && train.maintenanceStatus !== 'IN_PROGRESS') warnings.push({ code: 'MAINTENANCE_RECORD_INCOMPLETE', depotId: train.depotId || null, trainsetId: train.trainId, message: `${train.trainId} is marked ${train.maintenanceStatus} but has no recorded maintenance due date.` });
    const due = parseDate(train.maintenanceDueDate ?? null);
    if (train.maintenanceDueDate && due === null) warnings.push({ code: 'MAINTENANCE_RECORD_INCOMPLETE', depotId: train.depotId || null, trainsetId: train.trainId, message: `${train.trainId} has an invalid recorded maintenance due date.` });
    else if (due !== null && due < at && train.maintenanceStatus !== 'OK') warnings.push({ code: 'MAINTENANCE_OVERDUE', depotId: train.depotId || null, trainsetId: train.trainId, message: `${train.trainId} has an overdue recorded maintenance date.` });
    else if (due !== null && due < at && train.maintenanceStatus === 'OK') warnings.push({ code: 'MAINTENANCE_RECORD_INCOMPLETE', depotId: train.depotId || null, trainsetId: train.trainId, message: `${train.trainId} has a past due date while its maintenance status is OK; source consistency needs review.` });
    else if (due !== null && due >= at && due <= at + upcomingWindowDays * DAY_MS) warnings.push({ code: 'MAINTENANCE_UPCOMING', depotId: train.depotId || null, trainsetId: train.trainId, message: `${train.trainId} has maintenance recorded within the next ${upcomingWindowDays} days.` });
  }

  const uniqueMaintenanceTrainIds = new Set(input.fleet.filter((train) => train.maintenanceStatus === 'DUE' || train.maintenanceStatus === 'OVERDUE' || train.maintenanceStatus === 'IN_PROGRESS').map((train) => normalize(train.trainId)));
  const upcomingMaintenanceIds = new Set(warnings.filter((warning) => warning.code === 'MAINTENANCE_UPCOMING' && warning.trainsetId).map((warning) => normalize(warning.trainsetId!)));
  const eligible = Object.fromEntries(input.fleet.flatMap((train) => {
    const result = eligibilityById.get(normalize(train.trainId));
    return result ? [[train.trainId, result.eligibleForDeployment] as const] : [];
  }));
  const capacityWarnings = warnings.filter((warning) => warning.code === 'REGISTERED_FLEET_OVER_CONFIGURED_CAPACITY' || warning.code === 'RECORDED_OCCUPANCY_OVER_CAPACITY').length;
  const physicalOccupancyAvailable = records.length > 0 && records.every((record) => record.recordedOccupancy !== null && record.verificationStatus === 'VERIFIED');
  return {
    records,
    kpis: {
      totalDepots: records.length,
      totalRecordedTrainsets: input.fleet.length,
      eligibleTrainsetsForSelectedPeriod: input.eligibilityResults ? Object.values(eligible).filter(Boolean).length : null,
      trainsetsAssignedToDepotRegisters: new Set(records.flatMap((record) => record.assignedTrainsetIds.map(normalize))).size,
      maintenanceTrainsets: uniqueMaintenanceTrainIds.size,
      overdueInspections: warnings.filter((warning) => warning.code === 'INSPECTION_OVERDUE').length,
      upcomingMaintenance: upcomingMaintenanceIds.size,
      capacityWarnings,
    },
    warnings,
    selectedPeriodEligibilityByTrainId: eligible,
    assessmentAt: input.assessmentAt,
    upcomingWindowDays,
    physicalOccupancyAvailable,
    persistentAssignmentAvailable: false,
    inspectionPersistenceAvailable: false,
  };
}

export function buildDepotRegisterRows(records: readonly DepotManagementRecord[], fleet: readonly TrainSet[]): DepotRegisterRow[] {
  return records.map((record) => {
    const assigned = new Set(record.assignedTrainsetIds.map(normalize));
    const assignedTrainsets = fleet.filter((train) => assigned.has(normalize(train.trainId)) && train.depotId === record.depot.id);
    const verifiedOccupancy = record.recordedOccupancy !== null && record.verificationStatus === 'VERIFIED';
    return {
      depot: record,
      assignedTrainsets,
      availableCapacity: verifiedOccupancy ? record.depot.totalCapacity - record.recordedOccupancy! : null,
      capacityBasis: verifiedOccupancy ? 'VERIFIED_RECORDED_OCCUPANCY' : 'UNAVAILABLE',
    };
  });
}

export function validateDepotManagementRecords(records: readonly DepotManagementRecord[]): DepotRecordValidationIssue[] {
  const issues: DepotRecordValidationIssue[] = [];
  const seenIds = new Set<string>();
  for (const record of records) {
    const id = record.depot.id.trim();
    if (!id) issues.push({ depotId: null, code: 'MISSING_DEPOT_ID', message: 'Depot identifier is empty.' });
    else if (seenIds.has(id)) issues.push({ depotId: id, code: 'DUPLICATE_DEPOT_ID', message: `Depot identifier ${id} appears more than once.` });
    else seenIds.add(id);
    const label = record.depot.name || id || 'Depot';
    if (!Number.isSafeInteger(record.depot.totalCapacity) || record.depot.totalCapacity < 0) issues.push({ depotId: id || null, code: 'INVALID_STABLING_CAPACITY', message: `${label} has invalid configured stabling capacity.` });
    if (!Number.isSafeInteger(record.depot.totalTracks) || record.depot.totalTracks < 0) issues.push({ depotId: id || null, code: 'INVALID_TRACK_COUNT', message: `${label} has invalid configured track count.` });
    if (record.recordedOccupancy !== null && (!Number.isSafeInteger(record.recordedOccupancy) || record.recordedOccupancy < 0)) issues.push({ depotId: id || null, code: 'INVALID_RECORDED_OCCUPANCY', message: `${label} has invalid recorded occupancy.` });
    const assignedIds = record.assignedTrainsetIds.map(normalize);
    if (new Set(assignedIds).size !== assignedIds.length) issues.push({ depotId: id || null, code: 'DUPLICATE_TRAINSET_ID_IN_REGISTER', message: `${label} contains duplicate trainset IDs in its register.` });
  }
  return issues;
}

export function filterDepotRegister(rows: readonly DepotRegisterRow[], search: string, status: 'ALL' | 'ACTIVE' | 'INACTIVE' | 'UNKNOWN'): DepotRegisterRow[] {
  const query = search.trim().toLocaleLowerCase();
  return rows.filter((row) => (status === 'ALL' || row.depot.operationalStatus === status)
    && (!query || [row.depot.depot.id, row.depot.depot.code, row.depot.depot.name, row.depot.depot.location, row.depot.operatorOrRailway ?? ''].some((value) => value.toLocaleLowerCase().includes(query))));
}

/** Pure assignment validator. It provides a draft result only; this project has no safe assignment write contract. */
export function validateDepotAssignmentProposals(input: {
  depots: readonly DepotManagementRecord[];
  fleet: readonly TrainSet[];
  proposals: readonly DepotAssignmentProposal[];
  eligibilityResults?: readonly TrainEligibilityResult[];
  requireServiceEligibility?: boolean;
}): DepotAssignmentValidationResult {
  const issues: DepotAssignmentValidationIssue[] = [];
  const depotById = new Map(input.depots.map((record) => [record.depot.id, record]));
  const trainById = new Map(input.fleet.map((train) => [normalize(train.trainId), train]));
  const eligibility = new Map((input.eligibilityResults ?? []).map((item) => [normalize(item.trainId), item]));
  const proposalCounts = new Map<string, number>();
  for (const proposal of input.proposals) proposalCounts.set(normalize(proposal.trainId), (proposalCounts.get(normalize(proposal.trainId)) ?? 0) + 1);
  const resulting = Object.fromEntries(input.depots.map((record) => [record.depot.id, record.assignedTrainsetIds.length]));
  const countAdjusted = new Set<string>();
  for (const proposal of input.proposals) {
    const id = normalize(proposal.trainId);
    const train = trainById.get(id);
    const target = depotById.get(proposal.targetDepotId);
    if (!train) issues.push({ trainId: proposal.trainId, code: 'UNKNOWN_TRAINSET', message: `Trainset ${proposal.trainId} is not in the loaded fleet snapshot.` });
    if (!target) issues.push({ trainId: proposal.trainId, code: 'UNKNOWN_DEPOT', message: `Depot ${proposal.targetDepotId} is not in the loaded depot snapshot.` });
    if (!train || !target) continue;
    if (target.operationalStatus === 'INACTIVE') issues.push({ trainId: proposal.trainId, code: 'INACTIVE_DEPOT', message: `${target.depot.name} is marked inactive.` });
    if (target.operationalStatus === 'UNKNOWN') issues.push({ trainId: proposal.trainId, code: 'DEPOT_STATUS_UNVERIFIED', message: `${target.depot.name} has no verified operational status.` });
    if ((proposalCounts.get(id) ?? 0) > 1) issues.push({ trainId: proposal.trainId, code: 'DUPLICATE_ASSIGNMENT', message: `${proposal.trainId} appears multiple times in this assignment draft.` });
    if (input.requireServiceEligibility && !eligibility.get(id)?.eligibleForDeployment) issues.push({ trainId: proposal.trainId, code: 'INELIGIBLE_FOR_SERVICE', message: `${proposal.trainId} fails the existing selected-period deployment eligibility evaluation.` });
    if (countAdjusted.has(id)) continue;
    countAdjusted.add(id);
    const currentDepotId = train.depotId;
    if (resulting[currentDepotId] !== undefined && currentDepotId !== proposal.targetDepotId) resulting[currentDepotId] -= 1;
    if (resulting[proposal.targetDepotId] !== undefined && currentDepotId !== proposal.targetDepotId) resulting[proposal.targetDepotId] += 1;
  }
  for (const proposal of input.proposals) {
    const target = depotById.get(proposal.targetDepotId);
    if (target && (resulting[target.depot.id] ?? 0) > target.depot.totalCapacity) issues.push({ trainId: proposal.trainId, code: 'CAPACITY_EXCEEDED', message: `Draft registered trainset count ${resulting[target.depot.id]} exceeds ${target.depot.name}'s configured capacity ${target.depot.totalCapacity}. This is a register-count check, not physical occupancy.` });
  }
  return { valid: issues.length === 0, issues, resultingRegisterCountByDepot: resulting, canPersist: false, persistenceLimitation: NO_WRITE_LIMITATION };
}

function normalize(value: string): string { return value.trim().toLocaleUpperCase(); }
function unique(values: readonly string[]): string[] { return [...new Set(values.map((value) => value.trim()).filter(Boolean))]; }
function parseDate(value: string | null): number | null { if (!value) return null; const result = Date.parse(value); return Number.isFinite(result) ? result : null; }
function isCompleted(status: string): boolean { return ['COMPLETED', 'CLOSED', 'DONE'].includes(status.trim().toLocaleUpperCase()); }
