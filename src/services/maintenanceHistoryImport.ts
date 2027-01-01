import { parseCsvTable } from './historicalDemandPipeline';

export const MAINTENANCE_HISTORY_HEADERS = [
  'maintenance_event_id', 'trainset_id', 'depot_id', 'maintenance_type', 'inspection_date',
  'maintenance_start_date', 'maintenance_completion_date', 'odometer_km', 'inspection_result',
  'finding_or_description', 'action_taken', 'next_due_date', 'data_provenance', 'source_reference', 'validation_status',
] as const;

export type MaintenanceHistoryType = 'PREVENTIVE' | 'CORRECTIVE' | 'INSPECTION' | 'REPAIR' | 'OVERHAUL' | 'COMPONENT_REPLACEMENT' | 'OTHER';
export type MaintenanceInspectionResult = 'PASS' | 'PASSED' | 'FAIL' | 'FAILED' | 'CONDITIONAL' | 'PENDING' | 'NOT_APPLICABLE';
export type MaintenanceHistoryRowStatus = 'VALID' | 'INVALID' | 'DUPLICATE';

export interface MaintenanceHistoryEvent {
  eventId: string;
  trainsetId: string;
  depotId: string;
  maintenanceType: MaintenanceHistoryType;
  inspectionDate: string;
  maintenanceStartDate: string | null;
  maintenanceCompletionDate: string | null;
  odometerKm: number | null;
  inspectionResult: MaintenanceInspectionResult;
  findingOrDescription: string | null;
  actionTaken: string | null;
  nextDueDate: string | null;
  dataProvenance: string;
  sourceReference: string;
  validationStatus: 'VALID' | 'VALIDATED' | 'NEEDS_REVIEW' | 'UNVERIFIED' | 'PENDING_REVIEW';
  /** Source values retained only for the synthetic demo import adapter. */
  sourceDepotId?: string;
  sourceMaintenanceType?: string;
  sourceInspectionResult?: string;
  sourceValidationStatus?: string;
}

export interface MaintenanceHistoryPreviewRow {
  rowNumber: number;
  status: MaintenanceHistoryRowStatus;
  event: MaintenanceHistoryEvent | null;
  errors: string[];
}

export interface MaintenanceHistoryPreview {
  fileName: string;
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  matchedTrainsets: number;
  unknownTrainsetIds: string[];
  duplicateEvents: number;
  missingColumns: string[];
  duplicateColumns: string[];
  unexpectedColumns: string[];
  rows: MaintenanceHistoryPreviewRow[];
}

export type MaintenanceHistoryPersistStatus = 'SUCCESS' | 'FAILED' | 'DUPLICATE' | 'SKIPPED_INVALID';
export interface MaintenanceHistoryPersistResult {
  eventId: string;
  status: MaintenanceHistoryPersistStatus;
  error?: string;
}

export interface MaintenanceHistoryWriter {
  create(event: MaintenanceHistoryEvent): Promise<void>;
}

const VALID_TYPES = new Set<MaintenanceHistoryType>(['PREVENTIVE', 'CORRECTIVE', 'INSPECTION', 'REPAIR', 'OVERHAUL', 'COMPONENT_REPLACEMENT', 'OTHER']);
const VALID_RESULTS = new Set<MaintenanceInspectionResult>(['PASS', 'PASSED', 'FAIL', 'FAILED', 'CONDITIONAL', 'PENDING', 'NOT_APPLICABLE']);
const VALID_STATUSES = new Set<MaintenanceHistoryEvent['validationStatus']>(['VALID', 'VALIDATED', 'NEEDS_REVIEW', 'UNVERIFIED', 'PENDING_REVIEW']);
const MMTS_DEMO_TRAIN_ID = /^T-(?:10[1-9]|11[0-2])$/;

function parseDate(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

export function previewMaintenanceHistoryCsv(input: {
  csvText: string;
  fileName: string;
  depotId: string;
  trainsets: readonly { trainId: string; depotId: string }[];
  existingEventIds?: ReadonlySet<string>;
}): MaintenanceHistoryPreview {
  let table;
  try {
    table = parseCsvTable(input.csvText);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CSV could not be parsed.';
    return { fileName: input.fileName, totalRecords: 0, validRecords: 0, invalidRecords: 1, matchedTrainsets: 0, unknownTrainsetIds: [], duplicateEvents: 0, missingColumns: [], duplicateColumns: [], unexpectedColumns: [], rows: [{ rowNumber: 2, status: 'INVALID', event: null, errors: [message] }] };
  }
  const headers = table.headers.map((header) => header.trim());
  const missingColumns = MAINTENANCE_HISTORY_HEADERS.filter((header) => !headers.includes(header));
  const duplicateColumns = headers.filter((header, index) => headers.indexOf(header) !== index);
  const unexpectedColumns = headers.filter((header) => !MAINTENANCE_HISTORY_HEADERS.includes(header as (typeof MAINTENANCE_HISTORY_HEADERS)[number]));
  if (missingColumns.length || duplicateColumns.length || unexpectedColumns.length) return {
    fileName: input.fileName, totalRecords: table.rows.length, validRecords: 0, invalidRecords: table.rows.length,
    matchedTrainsets: 0, unknownTrainsetIds: [], duplicateEvents: 0, missingColumns: [...missingColumns], duplicateColumns: [...new Set(duplicateColumns)], unexpectedColumns: [...new Set(unexpectedColumns)],
    rows: table.rows.map((_, index) => ({ rowNumber: index + 2, status: 'INVALID', event: null, errors: [
      ...(missingColumns.length ? [`Missing required columns: ${missingColumns.join(', ')}`] : []),
      ...(duplicateColumns.length ? [`Duplicate columns: ${[...new Set(duplicateColumns)].join(', ')}`] : []),
      ...(unexpectedColumns.length ? [`Unsupported columns would be ignored: ${[...new Set(unexpectedColumns)].join(', ')}`] : []),
    ] })),
  };
  const column = new Map(headers.map((header, index) => [header, index]));
  const rawRows = table.rows.map((values, index) => {
    const raw = Object.fromEntries(MAINTENANCE_HISTORY_HEADERS.map((header) => [header, values[column.get(header)!]?.trim() ?? ''])) as Record<(typeof MAINTENANCE_HISTORY_HEADERS)[number], string>;
    return { rowNumber: index + 2, raw };
  });
  const occurrenceCount = new Map<string, number>();
  for (const { raw } of rawRows) if (raw.maintenance_event_id) occurrenceCount.set(raw.maintenance_event_id, (occurrenceCount.get(raw.maintenance_event_id) ?? 0) + 1);
  const trainById = new Map(input.trainsets.map((train) => [train.trainId.trim().toUpperCase(), train]));
  const seenUnknown = new Set<string>();
  let matchedTrainsets = 0;
  let duplicateEvents = 0;
  const rows = rawRows.map(({ rowNumber, raw }): MaintenanceHistoryPreviewRow => {
    const errors: string[] = [];
    if (table.rows[rowNumber - 2].length !== headers.length) errors.push(`This row has ${table.rows[rowNumber - 2].length} values but the header has ${headers.length} columns.`);
    const eventId = raw.maintenance_event_id;
    const trainsetId = raw.trainset_id.toUpperCase();
    const train = trainById.get(trainsetId);
    let isDuplicate = false;
    if (!eventId || !/^[A-Za-z0-9_-]{1,128}$/.test(eventId)) errors.push('Maintenance event ID is required and must contain only letters, numbers, underscores or hyphens.');
    if (eventId && (occurrenceCount.get(eventId)! > 1 || input.existingEventIds?.has(eventId))) {
      errors.push(input.existingEventIds?.has(eventId) ? 'This event ID already exists in the depot history.' : 'This event ID appears more than once in this file.');
      duplicateEvents += 1;
      isDuplicate = true;
    }
    if (!MMTS_DEMO_TRAIN_ID.test(trainsetId) || !train) {
      errors.push(`Unknown trainset ID ${raw.trainset_id || '(blank)'}; expected an existing T-101 to T-112 trainset.`);
      if (trainsetId) seenUnknown.add(trainsetId);
    } else {
      matchedTrainsets += 1;
      if (train.depotId !== input.depotId) errors.push(`Trainset ${trainsetId} is not recorded under depot ${input.depotId}.`);
    }
    if (raw.depot_id !== input.depotId) errors.push(`Depot ID must match the selected depot (${input.depotId}).`);
    const maintenanceType = raw.maintenance_type.toUpperCase() as MaintenanceHistoryType;
    if (!VALID_TYPES.has(maintenanceType)) errors.push(`Invalid maintenance type ${raw.maintenance_type || '(blank)'}.`);
    const inspectionResult = raw.inspection_result.toUpperCase() as MaintenanceInspectionResult;
    if (!VALID_RESULTS.has(inspectionResult)) errors.push(`Invalid inspection result ${raw.inspection_result || '(blank)'}.`);
    const inspectionDate = parseDate(raw.inspection_date);
    if (!inspectionDate) errors.push('Inspection date is required and must be a real YYYY-MM-DD date.');
    const optionalDates = [
      ['maintenance start date', raw.maintenance_start_date],
      ['maintenance completion date', raw.maintenance_completion_date],
      ['next due date', raw.next_due_date],
    ] as const;
    const parsedOptionalDates = optionalDates.map(([label, value]) => {
      if (!value) return null;
      const parsed = parseDate(value);
      if (!parsed) errors.push(`${label} must be a real YYYY-MM-DD date when supplied.`);
      return parsed;
    });
    if (parsedOptionalDates[0] && parsedOptionalDates[1] && parsedOptionalDates[1] < parsedOptionalDates[0]) errors.push('Maintenance completion date cannot precede maintenance start date.');
    let odometerKm: number | null = null;
    if (raw.odometer_km) {
      odometerKm = Number(raw.odometer_km);
      if (!Number.isFinite(odometerKm) || odometerKm < 0) errors.push('Odometer km must be a finite non-negative number when supplied.');
    }
    if (!raw.data_provenance || raw.data_provenance.length > 100) errors.push('Data provenance is required and must be at most 100 characters.');
    if (!raw.source_reference || raw.source_reference.length > 500) errors.push('Source reference is required and must be at most 500 characters.');
    const validationStatus = raw.validation_status.toUpperCase() as MaintenanceHistoryEvent['validationStatus'];
    if (!VALID_STATUSES.has(validationStatus)) errors.push(`Invalid validation status ${raw.validation_status || '(blank)'}.`);
    if (raw.finding_or_description.length > 4000 || raw.action_taken.length > 4000) errors.push('Description and action fields must be 4,000 characters or fewer.');
    const event: MaintenanceHistoryEvent = {
      eventId, trainsetId, depotId: raw.depot_id, maintenanceType, inspectionDate: inspectionDate ?? raw.inspection_date,
      maintenanceStartDate: parsedOptionalDates[0], maintenanceCompletionDate: parsedOptionalDates[1], odometerKm,
      inspectionResult, findingOrDescription: raw.finding_or_description || null, actionTaken: raw.action_taken || null,
      nextDueDate: parsedOptionalDates[2], dataProvenance: raw.data_provenance, sourceReference: raw.source_reference, validationStatus,
    };
    return { rowNumber, status: errors.length ? (isDuplicate ? 'DUPLICATE' : 'INVALID') : 'VALID', event: errors.length ? null : event, errors };
  });
  return {
    fileName: input.fileName, totalRecords: rows.length, validRecords: rows.filter((row) => row.status === 'VALID').length,
    invalidRecords: rows.filter((row) => row.status !== 'VALID').length, matchedTrainsets,
    unknownTrainsetIds: [...seenUnknown].sort(), duplicateEvents, missingColumns, duplicateColumns: [], unexpectedColumns: [], rows,
  };
}

export async function persistMaintenanceHistoryBatch(
  events: readonly MaintenanceHistoryEvent[],
  writer: MaintenanceHistoryWriter,
): Promise<MaintenanceHistoryPersistResult[]> {
  const submitted = new Set<string>();
  const results: MaintenanceHistoryPersistResult[] = [];
  for (const event of events) {
    if (!event.eventId || !event.trainsetId || !event.depotId || !event.inspectionDate) {
      results.push({ eventId: event.eventId, status: 'SKIPPED_INVALID', error: 'Required event fields are missing.' });
      continue;
    }
    if (submitted.has(event.eventId)) {
      results.push({ eventId: event.eventId, status: 'DUPLICATE', error: 'Event ID was submitted more than once in this batch.' });
      continue;
    }
    submitted.add(event.eventId);
    try {
      await writer.create(event);
      results.push({ eventId: event.eventId, status: 'SUCCESS' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Maintenance event could not be persisted.';
      results.push({ eventId: event.eventId, status: message.includes('already exists') ? 'DUPLICATE' : 'FAILED', error: message });
    }
  }
  return results;
}
