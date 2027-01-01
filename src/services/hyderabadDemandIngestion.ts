import type { HyderabadGtfsNetwork } from '../types/gtfs';
import type {
  DemandColumnMapping,
  DemandIngestionReport,
  HistoricalDemandRecord,
} from '../types';
import type { MetroNetworkGraph } from '../types/metroNetwork';
import type {
  HyderabadDemandColumnMapping,
  HyderabadDemandDatasetMetadata,
  HyderabadDemandDeclaredOrigin,
  HyderabadDemandIngestionReport,
  HyderabadDemandMeasurementType,
  HyderabadDemandRowIssue,
  HyderabadStationMappingEntry,
  HyderabadXgboostCompatibilityPreview,
} from '../types/hyderabadDemand';
import { buildHyderabadMetroNetworkModel } from './hyderabadMetroNetworkModel';
import { ingestHistoricalDemandCsv, parseCsvTable } from './historicalDemandPipeline';

const DATE_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const STATION_MEASURES: HyderabadDemandMeasurementType[] = ['STATION_ENTRIES', 'STATION_EXITS', 'STATION_PASSENGER_COUNT'];

function isValidDate(value: string): boolean {
  const match = DATE_ISO.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3]);
}

function rowValues(row: HistoricalDemandRecord): Record<string, string> {
  return { ...row.rawValues };
}

function sourceColumnMap(measure: HyderabadDemandMeasurementType, mapping: HyderabadDemandColumnMapping): Partial<DemandColumnMapping> {
  if (STATION_MEASURES.includes(measure)) return {
    timestamp: mapping.timestamp,
    date: mapping.date,
    hour: mapping.hour,
    passengerCount: mapping.passengerCount,
    recordId: mapping.recordId,
    stationId: mapping.stationId,
    routeId: mapping.routeId,
  };
  if (measure === 'OD_JOURNEYS') return {
    timestamp: mapping.timestamp,
    date: mapping.date,
    hour: mapping.hour,
    passengerCount: mapping.passengerCount,
    recordId: mapping.recordId,
    stationId: mapping.originStationId,
  };
  return {
    timestamp: mapping.timestamp,
    date: mapping.date,
    hour: mapping.hour,
    passengerCount: mapping.passengerCount,
    recordId: mapping.recordId,
    stationId: mapping.fromStationId,
    routeId: mapping.routeId,
  };
}

function requiredSourceColumns(measure: HyderabadDemandMeasurementType, mapping: HyderabadDemandColumnMapping): string[] {
  const time = mapping.timestamp ? [mapping.timestamp] : [mapping.date ?? '', mapping.hour ?? ''];
  const measureColumn = mapping.measurementType ? [mapping.measurementType] : [];
  if (STATION_MEASURES.includes(measure)) return [...time, mapping.passengerCount, mapping.stationId ?? '', ...measureColumn];
  if (measure === 'OD_JOURNEYS') return [...time, mapping.passengerCount, mapping.originStationId ?? '', mapping.destinationStationId ?? '', ...measureColumn];
  return [...time, mapping.passengerCount, mapping.routeId ?? '', mapping.fromStationId ?? '', mapping.toStationId ?? '', ...measureColumn];
}

function measureIdentityColumns(measure: HyderabadDemandMeasurementType, mapping: HyderabadDemandColumnMapping): string[] {
  const columns: string[] = [];
  if (measure === 'OD_JOURNEYS' && mapping.destinationStationId) columns.push(mapping.destinationStationId);
  if (measure === 'ROUTE_SEGMENT_PASSENGERS' && mapping.toStationId) columns.push(mapping.toStationId);
  return columns;
}

function parseMeasurementType(value: string): HyderabadDemandMeasurementType | null {
  const normalized = value.trim().toUpperCase().replace(/[\s-]+/g, '_');
  const aliases: Record<string, HyderabadDemandMeasurementType> = {
    STATION_ENTRIES: 'STATION_ENTRIES', ENTRIES: 'STATION_ENTRIES', BOARDINGS: 'STATION_ENTRIES',
    STATION_EXITS: 'STATION_EXITS', EXITS: 'STATION_EXITS', ALIGHTINGS: 'STATION_EXITS',
    STATION_PASSENGER_COUNT: 'STATION_PASSENGER_COUNT', STATION_COUNT: 'STATION_PASSENGER_COUNT',
    OD_JOURNEYS: 'OD_JOURNEYS', OD: 'OD_JOURNEYS',
    ROUTE_SEGMENT_PASSENGERS: 'ROUTE_SEGMENT_PASSENGERS', SEGMENT_PASSENGERS: 'ROUTE_SEGMENT_PASSENGERS',
  };
  return aliases[normalized] ?? null;
}

function getRawValue(values: Record<string, string>, column?: string): string | undefined {
  return column ? values[column]?.trim() : undefined;
}

function resolveStationId(
  sourceStationId: string,
  network: HyderabadGtfsNetwork,
  userMappings: HyderabadStationMappingEntry[],
): { stationId: string | null; method: HyderabadStationMappingEntry['mappingMethod'] | null; ambiguous: boolean } {
  const explicit = userMappings.filter((entry) => entry.sourceStationId === sourceStationId);
  const explicitTargets = [...new Set(explicit.map((entry) => entry.canonicalStationId))];
  if (explicitTargets.length > 1) return { stationId: null, method: null, ambiguous: true };
  if (explicitTargets.length === 1) {
    const stationId = explicitTargets[0];
    if (!network.parentStations.some((station) => station.stationId === stationId)) return { stationId: null, method: null, ambiguous: true };
    return { stationId, method: 'USER_CONFIRMED', ambiguous: false };
  }
  if (network.parentStations.some((station) => station.stationId === sourceStationId)) {
    return { stationId: sourceStationId, method: 'EXACT_PARENT_STATION_ID', ambiguous: false };
  }
  const platforms = network.platformStops.filter((platform) => platform.stopId === sourceStationId);
  if (platforms.length === 1 && network.parentStations.some((station) => station.stationId === platforms[0].parentStationId)) {
    return { stationId: platforms[0].parentStationId, method: 'PLATFORM_PARENT_ID', ambiguous: false };
  }
  return { stationId: null, method: null, ambiguous: platforms.length > 1 };
}

function missingIntervals(
  records: HyderabadDemandIngestionReport['acceptedRecords'],
  intervalMinutes: number,
  maxSamples = 500,
): { count: number; samples: string[] } {
  const groups = new Map<string, Set<number>>();
  for (const record of records) {
    let identity: string;
    if (record.measurementType === 'OD_JOURNEYS') identity = JSON.stringify([record.originStationId, record.destinationStationId]);
    else if (record.measurementType === 'ROUTE_SEGMENT_PASSENGERS') identity = JSON.stringify([record.routeId, record.fromStationId, record.toStationId]);
    else identity = JSON.stringify([record.stationId, record.routeId]);
    const group = groups.get(identity) ?? new Set<number>();
    group.add(Date.parse(record.timestampUtc));
    groups.set(identity, group);
  }
  const intervalMs = intervalMinutes * 60_000;
  const samples: string[] = [];
  let count = 0;
  for (const instantsSet of groups.values()) {
    const instants = [...instantsSet].sort((left, right) => left - right);
    for (let current = instants[0] + intervalMs; current < instants.at(-1)!; current += intervalMs) {
      if (instantsSet.has(current)) continue;
      count += 1;
      if (samples.length < maxSamples) samples.push(new Date(current).toISOString());
    }
  }
  return { count, samples };
}

function makeMetadata(
  input: Omit<HyderabadDemandDatasetMetadata, 'datasetId' | 'transportSystem' | 'networkRegistrySystem' | 'geography' | 'measurementType' | 'networkSnapshotReference' | 'importedAt' | 'operatingTimezone' | 'sourceVerificationStatus'> & { importedAt?: string },
  measurementType: HyderabadDemandMeasurementType,
  networkSnapshotReference: string | null,
): HyderabadDemandDatasetMetadata {
  const importedAt = input.importedAt ?? new Date().toISOString();
  const safeFilename = input.sourceFilename.trim() || 'unnamed.csv';
  const datasetId = `hyderabad-demand:${safeFilename}:${importedAt}`;
  return {
    ...input,
    datasetId,
  transportSystem: input.declaredOrigin === 'HYDERABAD_METRO_PROVIDER' ? 'HMRL'
    : input.declaredOrigin === 'SYNTHETIC_DEMONSTRATION' ? 'SYNTHETIC_SCENARIO' : 'UNKNOWN',
    networkRegistrySystem: 'HMRL',
    geography: 'HYDERABAD',
    measurementType,
    networkSnapshotReference,
    sourceFilename: safeFilename,
    importedAt,
    operatingTimezone: 'Asia/Kolkata',
    sourceVerificationStatus: 'UNVERIFIED',
  };
}

function metadataWarnings(metadata: HyderabadDemandDatasetMetadata): string[] {
  const warnings: string[] = [];
  if (!metadata.datasetName.trim()) warnings.push('Dataset name is missing.');
  if (!metadata.provider.trim()) warnings.push('Publisher/provider is missing.');
  if (!metadata.sourceReference.trim()) warnings.push('Original source reference is missing.');
  if (!metadata.measurementDefinition.trim()) warnings.push('Passenger-count measurement definition is missing.');
  if (!metadata.geographicCoverage.trim()) warnings.push('Geographic coverage is missing.');
  if (!metadata.licenseReference.trim() || metadata.licenseStatus !== 'DOCUMENTED') warnings.push('License or reuse permission is not documented by this import.');
  if (!['HYDERABAD_METRO_PROVIDER'].includes(metadata.declaredOrigin)) warnings.push(`Declared source class is ${metadata.declaredOrigin.replaceAll('_', ' ').toLowerCase()}; it is not verified Hyderabad Metro data.`);
  warnings.push('Source provenance is user-supplied and has not been independently verified.');
  return warnings;
}

/** Validates a Hyderabad passenger-demand CSV using the shared historical CSV validator and GTFS model. */
export function ingestHyderabadPassengerDemandCsv(input: {
  csvText: string;
  metadata: Omit<HyderabadDemandDatasetMetadata, 'datasetId' | 'transportSystem' | 'networkRegistrySystem' | 'geography' | 'measurementType' | 'networkSnapshotReference' | 'importedAt' | 'operatingTimezone' | 'sourceVerificationStatus'> & { importedAt?: string };
  measurementType: HyderabadDemandMeasurementType;
  networkSnapshotReference?: string | null;
  columnMapping: HyderabadDemandColumnMapping;
  stationMappings?: HyderabadStationMappingEntry[];
  network: HyderabadGtfsNetwork;
}): HyderabadDemandIngestionReport {
  if (input.network.metadata.agencyId !== 'HMRL') {
    throw new Error('This import workspace is bound to the HMRL GTFS network. Non-HMRL data requires a separately verified compatible network mapping.');
  }
  const metadata = makeMetadata(input.metadata, input.measurementType, input.networkSnapshotReference ?? null);
  const sourceMappings = input.stationMappings ?? [];
  const warnings = metadataWarnings(metadata);
  const validationErrors: string[] = [];
  let sourceTable: ReturnType<typeof parseCsvTable>;
  try {
    sourceTable = parseCsvTable(input.csvText);
  } catch (error) {
    const estimatedRows = Math.max(0, input.csvText.split(/\r\n|\n|\r/).filter((line) => line.trim()).length - 1);
    return {
      metadata,
      qualityStatus: 'INVALID',
      totalRowsRead: estimatedRows,
      acceptedRows: 0, rejectedRows: estimatedRows, duplicateRows: 0, conflictingDuplicateRows: 0, unknownStationRows: 0, missingIntervalCount: 0,
      missingIntervalSamples: [], acceptedRecords: [], rejectedRecords: [], stationMappings: [], warnings,
      validationErrors: [error instanceof Error ? error.message : 'CSV could not be parsed.'],
    };
  }
  const headers = new Set(sourceTable.headers);
  const requiredColumns = requiredSourceColumns(input.measurementType, input.columnMapping);
  if (requiredColumns.some((column) => !column || !headers.has(column))) {
    const missing = [...new Set(requiredColumns.filter((column) => !column || !headers.has(column)))];
    validationErrors.push(`Required source columns are missing or unmapped: ${missing.map((column) => column || '(not mapped)').join(', ')}.`);
    return {
      metadata,
      qualityStatus: 'INVALID',
      totalRowsRead: sourceTable.rows.length,
      acceptedRows: 0,
      rejectedRows: sourceTable.rows.length,
      duplicateRows: 0,
      conflictingDuplicateRows: 0,
      unknownStationRows: 0,
      missingIntervalCount: 0,
      missingIntervalSamples: [],
      acceptedRecords: [],
      rejectedRecords: sourceTable.rows.map((cells, index) => ({
        sourceRow: index + 2,
        code: 'MISSING_REQUIRED_COLUMN',
        message: `Required source columns are missing or unmapped: ${missing.join(', ')}.`,
        rawValues: Object.fromEntries(sourceTable.headers.map((header, columnIndex) => [header, cells[columnIndex] ?? ''])),
      })),
      stationMappings: [],
      warnings,
      validationErrors,
    };
  }
  if (!Number.isInteger(metadata.granularityMinutes) || metadata.granularityMinutes < 1 || metadata.granularityMinutes > 1440) validationErrors.push('Measurement interval must be an integer from 1 through 1440 minutes.');
  if (!isValidDate(metadata.collectionStart) || !isValidDate(metadata.collectionEnd) || metadata.collectionStart > metadata.collectionEnd) validationErrors.push('Collection start/end must be valid ISO dates with start no later than end.');
  if (validationErrors.length) return {
    metadata, qualityStatus: 'INVALID', totalRowsRead: sourceTable.rows.length, acceptedRows: 0, rejectedRows: sourceTable.rows.length, duplicateRows: 0, conflictingDuplicateRows: 0, unknownStationRows: 0,
    missingIntervalCount: 0, missingIntervalSamples: [], acceptedRecords: [], rejectedRecords: sourceTable.rows.map((cells, index) => ({
      sourceRow: index + 2, code: 'INVALID_DATASET_METADATA', message: validationErrors.join(' '),
      rawValues: Object.fromEntries(sourceTable.headers.map((header, columnIndex) => [header, cells[columnIndex] ?? ''])),
    })), stationMappings: [], warnings, validationErrors,
  };

  const baseReport: DemandIngestionReport = ingestHistoricalDemandCsv(input.csvText, {
    columnMapping: sourceColumnMap(input.measurementType, input.columnMapping),
    intervalMinutes: metadata.granularityMinutes,
    sourceTimeZoneOffsetMinutes: 330,
    rejectAmbiguousDateFormats: true,
    sourceName: metadata.datasetName,
    duplicateIdentityColumns: measureIdentityColumns(input.measurementType, input.columnMapping),
  });
  warnings.push(...baseReport.warnings);
  const networkModel: MetroNetworkGraph = buildHyderabadMetroNetworkModel(input.network);
  const parentStationIds = new Set(networkModel.stations.map((station) => station.stationId));
  const routes = new Map(networkModel.corridors.map((corridor) => [corridor.routeId, corridor]));
  const connections = networkModel.connections;
  const stationMappingOutput = new Map<string, HyderabadStationMappingEntry>();
  const rejectedRecords: HyderabadDemandRowIssue[] = baseReport.rejectedRecords.map((row) => ({
    sourceRow: row.row,
    code: row.issues.map((issue) => issue.code).join(', ') || 'INVALID_ROW',
    message: row.issues.map((issue) => issue.message).join(' '),
    rawValues: { ...row.values },
  }));
  let conflictingDuplicateRows = 0;
  const acceptedBySourceRow = new Map(baseReport.acceptedRecords.map((record) => [record.sourceRow, record]));
  for (const duplicate of baseReport.duplicateDetails) {
    const original = acceptedBySourceRow.get(duplicate.duplicateOfRow);
    const duplicateCount = Number(duplicate.values[input.columnMapping.passengerCount]);
    const conflict = Boolean(original && Number.isFinite(duplicateCount) && duplicateCount !== original.passengerCount);
    if (conflict) conflictingDuplicateRows += 1;
    rejectedRecords.push({
      sourceRow: duplicate.row,
      code: conflict ? 'CONFLICTING_DUPLICATE_OBSERVATION' : 'DUPLICATE_OBSERVATION',
      message: conflict
        ? `Observation conflicts with source row ${duplicate.duplicateOfRow}: the same series and time has a different passenger count.`
        : `Duplicate observation matches source row ${duplicate.duplicateOfRow}.`,
      rawValues: { ...duplicate.values },
    });
  }
  let unknownStationRows = 0;
  const unknownSourceRows = new Set<number>();
  const acceptedRecords: HyderabadDemandIngestionReport['acceptedRecords'] = [];
  const mapSourceId = (sourceStationId: string, row: HistoricalDemandRecord): string | null => {
    const result = resolveStationId(sourceStationId, input.network, sourceMappings);
    if (!result.stationId || !result.method) {
      const mappingRows = sourceMappings.filter((entry) => entry.sourceStationId === sourceStationId);
      const ambiguous = result.ambiguous || new Set(mappingRows.map((entry) => entry.canonicalStationId)).size > 1;
      rejectedRecords.push({
        sourceRow: row.sourceRow,
        code: ambiguous ? 'AMBIGUOUS_STATION_MAPPING' : 'UNKNOWN_STATION_IDENTIFIER',
        message: ambiguous ? `Source station ID ${sourceStationId} maps to more than one canonical station.` : `Source station ID ${sourceStationId || '(blank)'} has no exact GTFS identifier or explicit mapping.`,
        rawValues: rowValues(row),
      });
      unknownSourceRows.add(row.sourceRow);
      return null;
    }
    if (!parentStationIds.has(result.stationId)) {
      rejectedRecords.push({ sourceRow: row.sourceRow, code: 'UNKNOWN_CANONICAL_STATION', message: `Mapping target ${result.stationId} is not a validated GTFS parent station.`, rawValues: rowValues(row) });
      unknownSourceRows.add(row.sourceRow);
      return null;
    }
    const entry: HyderabadStationMappingEntry = {
      sourceStationId,
      canonicalStationId: result.stationId,
      mappingMethod: result.method,
      sourceReference: sourceMappings.find((candidate) => candidate.sourceStationId === sourceStationId)?.sourceReference ?? 'GTFS identifier match',
    };
    stationMappingOutput.set(`${sourceStationId}\u0000${result.stationId}`, entry);
    return result.stationId;
  };

  for (const record of baseReport.acceptedRecords) {
    const raw = record.rawValues;
    const rowMeasurementType = getRawValue(raw, input.columnMapping.measurementType);
    if (rowMeasurementType) {
      const parsedMeasure = parseMeasurementType(rowMeasurementType);
      if (parsedMeasure !== input.measurementType) {
        rejectedRecords.push({ sourceRow: record.sourceRow, code: parsedMeasure ? 'INCONSISTENT_MEASUREMENT_TYPE' : 'INVALID_MEASUREMENT_TYPE', message: parsedMeasure ? `Row declares ${parsedMeasure}, but this dataset import is configured as ${input.measurementType}.` : `Measurement type ${rowMeasurementType} is not recognized.`, rawValues: { ...raw } });
        continue;
      }
    }
    const common = {
      recordId: record.recordId,
      sourceRow: record.sourceRow,
      timestampUtc: record.timestamp,
      operatingTimezone: 'Asia/Kolkata' as const,
      intervalMinutes: metadata.granularityMinutes,
      passengerCount: record.passengerCount,
      measurementType: input.measurementType,
      sourceDatasetId: metadata.datasetId,
      sourceReference: metadata.sourceReference,
      sourceVerificationStatus: 'UNVERIFIED' as const,
      validationStatus: 'VALID' as const,
      rawValues: { ...raw },
    };
    if (STATION_MEASURES.includes(input.measurementType)) {
      const sourceStationId = getRawValue(raw, input.columnMapping.stationId) ?? '';
      const stationId = mapSourceId(sourceStationId, record);
      const routeId = getRawValue(raw, input.columnMapping.routeId);
      if (!stationId) continue;
      if (routeId && (!routes.has(routeId) || !networkModel.stations.find((station) => station.stationId === stationId)?.routeIds.includes(routeId))) {
        rejectedRecords.push({ sourceRow: record.sourceRow, code: 'INVALID_ROUTE_STATION_RELATIONSHIP', message: `Route ${routeId} is not associated with canonical station ${stationId} in the GTFS network.`, rawValues: { ...raw } });
        continue;
      }
      acceptedRecords.push({ ...common, sourceStationId, stationId, ...(routeId ? { routeId } : {}) });
    } else if (input.measurementType === 'OD_JOURNEYS') {
      const sourceOriginStationId = getRawValue(raw, input.columnMapping.originStationId) ?? '';
      const sourceDestinationStationId = getRawValue(raw, input.columnMapping.destinationStationId) ?? '';
      const originStationId = mapSourceId(sourceOriginStationId, record);
      const destinationStationId = mapSourceId(sourceDestinationStationId, record);
      if (!originStationId || !destinationStationId) continue;
      if (originStationId === destinationStationId) {
        rejectedRecords.push({ sourceRow: record.sourceRow, code: 'OD_ORIGIN_EQUALS_DESTINATION', message: 'OD origin and destination map to the same canonical station.', rawValues: { ...raw } });
        continue;
      }
      acceptedRecords.push({ ...common, sourceOriginStationId, originStationId, sourceDestinationStationId, destinationStationId });
    } else {
      const routeId = getRawValue(raw, input.columnMapping.routeId) ?? '';
      const sourceFromStationId = getRawValue(raw, input.columnMapping.fromStationId) ?? '';
      const sourceToStationId = getRawValue(raw, input.columnMapping.toStationId) ?? '';
      const fromStationId = mapSourceId(sourceFromStationId, record);
      const toStationId = mapSourceId(sourceToStationId, record);
      if (!fromStationId || !toStationId) continue;
      if (fromStationId === toStationId || !routes.has(routeId) || !connections.some((edge) => edge.routeId === routeId && edge.fromStationId === fromStationId && edge.toStationId === toStationId)) {
        rejectedRecords.push({ sourceRow: record.sourceRow, code: 'INVALID_ROUTE_SEGMENT', message: `The route/segment ${routeId}: ${fromStationId} → ${toStationId} is not a consecutive directed GTFS connection.`, rawValues: { ...raw } });
        continue;
      }
      acceptedRecords.push({ ...common, routeId, sourceFromStationId, fromStationId, sourceToStationId, toStationId });
    }
  }

  const missing = missingIntervals(acceptedRecords, metadata.granularityMinutes);
  if (missing.count > 0) warnings.push(`${missing.count.toLocaleString()} intervals are absent between the first and last observation within observed series; missing records remain unknown, not zero.`);
  if (!acceptedRecords.length) warnings.push('No rows were accepted; this import cannot establish demand coverage.');
  unknownStationRows = unknownSourceRows.size;
  const rejectedRows = rejectedRecords.length + Math.max(0, baseReport.invalidRecords - baseReport.rejectedRecords.length);
  const hasMetadataReview = !metadata.datasetName.trim() || !metadata.provider.trim() || !metadata.sourceReference.trim()
    || !metadata.measurementDefinition.trim() || !metadata.geographicCoverage.trim() || !metadata.licenseReference.trim()
    || metadata.licenseStatus !== 'DOCUMENTED' || metadata.declaredOrigin !== 'HYDERABAD_METRO_PROVIDER' || missing.count > 0;
  // VALID describes row/schema/metadata completeness only. The separate provenance field remains UNVERIFIED.
  const qualityStatus = rejectedRows > 0 || acceptedRecords.length === 0
    ? 'INVALID'
    : hasMetadataReview ? 'NEEDS_REVIEW' : 'VALID';
  return {
    metadata,
    qualityStatus,
    totalRowsRead: baseReport.totalRowsRead,
    acceptedRows: acceptedRecords.length,
    rejectedRows,
    duplicateRows: baseReport.duplicateRecords,
    conflictingDuplicateRows,
    unknownStationRows,
    missingIntervalCount: missing.count,
    missingIntervalSamples: missing.samples,
    acceptedRecords,
    rejectedRecords,
    stationMappings: [...stationMappingOutput.values()].sort((left, right) => left.sourceStationId.localeCompare(right.sourceStationId)),
    warnings: [...new Set(warnings)],
    validationErrors,
  };
}

/** Structural schema preview only. It does not call, train, or qualify the saved XGBoost model. */
export function createHyderabadXgboostCompatibilityPreview(report: HyderabadDemandIngestionReport): HyderabadXgboostCompatibilityPreview {
  if (report.metadata.networkRegistrySystem === 'HMRL') return { schemaCompatible: false, reason: 'This dataset was mapped against the separate HMRL registry. A Hyderabad MMTS registry and validated MMTS source provenance are required; no MMTS forecast input was prepared.', records: [], modelExecutionStarted: false };
  if (report.metadata.declaredOrigin !== 'HYDERABAD_METRO_PROVIDER') return { schemaCompatible: false, reason: 'The dataset is not declared as a Hyderabad Metro provider source.', records: [], modelExecutionStarted: false };
  if (report.acceptedRecords.some((record) => record.measurementType !== 'STATION_ENTRIES')) return { schemaCompatible: false, reason: 'Only hourly station-entry observations map to the existing station-hour passenger_count input shape; exits, OD and segment measurements remain distinct.', records: [], modelExecutionStarted: false };
  if (report.acceptedRecords.some((record) => record.intervalMinutes !== 60 || !record.stationId)) return { schemaCompatible: false, reason: 'Each input must have a canonical station ID and a 60-minute interval.', records: [], modelExecutionStarted: false };
  if (report.qualityStatus === 'INVALID' || report.acceptedRecords.length === 0) return { schemaCompatible: false, reason: 'The imported rows are invalid or empty; no station-hour input was prepared.', records: [], modelExecutionStarted: false };
  return {
    schemaCompatible: true,
    reason: 'Structurally maps to timestamp, passenger_count and station_id. Source identity remains unverified; existing model quality gates and model-specific validation still apply. No prediction or training was started.',
    records: report.acceptedRecords.map((record) => ({ timestamp: record.timestampUtc, passenger_count: record.passengerCount, station_id: record.stationId!, ...(record.routeId ? { route_id: record.routeId } : {}) })),
    modelExecutionStarted: false,
  };
}

export function classifyHyderabadDeclaredOrigin(origin: HyderabadDemandDeclaredOrigin): string {
  switch (origin) {
    case 'HYDERABAD_METRO_PROVIDER': return 'Declared Hyderabad Metro provider source · not independently verified';
    case 'EXTERNAL_PROXY': return 'External proxy dataset';
    case 'SYNTHETIC_DEMONSTRATION': return 'Synthetic demonstration data';
    default: return 'Unknown / unverified source';
  }
}
