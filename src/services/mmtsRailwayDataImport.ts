import { parseCsvTable } from './historicalDemandPipeline';
import { validateMmtsScope } from '../types/geographicProvenance';
import type { GeographicProvenance, RailwaySystem } from '../types/geographicProvenance';
import type {
  MmtsDatasetKind,
  MmtsDeclaredVerificationStatus,
  MmtsImportPreview,
  MmtsMaintenanceEvent,
  MmtsPassengerMeasure,
  MmtsPassengerObservation,
  MmtsRouteSection,
  MmtsScheduledStop,
  MmtsStation,
  MmtsDepot,
  MmtsTrainset,
  MmtsValidatedCsvRow,
  MmtsValidatedRecord,
} from '../types/mmtsRailwayData';

export const MMTS_CSV_HEADERS: Record<MmtsDatasetKind, readonly string[]> = {
  stations: ['source_system', 'source_snapshot_id', 'source_station_id', 'station_name', 'latitude', 'longitude', 'operational_status', 'valid_from', 'valid_to', 'source_reference', 'verification_status'],
  routes_sections: ['source_system', 'source_snapshot_id', 'route_id', 'section_id', 'origin_station_id', 'destination_station_id', 'station_sequence', 'direction_id', 'track_sharing_information', 'distance_km', 'source_reference', 'verification_status'],
  depots: ['source_system', 'source_snapshot_id', 'depot_id', 'depot_name', 'location', 'stabling_capacity', 'facilities', 'source_reference', 'verification_status'],
  trainsets: ['source_system', 'source_snapshot_id', 'trainset_id', 'depot_id', 'rake_formation', 'coach_count', 'capacity_value', 'capacity_measure', 'capacity_source_reference', 'fitness_status', 'maintenance_status', 'operational_availability', 'source_reference', 'verification_status'],
  services_timetable: ['source_system', 'source_snapshot_id', 'service_id', 'service_date', 'route_or_section_id', 'direction_id', 'stop_sequence', 'station_id', 'planned_arrival_local', 'planned_departure_local', 'time_zone', 'trainset_id', 'source_reference', 'verification_status'],
  maintenance_events: ['source_system', 'source_snapshot_id', 'event_id', 'trainset_id', 'event_type', 'recorded_at', 'due_at', 'completed_at', 'status', 'mileage_km', 'source_reference', 'verification_status'],
  passenger_observations: ['source_system', 'source_snapshot_id', 'record_id', 'measure', 'station_id', 'origin_station_id', 'destination_station_id', 'route_or_section_id', 'direction_id', 'trainset_id', 'interval_start_local', 'interval_end_local', 'time_zone', 'passenger_count', 'missingness_status', 'source_reference', 'verification_status'],
};

export interface MmtsReferenceIndex {
  sourceSnapshotId?: string;
  stationIds?: ReadonlySet<string>;
  routeOrSectionIds?: ReadonlySet<string>;
  trainsetIds?: ReadonlySet<string>;
  depotIds?: ReadonlySet<string>;
}

export interface MmtsImportOptions {
  datasetKind: MmtsDatasetKind;
  fileName: string;
  receivedAt?: string;
  references?: MmtsReferenceIndex;
}

const MEASURES: ReadonlySet<string> = new Set(['STATION_ENTRIES', 'STATION_EXITS', 'OD_JOURNEY', 'SEGMENT_LOAD', 'TRAIN_ONBOARD_LOAD']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_DATE_TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
const ZONED_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** CSV is parsed and validated for review only. It never persists, imports, or promotes provenance. */
export async function previewMmtsCsv(csvText: string, options: MmtsImportOptions): Promise<MmtsImportPreview> {
  const digest = await sha256(csvText);
  let table;
  try {
    table = parseCsvTable(csvText);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CSV parsing failed.';
    return makePreview(options, digest, [], [], [message]);
  }
  const required = [...MMTS_CSV_HEADERS[options.datasetKind]];
  const headerSet = new Set(table.headers);
  const missingHeaders = required.filter((header) => !headerSet.has(header));
  const unexpectedHeaders = table.headers.filter((header) => !required.includes(header));
  const rows: MmtsValidatedCsvRow[] = table.rows.map((values, index) => {
    const raw: Record<string, string> = Object.fromEntries(required.map((header) => [header, '']));
    table.headers.forEach((header, column) => { raw[header] = (values[column] ?? '').trim(); });
    const issues: MmtsValidatedCsvRow['issues'] = [];
    if (values.length !== table.headers.length) issues.push(issue('COLUMN_COUNT_MISMATCH', 'ERROR', `Row has ${values.length} columns; header has ${table.headers.length}.`));
    if (missingHeaders.length) issues.push(issue('MISSING_HEADERS', 'ERROR', `Required headers missing: ${missingHeaders.join(', ')}.`));
    validateSourceAndProvenance(raw, issues);
    validateDatasetRow(options.datasetKind, raw, issues, options.references);
    return { rowNumber: index + 2, status: statusFor(issues), raw, issues };
  });
  markDuplicateRows(options.datasetKind, rows);
  return makePreview(options, digest, rows, missingHeaders, [], unexpectedHeaders);
}

function validateSourceAndProvenance(row: Record<string, string>, issues: MmtsValidatedCsvRow['issues']): void {
  const system = row.source_system;
  if (!system) issues.push(issue('SOURCE_SYSTEM_MISSING', 'ERROR', 'source_system is required.'));
  else {
    const known: string = system === 'HYDERABAD_MMTS' || system === 'HMRL' || system === 'BMRCL' || system === 'MTA_NYC_SUBWAY' || system.startsWith('SYNTHETIC')
      ? system
      : 'UNKNOWN';
    const geography: GeographicProvenance['geography'] = known === 'HYDERABAD_MMTS' || known === 'HMRL' ? 'HYDERABAD'
      : known === 'BMRCL' ? 'BENGALURU' : known === 'MTA_NYC_SUBWAY' ? 'NEW_YORK' : 'UNKNOWN';
    const transportSystem: RailwaySystem = known === 'SYNTHETIC_DEMO' || known === 'SYNTHETIC' ? 'SYNTHETIC_SCENARIO'
      : known === 'HYDERABAD_MMTS' || known === 'HMRL' || known === 'BMRCL' || known === 'MTA_NYC_SUBWAY' ? known : 'UNKNOWN';
    const provenance = validateMmtsScope({
      datasetId: row.source_snapshot_id || 'unidentified-upload',
      geography,
      transportSystem,
      origin: known.startsWith('SYNTHETIC') ? 'SYNTHETIC' : 'IMPORTED',
      verification: row.verification_status === 'VERIFIED' ? 'VERIFIED' : 'UNVERIFIED',
      useScope: known === 'HYDERABAD_MMTS' ? 'MMTS_RESEARCH' : known === 'HMRL' ? 'HMRL_NETWORK_ONLY' : known.startsWith('SYNTHETIC') ? 'DEMONSTRATION_ONLY' : 'EXTERNAL_RESEARCH',
      sourceReference: row.source_reference || null,
      sourceSha256: null,
    });
    for (const problem of provenance.issues) {
      if (problem.code === 'MMTS_SYSTEM_REQUIRED' || problem.code === 'MMTS_GEOGRAPHY_REQUIRED') {
        issues.push(issue('SOURCE_SYSTEM_MISMATCH', 'ERROR', problem.message));
      }
    }
  }
  if (!row.source_snapshot_id) issues.push(issue('SNAPSHOT_MISSING', 'REVIEW', 'Source snapshot or extraction identifier is not recorded.'));
  if (!row.source_reference) issues.push(issue('SOURCE_REFERENCE_MISSING', 'REVIEW', 'Publisher/source reference is not recorded.'));
  const declared = row.verification_status;
  if (!declared) issues.push(issue('VERIFICATION_NOT_DECLARED', 'REVIEW', 'Verification status is missing; the preview remains unverified.'));
  else if (declared !== 'VERIFIED' && declared !== 'UNVERIFIED') issues.push(issue('VERIFICATION_STATUS_INVALID', 'ERROR', 'verification_status must be VERIFIED or UNVERIFIED.'));
  // Structural validity is independent from source trust. Declared verification is retained as
  // an untrusted assertion in the preview and the UI states that it was not independently checked.
}

function validateDatasetRow(kind: MmtsDatasetKind, row: Record<string, string>, issues: MmtsValidatedCsvRow['issues'], refs?: MmtsReferenceIndex): void {
  switch (kind) {
    case 'stations': {
      required(row, 'source_station_id', issues); required(row, 'station_name', issues);
      const lat = optionalNumber(row.latitude, 'latitude', issues); const lon = optionalNumber(row.longitude, 'longitude', issues);
      if ((lat === null) !== (lon === null)) issues.push(issue('COORDINATE_PAIR_INCOMPLETE', 'ERROR', 'Latitude and longitude must both be supplied or both be blank.'));
      if (lat !== null && (lat < -90 || lat > 90)) issues.push(issue('LATITUDE_RANGE', 'ERROR', 'Latitude must be between -90 and 90.'));
      if (lon !== null && (lon < -180 || lon > 180)) issues.push(issue('LONGITUDE_RANGE', 'ERROR', 'Longitude must be between -180 and 180.'));
      dateRange(row.valid_from, row.valid_to, issues);
      break;
    }
    case 'routes_sections': {
      required(row, 'route_id', issues); required(row, 'section_id', issues); required(row, 'origin_station_id', issues); required(row, 'destination_station_id', issues); required(row, 'direction_id', issues);
      const sequence = row.station_sequence.split('>').map((part) => part.trim()).filter(Boolean);
      if (sequence.length < 2) issues.push(issue('STATION_SEQUENCE_INVALID', 'ERROR', 'station_sequence must contain at least an origin and destination separated by >.'));
      if (sequence.length >= 2 && (sequence[0] !== row.origin_station_id || sequence[sequence.length - 1] !== row.destination_station_id)) issues.push(issue('SECTION_ENDPOINT_MISMATCH', 'ERROR', 'The ordered station sequence endpoints must match origin_station_id and destination_station_id.'));
      if (new Set(sequence).size !== sequence.length) issues.push(issue('STATION_SEQUENCE_DUPLICATE', 'ERROR', 'The ordered station sequence contains a repeated station identifier.'));
      optionalNumber(row.distance_km, 'distance_km', issues, 0);
      for (const stationId of sequence) checkReference(stationId, refs?.stationIds, 'station', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id);
      break;
    }
    case 'depots': {
      required(row, 'depot_id', issues); required(row, 'depot_name', issues); optionalNumber(row.stabling_capacity, 'stabling_capacity', issues, 0, true);
      break;
    }
    case 'trainsets': {
      required(row, 'trainset_id', issues); required(row, 'depot_id', issues); checkReference(row.depot_id, refs?.depotIds, 'depot', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id);
      optionalNumber(row.coach_count, 'coach_count', issues, 1, true); optionalNumber(row.capacity_value, 'capacity_value', issues, 0);
      if (row.capacity_value && !row.capacity_measure) issues.push(issue('CAPACITY_MEASURE_MISSING', 'REVIEW', 'Capacity has no declared measure; do not infer capacity semantics from coach count.'));
      if (row.capacity_value && !row.capacity_source_reference) issues.push(issue('CAPACITY_PROVENANCE_MISSING', 'REVIEW', 'Capacity source reference is missing.'));
      break;
    }
    case 'services_timetable': {
      required(row, 'service_id', issues); validDate(row.service_date, 'service_date', issues); required(row, 'route_or_section_id', issues); required(row, 'direction_id', issues); required(row, 'station_id', issues);
      const sequence = optionalNumber(row.stop_sequence, 'stop_sequence', issues, 1, true);
      if (sequence !== null && sequence < 1) issues.push(issue('STOP_SEQUENCE_RANGE', 'ERROR', 'stop_sequence must be a positive integer.'));
      checkReference(row.route_or_section_id, refs?.routeOrSectionIds, 'route/section', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id); checkReference(row.station_id, refs?.stationIds, 'station', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id); checkReference(row.trainset_id, refs?.trainsetIds, 'trainset', issues, true, refs?.sourceSnapshotId, row.source_snapshot_id);
      if (!validTimeZone(row.time_zone)) issues.push(issue('TIMEZONE_INVALID', 'ERROR', 'time_zone must be a recognized IANA timezone.'));
      validateLocalDateTime(row.planned_arrival_local, 'planned_arrival_local', row.time_zone, issues); validateLocalDateTime(row.planned_departure_local, 'planned_departure_local', row.time_zone, issues);
      if (row.planned_arrival_local && row.planned_departure_local && localClock(row.planned_departure_local)! < localClock(row.planned_arrival_local)!) issues.push(issue('ARRIVAL_DEPARTURE_ORDER', 'REVIEW', 'Departure clock time precedes arrival; overnight service semantics need review.'));
      break;
    }
    case 'maintenance_events': {
      required(row, 'event_id', issues); required(row, 'trainset_id', issues); required(row, 'event_type', issues); required(row, 'status', issues); checkReference(row.trainset_id, refs?.trainsetIds, 'trainset', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id);
      const recorded = parseZonedInstant(row.recorded_at); const due = parseZonedInstant(row.due_at); const completed = parseZonedInstant(row.completed_at);
      if (!recorded) issues.push(issue(row.recorded_at ? 'RECORDED_DATE_INVALID' : 'RECORDED_DATE_MISSING', 'ERROR', 'recorded_at must be an ISO-8601 timestamp with timezone.'));
      if (row.due_at && !due) issues.push(issue('DUE_DATE_INVALID', 'ERROR', 'due_at must be an ISO-8601 timestamp with timezone.'));
      if (row.completed_at && !completed) issues.push(issue('COMPLETION_DATE_INVALID', 'ERROR', 'completed_at must be an ISO-8601 timestamp with timezone.'));
      if (recorded && due && due < recorded) issues.push(issue('DUE_BEFORE_RECORDED', 'REVIEW', 'Due date precedes the recorded event date; verify source semantics.'));
      if (recorded && completed && completed < recorded) issues.push(issue('COMPLETED_BEFORE_RECORDED', 'ERROR', 'Completion date precedes the recorded event date.'));
      optionalNumber(row.mileage_km, 'mileage_km', issues, 0);
      break;
    }
    case 'passenger_observations': {
      required(row, 'record_id', issues); required(row, 'measure', issues); required(row, 'missingness_status', issues);
      if (row.measure && !MEASURES.has(row.measure as MmtsPassengerMeasure)) issues.push(issue('MEASURE_INVALID', 'ERROR', 'measure must be one of STATION_ENTRIES, STATION_EXITS, OD_JOURNEY, SEGMENT_LOAD, TRAIN_ONBOARD_LOAD.'));
      const measure = row.measure as MmtsPassengerMeasure;
      if (measure === 'STATION_ENTRIES' || measure === 'STATION_EXITS') { required(row, 'station_id', issues); checkReference(row.station_id, refs?.stationIds, 'station', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id); }
      if (measure === 'OD_JOURNEY') { required(row, 'origin_station_id', issues); required(row, 'destination_station_id', issues); checkReference(row.origin_station_id, refs?.stationIds, 'origin station', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id); checkReference(row.destination_station_id, refs?.stationIds, 'destination station', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id); }
      if (measure === 'SEGMENT_LOAD') { required(row, 'route_or_section_id', issues); required(row, 'direction_id', issues); checkReference(row.route_or_section_id, refs?.routeOrSectionIds, 'route/section', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id); }
      if (measure === 'TRAIN_ONBOARD_LOAD') { required(row, 'trainset_id', issues); checkReference(row.trainset_id, refs?.trainsetIds, 'trainset', issues, false, refs?.sourceSnapshotId, row.source_snapshot_id); }
      if (!validTimeZone(row.time_zone)) issues.push(issue('TIMEZONE_INVALID', 'ERROR', 'time_zone must be a recognized IANA timezone.'));
      const start = validateLocalDateTime(row.interval_start_local, 'interval_start_local', row.time_zone, issues); const end = validateLocalDateTime(row.interval_end_local, 'interval_end_local', row.time_zone, issues);
      if (start && end && end <= start) issues.push(issue('INTERVAL_ORDER_INVALID', 'ERROR', 'interval_end_local must be later than interval_start_local.'));
      const count = optionalNumber(row.passenger_count, 'passenger_count', issues, 0);
      if (count === null && row.missingness_status.toUpperCase() === 'OBSERVED') issues.push(issue('OBSERVED_COUNT_MISSING', 'ERROR', 'An OBSERVED record must contain passenger_count; missing is not zero.'));
      if (count !== null && row.missingness_status.toUpperCase() !== 'OBSERVED') issues.push(issue('COUNT_MISSINGNESS_CONFLICT', 'REVIEW', 'A count is present while missingness_status is not OBSERVED.'));
      break;
    }
  }
}

function markDuplicateRows(kind: MmtsDatasetKind, rows: MmtsValidatedCsvRow[]): void {
  const keys = new Map<string, MmtsValidatedCsvRow[]>();
  for (const row of rows) {
    const r = row.raw;
    const key = kind === 'stations' ? r.source_station_id : kind === 'routes_sections' ? `${r.route_id ?? ''}|${r.section_id ?? ''}|${r.direction_id ?? ''}` : kind === 'depots' ? r.depot_id : kind === 'trainsets' ? r.trainset_id : kind === 'services_timetable' ? `${r.service_date ?? ''}|${r.service_id ?? ''}|${r.direction_id ?? ''}|${r.stop_sequence ?? ''}` : kind === 'maintenance_events' ? r.event_id : r.record_id;
    if (!key || !key.replaceAll('|', '')) continue;
    const existing = keys.get(key) ?? []; existing.push(row); keys.set(key, existing);
  }
  for (const duplicates of keys.values()) if (duplicates.length > 1) for (const row of duplicates) row.issues.push(issue('DUPLICATE_RECORD', 'ERROR', `Duplicate identifier/key appears in rows ${duplicates.map((item) => item.rowNumber).join(', ')}.`));
  for (const row of rows) row.status = statusFor(row.issues);
}

function makePreview(options: MmtsImportOptions, digest: string, rows: MmtsValidatedCsvRow[], missingHeaders: string[], parseErrors: string[], unexpectedHeaders: string[] = []): MmtsImportPreview {
  if (parseErrors.length) rows = [{ rowNumber: 0, status: 'INVALID', raw: {}, issues: parseErrors.map((message) => issue('CSV_PARSE_ERROR', 'ERROR', message)) }];
  const validRows = rows.filter((row) => row.status === 'VALID').length;
  const invalidRows = rows.filter((row) => row.status === 'INVALID').length;
  const needsReviewRows = rows.filter((row) => row.status === 'NEEDS_REVIEW').length;
  const headerErrors = missingHeaders.length > 0;
  const status = invalidRows || headerErrors ? 'INVALID' : needsReviewRows || unexpectedHeaders.length || rows.length === 0 ? 'NEEDS_REVIEW' : 'VALID';
  const distinct = (key: string) => [...new Set(rows.map((row) => row.raw[key]).filter(Boolean))].sort();
  const receivedAt = options.receivedAt ?? new Date().toISOString();
  const validatedRecords = rows.filter((row) => row.status === 'VALID').map((row) => toValidatedRecord(options.datasetKind, row.raw, options.fileName, digest, receivedAt));
  return {
    datasetKind: options.datasetKind,
    fileName: options.fileName,
    status,
    totalRows: rows.filter((row) => row.rowNumber > 0).length,
    validRows,
    invalidRows: Math.max(invalidRows, headerErrors ? rows.length : 0),
    needsReviewRows,
    missingHeaders,
    unexpectedHeaders,
    rows,
    validatedRecords,
    rejectedReportCsv: rowsToCsv(rows.filter((row) => row.status !== 'VALID')),
    persisted: false,
    contentSha256: digest,
    provenance: {
      sourceSystem: distinct('source_system').length === 1 ? distinct('source_system')[0] : null,
      sourceSnapshotIds: distinct('source_snapshot_id'),
      sourceReferences: distinct('source_reference'),
      declaredVerificationStatuses: distinct('verification_status'),
      receivedAt,
      effectiveVerificationStatus: 'UNVERIFIED',
    },
  };
}

function toValidatedRecord(kind: MmtsDatasetKind, raw: Record<string, string>, fileName: string, digest: string, receivedAt: string): MmtsValidatedRecord {
  const provenance = {
    sourceSystem: 'HYDERABAD_MMTS' as const,
    sourceSnapshotId: raw.source_snapshot_id,
    sourceReference: raw.source_reference,
    sourceFileName: fileName,
    contentSha256: digest,
    receivedAt,
    declaredVerificationStatus: declaredVerification(raw.verification_status),
    verificationStatus: 'UNVERIFIED' as const,
  };
  switch (kind) {
    case 'stations': {
      const value: MmtsStation = { stationId: raw.source_station_id, name: raw.station_name, latitude: num(raw.latitude), longitude: num(raw.longitude), operationalStatus: raw.operational_status || null, validFrom: raw.valid_from || null, validTo: raw.valid_to || null, provenance };
      return { kind, value };
    }
    case 'routes_sections': {
      const value: MmtsRouteSection = { routeId: raw.route_id, sectionId: raw.section_id, originStationId: raw.origin_station_id, destinationStationId: raw.destination_station_id, orderedStationIds: raw.station_sequence.split('>').map((id) => id.trim()), directionId: raw.direction_id, trackSharingInformation: raw.track_sharing_information || null, distanceKm: num(raw.distance_km), provenance };
      return { kind, value };
    }
    case 'depots': {
      const value: MmtsDepot = { depotId: raw.depot_id, name: raw.depot_name, location: raw.location || null, stablingCapacity: num(raw.stabling_capacity), facilities: raw.facilities ? raw.facilities.split('|').map((item) => item.trim()).filter(Boolean) : [], provenance };
      return { kind, value };
    }
    case 'trainsets': {
      const value: MmtsTrainset = { trainsetId: raw.trainset_id, depotId: raw.depot_id, rakeFormation: raw.rake_formation || null, coachCount: num(raw.coach_count), capacityValue: num(raw.capacity_value), capacityMeasure: raw.capacity_measure || null, fitnessStatus: raw.fitness_status || null, maintenanceStatus: raw.maintenance_status || null, operationalAvailability: raw.operational_availability || null, provenance };
      return { kind, value };
    }
    case 'services_timetable': {
      const value: MmtsScheduledStop = { serviceId: raw.service_id, serviceDate: raw.service_date, routeOrSectionId: raw.route_or_section_id, directionId: raw.direction_id, stopSequence: Number(raw.stop_sequence), stationId: raw.station_id, plannedArrivalLocal: raw.planned_arrival_local || null, plannedDepartureLocal: raw.planned_departure_local || null, timeZone: raw.time_zone, trainsetId: raw.trainset_id || null, provenance };
      return { kind, value };
    }
    case 'maintenance_events': {
      const value: MmtsMaintenanceEvent = { eventId: raw.event_id, trainsetId: raw.trainset_id, eventType: raw.event_type, recordedAt: raw.recorded_at, dueAt: raw.due_at || null, completedAt: raw.completed_at || null, status: raw.status, mileageKm: num(raw.mileage_km), provenance };
      return { kind, value };
    }
    case 'passenger_observations': {
      const measure = isPassengerMeasure(raw.measure) ? raw.measure : 'STATION_ENTRIES';
      const value: MmtsPassengerObservation = { observationId: raw.record_id, measure, originStationId: raw.origin_station_id || null, destinationStationId: raw.destination_station_id || null, stationId: raw.station_id || null, routeOrSectionId: raw.route_or_section_id || null, directionId: raw.direction_id || null, trainsetId: raw.trainset_id || null, intervalStartLocal: raw.interval_start_local, intervalEndLocal: raw.interval_end_local, timeZone: raw.time_zone, passengerCount: num(raw.passenger_count), missingnessStatus: raw.missingness_status, provenance };
      return { kind, value };
    }
  }
}

function rowsToCsv(rows: MmtsValidatedCsvRow[]): string {
  const header = ['row_number', 'status', 'issue_codes', 'issues', 'raw_json'];
  const records = rows.map((row) => [String(row.rowNumber), row.status, row.issues.map((i) => i.code).join('|'), row.issues.map((i) => i.message).join(' | '), JSON.stringify(row.raw)]);
  return [header, ...records].map((record) => record.map(csvCell).join(',')).join('\r\n');
}
function csvCell(value: string): string { return `"${value.replaceAll('"', '""')}"`; }
function issue(code: string, severity: 'ERROR' | 'REVIEW', message: string) { return { code, severity, message }; }
function statusFor(issues: MmtsValidatedCsvRow['issues']): MmtsValidatedCsvRow['status'] { return issues.some((i) => i.severity === 'ERROR') ? 'INVALID' : issues.length ? 'NEEDS_REVIEW' : 'VALID'; }
function required(row: Record<string, string>, key: string, issues: MmtsValidatedCsvRow['issues']): void { if (!row[key]) issues.push(issue('REQUIRED_VALUE_MISSING', 'ERROR', `${key} is required.`)); }
function optionalNumber(raw: string, key: string, issues: MmtsValidatedCsvRow['issues'], min = Number.NEGATIVE_INFINITY, integer = false): number | null {
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || (integer && !Number.isInteger(value))) { issues.push(issue('NUMBER_INVALID', 'ERROR', `${key} must be ${integer ? 'an integer' : 'numeric'} and at least ${min}.`)); return null; }
  return value;
}
function num(raw: string): number | null { return raw ? Number(raw) : null; }
function isPassengerMeasure(value: string): value is MmtsPassengerMeasure { return MEASURES.has(value); }
function declaredVerification(value: string): MmtsDeclaredVerificationStatus | null {
  if (value === 'VERIFIED') return 'VERIFIED';
  if (value === 'UNVERIFIED') return 'UNVERIFIED';
  return null;
}
function validDate(value: string, key: string, issues: MmtsValidatedCsvRow['issues']): boolean {
  if (!ISO_DATE.test(value)) { issues.push(issue('DATE_INVALID', 'ERROR', `${key} must use YYYY-MM-DD.`)); return false; }
  const [year, month, day] = value.split('-').map(Number); const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) { issues.push(issue('DATE_INVALID', 'ERROR', `${key} is not a calendar date.`)); return false; }
  return true;
}
function dateRange(from: string, to: string, issues: MmtsValidatedCsvRow['issues']): void {
  if (from && !validDate(from, 'valid_from', issues)) return;
  if (to && !validDate(to, 'valid_to', issues)) return;
  if (from && to && to < from) issues.push(issue('DATE_RANGE_INVALID', 'ERROR', 'valid_to precedes valid_from.'));
}
function validTimeZone(value: string): boolean { if (!value) return false; try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; } }
function validateLocalDateTime(value: string, key: string, timeZone: string, issues: MmtsValidatedCsvRow['issues']): number | null {
  if (!value) return null;
  const match = LOCAL_DATE_TIME.exec(value);
  if (!match || !validDate(match[1], key, issues)) { issues.push(issue('LOCAL_TIMESTAMP_INVALID', 'ERROR', `${key} must use a local YYYY-MM-DD HH:mm[:ss] value.`)); return null; }
  const hour = Number(match[2]), minute = Number(match[3]), second = Number(match[4] ?? 0);
  if (hour > 23 || minute > 59 || second > 59) { issues.push(issue('LOCAL_TIMESTAMP_INVALID', 'ERROR', `${key} contains an invalid clock time.`)); return null; }
  const [year, month, day] = match[1].split('-').map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!validTimeZone(timeZone)) return wallClock;
  const candidateCount = localTimeCandidateCount(wallClock, timeZone);
  if (candidateCount === 0) issues.push(issue('LOCAL_TIME_NONEXISTENT', 'ERROR', `${key} falls in a nonexistent local clock interval for ${timeZone}.`));
  else if (candidateCount > 1) issues.push(issue('LOCAL_TIME_AMBIGUOUS', 'REVIEW', `${key} is repeated in ${timeZone}; the source must disambiguate the DST occurrence.`));
  return wallClock;
}
function localClock(value: string): number | null { const match = LOCAL_DATE_TIME.exec(value); return match ? (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0)) : null; }
function parseZonedInstant(value: string): number | null { if (!value) return null; if (!ZONED_INSTANT.test(value)) return null; const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; }
function localTimeCandidateCount(wallClock: number, timeZone: string): number {
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const probe = wallClock + hours * 3_600_000;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(probe);
    const p = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const displayedAsUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
    offsets.add(displayedAsUtc - probe);
  }
  let count = 0;
  for (const offset of offsets) {
    const candidate = wallClock - offset;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(candidate);
    const p = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    if (Number(p.year) === new Date(wallClock).getUTCFullYear() && Number(p.month) === new Date(wallClock).getUTCMonth() + 1
      && Number(p.day) === new Date(wallClock).getUTCDate() && Number(p.hour) === new Date(wallClock).getUTCHours()
      && Number(p.minute) === new Date(wallClock).getUTCMinutes() && Number(p.second) === new Date(wallClock).getUTCSeconds()) count += 1;
  }
  return count;
}
function checkReference(value: string, index: ReadonlySet<string> | undefined, label: string, issues: MmtsValidatedCsvRow['issues'], optional = false, referenceSnapshotId?: string, recordSnapshotId?: string): void {
  if (!value && optional) return;
  if (!value) { issues.push(issue('REFERENCE_VALUE_MISSING', 'ERROR', `${label} identifier is required.`)); return; }
  if (!index) { issues.push(issue('REFERENCE_NOT_CHECKED', 'REVIEW', `${label} reference cannot be checked because the corresponding reference dataset was not supplied.`)); return; }
  if (!referenceSnapshotId) { issues.push(issue('REFERENCE_SNAPSHOT_UNKNOWN', 'REVIEW', `${label} identifiers were supplied without a reference snapshot identity.`)); return; }
  if (recordSnapshotId !== referenceSnapshotId) { issues.push(issue('REFERENCE_SNAPSHOT_MISMATCH', 'REVIEW', `${label} reference snapshot ${referenceSnapshotId} does not match record snapshot ${recordSnapshotId || '(missing)'}.`)); return; }
  if (!index.has(value)) issues.push(issue('REFERENCE_NOT_FOUND', 'ERROR', `${label} identifier ${value} was not found in the supplied reference snapshot.`));
}
async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  if (!globalThis.crypto?.subtle) throw new Error('Web Crypto SHA-256 is unavailable in this environment; preview was not completed.');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
