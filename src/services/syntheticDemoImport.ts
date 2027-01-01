import type { DepotConfig, TrainSet, TrainOperationalStatus, TrainMaintenanceStatus } from '../types';
import type { DepotMaintenanceEventRecord } from '../types/depotManagement';
import { parseCsvTable } from './historicalDemandPipeline';
import type { MaintenanceHistoryEvent } from './maintenanceHistoryImport';

export const SYNTHETIC_FLEET_HEADERS = [
  'trainset_id', 'rake_number', 'coach_count', 'coach_composition', 'assumed_passenger_capacity', 'depot_id',
  'commissioning_date', 'odometer_km', 'deployment_status', 'maintenance_status', 'last_inspection_date',
  'next_maintenance_due_date', 'induction_eligible', 'data_provenance', 'source_reference', 'validation_status',
] as const;

export const SYNTHETIC_MAINTENANCE_HEADERS = [
  'maintenance_event_id', 'trainset_id', 'depot_id', 'maintenance_type', 'inspection_date',
  'maintenance_start_date', 'maintenance_completion_date', 'odometer_km', 'inspection_result',
  'finding_or_description', 'action_taken', 'next_due_date', 'data_provenance', 'source_reference', 'validation_status',
] as const;

export const SYNTHETIC_SOURCE_DEPOT_MAPPING: Readonly<Record<string, 'CONFIGURED_DEMO_DEPOT'>> = {
  'SIM-DEPOT-A': 'CONFIGURED_DEMO_DEPOT',
  'SIM-DEPOT-B': 'CONFIGURED_DEMO_DEPOT',
};

export interface SyntheticDemoFleetRow {
  rowNumber: number;
  sourceFields: Record<string, string>;
  trainId: string;
  sourceDepotId: string;
  mappedTrain: TrainSet | null;
  /** Full pre-preview record used for a semantic, concurrency-safe confirmation check. */
  expectedSnapshot: TrainSet | null;
  proposedValues: Pick<TrainSet, 'depotId' | 'passengerCapacity' | 'mileage' | 'maintenanceStatus' | 'operationalReadiness' | 'maintenanceDueDate' | 'currentStatus' | 'dataProvenance' | 'verificationStatus' | 'syntheticImportSource'> | null;
  expectedValues: Pick<TrainSet, 'depotId' | 'passengerCapacity' | 'mileage' | 'maintenanceStatus' | 'operationalReadiness' | 'maintenanceDueDate' | 'currentStatus' | 'dataProvenance' | 'verificationStatus' | 'syntheticImportSource'>;
  status: 'READY' | 'UNCHANGED' | 'CONFLICT' | 'INVALID';
  errors: string[];
  changedFields: string[];
}
type SyntheticExpectedFleetValues = Pick<TrainSet, 'depotId' | 'passengerCapacity' | 'mileage' | 'maintenanceStatus' | 'operationalReadiness' | 'maintenanceDueDate' | 'currentStatus' | 'dataProvenance' | 'verificationStatus' | 'syntheticImportSource'>;

export interface SyntheticDemoMaintenanceRow {
  rowNumber: number;
  sourceFields: Record<string, string>;
  eventId: string;
  status: 'READY' | 'DUPLICATE' | 'INVALID';
  event: MaintenanceHistoryEvent | null;
  errors: string[];
}

export interface SyntheticDemoImportPreview {
  fileNames: { fleet: string; maintenance: string };
  configuredDepotId: string;
  mapping: Array<{ sourceDepotId: string; configuredDepotId: string }>;
  fleetRows: SyntheticDemoFleetRow[];
  maintenanceRows: SyntheticDemoMaintenanceRow[];
  errors: string[];
  summary: {
    fleetTotal: number;
    fleetReady: number;
    fleetUnchanged: number;
    fleetConflicts: number;
    fleetInvalid: number;
    maintenanceTotal: number;
    maintenanceReady: number;
    maintenanceDuplicates: number;
    maintenanceInvalid: number;
  };
}

export type SyntheticDemoRecordResultStatus = 'SUCCESS' | 'UNCHANGED' | 'DUPLICATE' | 'FAILED' | 'SKIPPED_CONFLICT' | 'SKIPPED_INVALID';
export interface SyntheticDemoRecordResult {
  recordId: string;
  category: 'FLEET' | 'MAINTENANCE';
  status: SyntheticDemoRecordResultStatus;
  error?: string;
}
export interface SyntheticDemoImportResult {
  fleet: TrainSet[];
  maintenanceEvents: DepotMaintenanceEventRecord[];
  results: SyntheticDemoRecordResult[];
}

export interface SyntheticDemoImportSnapshot {
  version: 1;
  configuredDepotId: string;
  importedAt: string;
  fleet: TrainSet[];
  maintenanceEvents: DepotMaintenanceEventRecord[];
}

export interface SyntheticDemoStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY_PREFIX = 'railsync_synthetic_demo_import_v1';
const FLEET_DEPLOYMENT_STATUS: Readonly<Record<string, TrainOperationalStatus>> = {
  DEPLOYED: 'DEPLOYED', STANDBY: 'STANDBY', MAINTENANCE: 'MAINTENANCE',
};
const FLEET_MAINTENANCE_STATUS: Readonly<Record<string, TrainMaintenanceStatus>> = {
  READY: 'OK', MAINTENANCE_DUE: 'DUE', INSPECTION_DUE: 'DUE', OVERHAUL_DUE: 'DUE',
};
const SOURCE_MAINTENANCE_TYPE: Readonly<Record<string, MaintenanceHistoryEvent['maintenanceType']>> = {
  PERIODIC_INSPECTION: 'INSPECTION', PREVENTIVE_MAINTENANCE: 'PREVENTIVE', BRAKE_SYSTEM_INSPECTION: 'INSPECTION',
  SAFETY_INSPECTION: 'INSPECTION', BOGIE_INSPECTION: 'INSPECTION', OVERHAUL: 'OVERHAUL',
  FOLLOW_UP_INSPECTION: 'INSPECTION', OVERHAUL_ASSESSMENT: 'INSPECTION',
};
const SOURCE_INSPECTION_RESULT: Readonly<Record<string, MaintenanceHistoryEvent['inspectionResult']>> = {
  PASSED: 'PASSED', PENDING: 'PENDING',
  // These source values describe maintenance state, not inspection outcomes.
  // Preserve them in sourceInspectionResult and do not turn them into PASS/FAIL.
  DUE: 'NOT_APPLICABLE', IN_PROGRESS: 'NOT_APPLICABLE', OVERHAUL_DUE: 'NOT_APPLICABLE',
};
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateIsValid(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function rowObjects(csvText: string, expectedHeaders: readonly string[], label: string): { rows: Array<{ rowNumber: number; values: Record<string, string> }>; errors: string[] } {
  let table;
  try { table = parseCsvTable(csvText); }
  catch (error) { return { rows: [], errors: [`${label}: ${error instanceof Error ? error.message : 'CSV could not be parsed.'}`] }; }
  const headers = table.headers.map((header) => header.trim());
  const duplicateHeaders = headers.filter((header, index) => headers.indexOf(header) !== index);
  const missing = expectedHeaders.filter((header) => !headers.includes(header));
  const unexpected = headers.filter((header) => !expectedHeaders.includes(header as never));
  const errors = [
    ...(missing.length ? [`${label} is missing columns: ${missing.join(', ')}.`] : []),
    ...(duplicateHeaders.length ? [`${label} contains duplicate columns: ${[...new Set(duplicateHeaders)].join(', ')}.`] : []),
    ...(unexpected.length ? [`${label} contains unsupported columns: ${[...new Set(unexpected)].join(', ')}.`] : []),
  ];
  if (errors.length) return { rows: [], errors };
  return {
    errors,
    rows: table.rows.map((cells, index) => ({
      rowNumber: index + 2,
      values: Object.fromEntries(expectedHeaders.map((header) => [header, cells[headers.indexOf(header)]?.trim() ?? ''])),
    })),
  };
}

function mappedFleetValues(source: Record<string, string>, configuredDepotId: string, fileName: string): Pick<TrainSet, 'depotId' | 'passengerCapacity' | 'mileage' | 'maintenanceStatus' | 'operationalReadiness' | 'maintenanceDueDate' | 'currentStatus' | 'dataProvenance' | 'verificationStatus' | 'syntheticImportSource'> {
  return {
    depotId: configuredDepotId,
    passengerCapacity: Number(source.assumed_passenger_capacity),
    mileage: Number(source.odometer_km),
    maintenanceStatus: FLEET_MAINTENANCE_STATUS[source.maintenance_status],
    operationalReadiness: source.induction_eligible.toLowerCase() === 'true',
    maintenanceDueDate: source.next_maintenance_due_date || null,
    currentStatus: FLEET_DEPLOYMENT_STATUS[source.deployment_status],
    dataProvenance: 'SYNTHETIC_DEMO',
    verificationStatus: 'UNVERIFIED',
    syntheticImportSource: { fileName, sourceDepotId: source.depot_id, sourceFields: { ...source } },
  };
}

function sameValue(left: unknown, right: unknown): boolean { return JSON.stringify(left) === JSON.stringify(right); }

export function previewSyntheticDemoImport(input: {
  fleetCsvText: string;
  maintenanceCsvText: string;
  fleetFileName: string;
  maintenanceFileName: string;
  depot: DepotConfig;
  currentFleet: readonly TrainSet[];
  existingMaintenanceEvents: readonly Pick<DepotMaintenanceEventRecord, 'eventId'>[];
}): SyntheticDemoImportPreview {
  const fleetParsed = rowObjects(input.fleetCsvText, SYNTHETIC_FLEET_HEADERS, 'Fleet CSV');
  const maintenanceParsed = rowObjects(input.maintenanceCsvText, SYNTHETIC_MAINTENANCE_HEADERS, 'Maintenance CSV');
  const errors = [...fleetParsed.errors, ...maintenanceParsed.errors];
  const fleetById = new Map<string, TrainSet[]>();
  for (const train of input.currentFleet) {
    const id = train.trainId.trim().toUpperCase();
    fleetById.set(id, [...(fleetById.get(id) ?? []), train]);
  }
  const fleetOccurrenceCount = new Map<string, number>();
  for (const row of fleetParsed.rows) {
    const id = row.values.trainset_id.toUpperCase();
    if (id) fleetOccurrenceCount.set(id, (fleetOccurrenceCount.get(id) ?? 0) + 1);
  }
  const fleetRows = fleetParsed.rows.map(({ rowNumber, values }) => {
    const rowErrors: string[] = [];
    const trainId = values.trainset_id.toUpperCase();
    const sourceDepotId = values.depot_id;
    const existingMatches = fleetById.get(trainId) ?? [];
    const sourceMetadata = values.data_provenance === 'SYNTHETIC' && values.validation_status === 'SIMULATION_ONLY';
    if (!/^T-(?:10[1-9]|11[0-2])$/.test(trainId)) rowErrors.push(`Unknown or unsupported trainset ID ${values.trainset_id || '(blank)'}.`);
    if (fleetOccurrenceCount.get(trainId)! > 1) rowErrors.push('Trainset ID appears more than once in the supplied fleet file.');
    if (!SYNTHETIC_SOURCE_DEPOT_MAPPING[sourceDepotId]) rowErrors.push(`Source depot ${sourceDepotId || '(blank)'} has no approved synthetic demo mapping.`);
    if (existingMatches.length !== 1) rowErrors.push(existingMatches.length ? 'More than one current train record has this trainset ID.' : 'No current train record exists for this trainset; no record will be created by this import.');
    if (!sourceMetadata) rowErrors.push('Fleet row must retain data_provenance=SYNTHETIC and validation_status=SIMULATION_ONLY.');
    const capacity = Number(values.assumed_passenger_capacity);
    if (!Number.isFinite(capacity) || capacity <= 0) rowErrors.push('Assumed passenger capacity must be a positive finite number.');
    if (!/^\d+$/.test(values.coach_count) || Number(values.coach_count) <= 0) rowErrors.push('Coach count must be a positive integer.');
    const mileage = Number(values.odometer_km);
    if (!Number.isFinite(mileage) || mileage < 0) rowErrors.push('Odometer km must be a finite non-negative number.');
    if (!dateIsValid(values.commissioning_date)) rowErrors.push('Commissioning date must be a real YYYY-MM-DD date.');
    if (!dateIsValid(values.last_inspection_date)) rowErrors.push('Last inspection date must be a real YYYY-MM-DD date.');
    if (values.next_maintenance_due_date && !dateIsValid(values.next_maintenance_due_date)) rowErrors.push('Next maintenance due date must be blank or a real YYYY-MM-DD date.');
    if (!FLEET_DEPLOYMENT_STATUS[values.deployment_status]) rowErrors.push(`Unsupported deployment status ${values.deployment_status || '(blank)'}.`);
    if (!FLEET_MAINTENANCE_STATUS[values.maintenance_status]) rowErrors.push(`Unsupported maintenance status ${values.maintenance_status || '(blank)'}.`);
    if (!['true', 'false'].includes(values.induction_eligible.toLowerCase())) rowErrors.push('induction_eligible must be True or False (case-insensitive).');
    if (!values.rake_number || !values.coach_composition || !values.source_reference) rowErrors.push('Rake number, coach composition, and source reference are required.');
    const current = existingMatches[0];
    const mapped = current ? mappedFleetValues(values, input.depot.id, input.fleetFileName) : null;
    const changedFields = mapped && current ? Object.entries(mapped)
      .filter(([field, value]) => !sameValue(current[field as keyof TrainSet], value))
      .map(([field]) => field) : [];
    const isProtectedExisting = Boolean(current && (current.verificationStatus === 'VERIFIED' || (current.dataProvenance && current.dataProvenance !== 'SYNTHETIC_DEMO')));
    if (isProtectedExisting) rowErrors.push('Existing train record is verified or non-demo data; synthetic import cannot replace it.');
    const status = rowErrors.length ? (isProtectedExisting ? 'CONFLICT' as const : 'INVALID' as const)
      : changedFields.length ? 'READY' as const : 'UNCHANGED' as const;
    const expectedValues: SyntheticExpectedFleetValues = current ? {
      depotId: current.depotId, passengerCapacity: current.passengerCapacity, mileage: current.mileage,
      maintenanceStatus: current.maintenanceStatus, operationalReadiness: current.operationalReadiness,
      maintenanceDueDate: current.maintenanceDueDate, currentStatus: current.currentStatus,
      dataProvenance: current.dataProvenance, verificationStatus: current.verificationStatus,
      syntheticImportSource: current.syntheticImportSource,
    } : {
      depotId: '', passengerCapacity: 0, mileage: 0, maintenanceStatus: 'OK', operationalReadiness: false,
      maintenanceDueDate: null, currentStatus: 'DEPOT_STATIONARY', dataProvenance: 'UNKNOWN',
      verificationStatus: 'UNVERIFIED', syntheticImportSource: undefined,
    };
    return {
      rowNumber, sourceFields: values, trainId, sourceDepotId,
      mappedTrain: current && mapped ? { ...current, ...mapped } : null,
      expectedSnapshot: current ? structuredClone(current) : null,
      proposedValues: mapped,
      expectedValues,
      status, errors: rowErrors, changedFields,
    };
  });

  const existingEventIds = new Set(input.existingMaintenanceEvents.map(({ eventId }) => eventId));
  const eventOccurrenceCount = new Map<string, number>();
  for (const row of maintenanceParsed.rows) if (row.values.maintenance_event_id) eventOccurrenceCount.set(row.values.maintenance_event_id, (eventOccurrenceCount.get(row.values.maintenance_event_id) ?? 0) + 1);
  const validFleetIds = new Set(fleetRows.filter((row) => row.status !== 'INVALID' && row.status !== 'CONFLICT').map((row) => row.trainId));
  const maintenanceRows = maintenanceParsed.rows.map(({ rowNumber, values }) => {
    const rowErrors: string[] = [];
    const eventId = values.maintenance_event_id;
    const trainsetId = values.trainset_id.toUpperCase();
    const sourceDepotId = values.depot_id;
    const duplicate = existingEventIds.has(eventId) || (eventOccurrenceCount.get(eventId) ?? 0) > 1;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(eventId)) rowErrors.push('Maintenance event ID is required and must use letters, numbers, underscores, or hyphens.');
    if (!validFleetIds.has(trainsetId)) rowErrors.push(`Trainset ${trainsetId || '(blank)'} is not a valid supplied fleet record.`);
    if (!SYNTHETIC_SOURCE_DEPOT_MAPPING[sourceDepotId]) rowErrors.push(`Source depot ${sourceDepotId || '(blank)'} has no approved synthetic demo mapping.`);
    if (!Object.hasOwn(SOURCE_MAINTENANCE_TYPE, values.maintenance_type)) rowErrors.push(`Unsupported source maintenance type ${values.maintenance_type || '(blank)'}.`);
    if (!Object.hasOwn(SOURCE_INSPECTION_RESULT, values.inspection_result)) rowErrors.push(`Unsupported source inspection result/status ${values.inspection_result || '(blank)'}.`);
    if (!dateIsValid(values.inspection_date)) rowErrors.push('Inspection date must be a real YYYY-MM-DD date.');
    for (const [label, value] of [['maintenance start date', values.maintenance_start_date], ['maintenance completion date', values.maintenance_completion_date], ['next due date', values.next_due_date]] as const) {
      if (value && !dateIsValid(value)) rowErrors.push(`${label} must be blank or a real YYYY-MM-DD date.`);
    }
    if (values.maintenance_start_date && values.maintenance_completion_date && values.maintenance_completion_date < values.maintenance_start_date) rowErrors.push('Maintenance completion date cannot precede its start date.');
    if (values.odometer_km && (!Number.isFinite(Number(values.odometer_km)) || Number(values.odometer_km) < 0)) rowErrors.push('Odometer km must be blank or a finite non-negative number.');
    if (values.data_provenance !== 'SYNTHETIC' || values.validation_status !== 'SIMULATION_ONLY') rowErrors.push('Maintenance rows must retain SYNTHETIC provenance and SIMULATION_ONLY source status.');
    if (!values.source_reference) rowErrors.push('Source reference is required.');
    if (duplicate) rowErrors.push('Maintenance event ID already exists or occurs more than once; it will not be overwritten.');
    const mappedType = SOURCE_MAINTENANCE_TYPE[values.maintenance_type];
    const mappedResult = SOURCE_INSPECTION_RESULT[values.inspection_result];
    const event: MaintenanceHistoryEvent | null = !mappedType || !mappedResult ? null : {
      eventId, trainsetId, depotId: input.depot.id, sourceDepotId, maintenanceType: mappedType,
      sourceMaintenanceType: values.maintenance_type, inspectionDate: values.inspection_date,
      maintenanceStartDate: values.maintenance_start_date || null, maintenanceCompletionDate: values.maintenance_completion_date || null,
      odometerKm: values.odometer_km ? Number(values.odometer_km) : null,
      inspectionResult: mappedResult, sourceInspectionResult: values.inspection_result,
      findingOrDescription: values.finding_or_description || null, actionTaken: values.action_taken || null,
      nextDueDate: values.next_due_date || null, dataProvenance: 'SYNTHETIC', sourceReference: values.source_reference,
      validationStatus: 'UNVERIFIED', sourceValidationStatus: values.validation_status,
    };
    const status = duplicate ? 'DUPLICATE' as const : rowErrors.length ? 'INVALID' as const : 'READY' as const;
    return { rowNumber, sourceFields: values, eventId, status, event, errors: rowErrors };
  });

  const fleetReady = fleetRows.filter((row) => row.status === 'READY').length;
  const fleetUnchanged = fleetRows.filter((row) => row.status === 'UNCHANGED').length;
  const fleetConflicts = fleetRows.filter((row) => row.status === 'CONFLICT').length;
  const fleetInvalid = fleetRows.filter((row) => row.status === 'INVALID').length;
  const maintenanceReady = maintenanceRows.filter((row) => row.status === 'READY').length;
  return {
    fileNames: { fleet: input.fleetFileName, maintenance: input.maintenanceFileName }, configuredDepotId: input.depot.id,
    mapping: Object.keys(SYNTHETIC_SOURCE_DEPOT_MAPPING).map((sourceDepotId) => ({ sourceDepotId, configuredDepotId: input.depot.id })),
    fleetRows, maintenanceRows, errors,
    summary: {
      fleetTotal: fleetRows.length, fleetReady, fleetUnchanged, fleetConflicts, fleetInvalid,
      maintenanceTotal: maintenanceRows.length, maintenanceReady,
      maintenanceDuplicates: maintenanceRows.filter((row) => row.status === 'DUPLICATE').length,
      maintenanceInvalid: maintenanceRows.filter((row) => row.status === 'INVALID').length,
    },
  };
}

export function applySyntheticDemoImportLocally(input: {
  preview: SyntheticDemoImportPreview;
  currentFleet: readonly TrainSet[];
  existingEvents: readonly DepotMaintenanceEventRecord[];
  importedAt?: string;
}): SyntheticDemoImportResult {
  const fleetById = new Map(input.currentFleet.map((train) => [train.trainId, train]));
  const eventIds = new Set(input.existingEvents.map((event) => event.eventId));
  const results: SyntheticDemoRecordResult[] = [];
  let fleet = [...input.currentFleet];
  for (const row of input.preview.fleetRows) {
    if (row.status === 'INVALID') { results.push({ recordId: row.trainId, category: 'FLEET', status: 'SKIPPED_INVALID', error: row.errors.join(' ') }); continue; }
    if (row.status === 'CONFLICT') { results.push({ recordId: row.trainId, category: 'FLEET', status: 'SKIPPED_CONFLICT', error: row.errors.join(' ') }); continue; }
    const current = fleetById.get(row.trainId);
    if (!current || !row.mappedTrain || !currentValuesMatchPreview(current, row)) { results.push({ recordId: row.trainId, category: 'FLEET', status: 'SKIPPED_CONFLICT', error: 'Fleet changed after preview or the train record is missing.' }); continue; }
    if (row.status === 'UNCHANGED') { results.push({ recordId: row.trainId, category: 'FLEET', status: 'UNCHANGED' }); continue; }
    if (!row.proposedValues) { results.push({ recordId: row.trainId, category: 'FLEET', status: 'SKIPPED_INVALID', error: 'Validated fleet proposal is missing.' }); continue; }
    const updated = { ...current, ...row.proposedValues, updatedAt: input.importedAt ?? new Date().toISOString() };
    fleet = fleet.map((train) => train.trainId === row.trainId ? updated : train);
    results.push({ recordId: row.trainId, category: 'FLEET', status: 'SUCCESS' });
  }
  const maintenanceEvents = [...input.existingEvents];
  for (const row of input.preview.maintenanceRows) {
    if (row.status === 'DUPLICATE') { results.push({ recordId: row.eventId, category: 'MAINTENANCE', status: 'DUPLICATE', error: row.errors.join(' ') }); continue; }
    if (row.status === 'INVALID' || !row.event) { results.push({ recordId: row.eventId, category: 'MAINTENANCE', status: 'SKIPPED_INVALID', error: row.errors.join(' ') }); continue; }
    if (eventIds.has(row.eventId)) { results.push({ recordId: row.eventId, category: 'MAINTENANCE', status: 'DUPLICATE', error: 'Event already exists; it was not overwritten.' }); continue; }
    eventIds.add(row.eventId);
    maintenanceEvents.push(toDepotEventRecord(row.event, input.importedAt ?? new Date().toISOString(), 'LOCAL_DEMO'));
    results.push({ recordId: row.eventId, category: 'MAINTENANCE', status: 'SUCCESS' });
  }
  return { fleet, maintenanceEvents, results };
}

export function toDepotEventRecord(event: MaintenanceHistoryEvent, importedAt: string, importedBy: string): DepotMaintenanceEventRecord {
  return {
    eventId: event.eventId, depotId: event.depotId, trainsetId: event.trainsetId, category: event.maintenanceType,
    description: event.findingOrDescription, scheduledAt: event.inspectionDate, actualStartAt: event.maintenanceStartDate,
    completedAt: event.maintenanceCompletionDate, status: event.inspectionResult, nextInspectionAt: event.nextDueDate,
    sourceReference: event.sourceReference, provenance: 'SYNTHETIC_DEMO', verificationStatus: 'UNVERIFIED',
    inspectionDate: event.inspectionDate, maintenanceType: event.maintenanceType, odometerKm: event.odometerKm,
    inspectionResult: event.inspectionResult, findingOrDescription: event.findingOrDescription, actionTaken: event.actionTaken,
    declaredDataProvenance: event.dataProvenance, validationStatus: event.validationStatus, importedAt, importedBy,
    sourceDepotId: event.sourceDepotId, sourceMaintenanceType: event.sourceMaintenanceType,
    sourceInspectionResult: event.sourceInspectionResult, sourceValidationStatus: event.sourceValidationStatus,
  };
}

export function saveSyntheticDemoImportSnapshot(snapshot: SyntheticDemoImportSnapshot, storage: SyntheticDemoStorage = localStorage): void {
  storage.setItem(`${STORAGE_KEY_PREFIX}:${snapshot.configuredDepotId}`, JSON.stringify(snapshot));
}

export function loadSyntheticDemoImportSnapshot(depotId: string, storage: SyntheticDemoStorage = localStorage): SyntheticDemoImportSnapshot | null {
  try {
    const encoded = storage.getItem(`${STORAGE_KEY_PREFIX}:${depotId}`);
    if (!encoded) return null;
    const value: unknown = JSON.parse(encoded);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const snapshot = value as Partial<SyntheticDemoImportSnapshot>;
    if (snapshot.version !== 1 || snapshot.configuredDepotId !== depotId || !Array.isArray(snapshot.fleet) || !Array.isArray(snapshot.maintenanceEvents)) return null;
    return snapshot as SyntheticDemoImportSnapshot;
  } catch { return null; }
}

function stableRecordValue(value: unknown, root = false): unknown {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map((entry) => stableRecordValue(entry));
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !root || key !== 'updatedAt')
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, stableRecordValue(entry)]));
  }
  return value;
}

export function currentValuesMatchPreview(current: TrainSet, row: SyntheticDemoFleetRow): boolean {
  // `updatedAt` is a record-write timestamp, not a fleet value. It can change during local
  // snapshot hydration/reconstitution without changing the reviewed train. Compare every
  // stable field (including eligibility and restriction fields) while ignoring key order and
  // absent-vs-null optional values. Any substantive fleet field change still conflicts.
  return Boolean(row.mappedTrain && row.expectedSnapshot)
    && JSON.stringify(stableRecordValue(current, true)) === JSON.stringify(stableRecordValue(row.expectedSnapshot, true));
}

export function isDemoDepotMapped(depotId: string, config: DepotConfig): boolean { return depotId === config.id; }
