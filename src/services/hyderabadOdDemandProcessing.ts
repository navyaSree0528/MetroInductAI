import type {
  HyderabadDemandIngestionReport,
  HyderabadDemandQualityStatus,
  HyderabadOdAggregationRequest,
  HyderabadOdMatrixCell,
  HyderabadOdQualitySummary,
  HyderabadSparseOdMatrix,
} from '../types/hyderabadDemand';

const HYDERABAD_OFFSET_MINUTES = 330;

function recordsForOd(report: HyderabadDemandIngestionReport) {
  if (report.metadata.measurementType !== 'OD_JOURNEYS') throw new TypeError('OD processing requires an OD_JOURNEYS dataset; station entries, exits and segment counts cannot be converted to OD journeys.');
  if (report.qualityStatus === 'INVALID') throw new Error('OD aggregation is blocked because the dataset contains invalid or rejected rows. Review and correct the source import first.');
  const records = report.acceptedRecords.filter((record) => record.measurementType === 'OD_JOURNEYS');
  if (records.some((record) => record.sourceDatasetId !== report.metadata.datasetId || !record.originStationId || !record.destinationStationId)) {
    throw new Error('OD records do not match the dataset identity or lack canonical station identifiers.');
  }
  return records;
}

function parseUtcBoundary(value: string | undefined, field: string): number | null {
  if (value === undefined) return null;
  const epoch = Date.parse(value);
  if (!Number.isFinite(epoch) || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim())) throw new RangeError(`${field} must be a valid timestamp with an explicit timezone.`);
  return epoch;
}

function localParts(timestamp: string): { year: number; month: number; day: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: value('year'), month: value('month'), day: value('day'), hour: value('hour') };
}

function localBucketStartUtc(timestamp: string, unit: 'HOURLY' | 'DAILY'): number {
  const parts = localParts(timestamp);
  const localEpoch = Date.UTC(parts.year, parts.month - 1, parts.day, unit === 'HOURLY' ? parts.hour : 0);
  return localEpoch - HYDERABAD_OFFSET_MINUTES * 60_000;
}

/** Shared Asia/Kolkata hourly/daily bucket boundaries for passenger-demand aggregation. */
export function hyderabadLocalBucketBoundsUtc(timestamp: string, unit: 'HOURLY' | 'DAILY'): { startUtc: string; endUtc: string } {
  const start = localBucketStartUtc(timestamp, unit);
  return { startUtc: new Date(start).toISOString(), endUtc: new Date(start + (unit === 'HOURLY' ? 60 : 1440) * 60_000).toISOString() };
}

function pairKey(originStationId: string, destinationStationId: string): string {
  return JSON.stringify([originStationId, destinationStationId]);
}

/** Dataset checks are explicit: period is half-open, records are not mixed across source datasets. */
function validateRequest(report: HyderabadDemandIngestionReport, request: HyderabadOdAggregationRequest) {
  const start = parseUtcBoundary(request.windowStartUtc, 'windowStartUtc');
  const end = parseUtcBoundary(request.windowEndUtc, 'windowEndUtc');
  if ((start === null) !== (end === null)) throw new RangeError('Both OD window bounds must be supplied together.');
  if (start !== null && end !== null && start >= end) throw new RangeError('OD window start must be earlier than its exclusive end.');
  if (request.unit === 'CUSTOM_WINDOW' && start === null) throw new RangeError('CUSTOM_WINDOW aggregation requires explicit UTC window bounds.');
  if (report.metadata.operatingTimezone !== 'Asia/Kolkata') throw new Error('The OD processor only accepts the configured Hyderabad operating timezone.');
  return { start, end };
}

/** Builds observed OD quality metrics; missing pair intervals remain unknown, never zero-filled. */
export function summarizeHyderabadOdQuality(report: HyderabadDemandIngestionReport): HyderabadOdQualitySummary {
  if (report.metadata.measurementType !== 'OD_JOURNEYS') throw new TypeError('OD quality assessment requires an OD_JOURNEYS dataset.');
  if (report.acceptedRecords.some((record) => record.measurementType !== 'OD_JOURNEYS' || record.sourceDatasetId !== report.metadata.datasetId)) {
    throw new Error('OD rows do not consistently match the dataset measure and identity.');
  }
  const records = report.acceptedRecords;
  const origins = new Set<string>();
  const destinations = new Set<string>();
  const pairs = new Map<string, Set<number>>();
  let expectedPairIntervals = 0;
  for (const record of records) {
    if (!record.originStationId || !record.destinationStationId) continue;
    origins.add(record.originStationId);
    destinations.add(record.destinationStationId);
    const key = pairKey(record.originStationId, record.destinationStationId);
    const times = pairs.get(key) ?? new Set<number>();
    times.add(Date.parse(record.timestampUtc));
    pairs.set(key, times);
  }
  let observedPairIntervals = 0;
  for (const times of pairs.values()) {
    const ordered = [...times].sort((left, right) => left - right);
    observedPairIntervals += ordered.length;
    if (ordered.length) expectedPairIntervals += Math.floor((ordered.at(-1)! - ordered[0]) / (report.metadata.granularityMinutes * 60_000)) + 1;
  }
  const timestamps = records.map((record) => Date.parse(record.timestampUtc)).filter(Number.isFinite).sort((left, right) => left - right);
  const reviewRows = records.filter((record) => record.validationStatus === 'NEEDS_REVIEW').length;
  const coverage = expectedPairIntervals === 0 ? null : Math.round((observedPairIntervals / expectedPairIntervals) * 10_000) / 100;
  return {
    totalImportedOdRecords: report.totalRowsRead,
    validRecords: records.filter((record) => record.validationStatus === 'VALID').length,
    recordsRequiringReview: reviewRows,
    datasetQualityStatus: report.qualityStatus,
    invalidRecords: report.rejectedRows,
    uniqueOriginStations: origins.size,
    uniqueDestinationStations: destinations.size,
    uniqueOdPairs: pairs.size,
    timeCoverageStartUtc: timestamps.length ? new Date(timestamps[0]).toISOString() : null,
    timeCoverageEndUtc: timestamps.length ? new Date(timestamps.at(-1)!).toISOString() : null,
    observedPairIntervals,
    expectedPairIntervalsBetweenObservedEndpoints: expectedPairIntervals,
    observedCoveragePercent: coverage,
    duplicateRecords: report.duplicateRows,
    conflictingDuplicateRecords: report.conflictingDuplicateRows,
    unknownStationReferences: report.unknownStationRows,
    coverageDefinition: 'OBSERVED_PAIR_INTERVALS_BETWEEN_FIRST_AND_LAST_RECORD',
  };
}

/** Aggregates only observed OD rows; explicit zero rows remain cells and absent pairs remain absent. */
export function aggregateHyderabadOdDemand(
  report: HyderabadDemandIngestionReport,
  request: HyderabadOdAggregationRequest,
): HyderabadSparseOdMatrix {
  const records = recordsForOd(report);
  const { start, end } = validateRequest(report, request);
  const selected = records.filter((record) => {
    const instant = Date.parse(record.timestampUtc);
    return (start === null || instant >= start) && (end === null || instant < end);
  });
  const buckets = new Map<string, HyderabadOdMatrixCell>();
  for (const record of selected) {
    const instant = Date.parse(record.timestampUtc);
    let bucketStart: number;
    let bucketEnd: number;
    if (request.unit === 'CUSTOM_WINDOW') {
      bucketStart = start!;
      bucketEnd = end!;
    } else {
      const bounds = hyderabadLocalBucketBoundsUtc(record.timestampUtc, request.unit);
      bucketStart = Date.parse(bounds.startUtc);
      bucketEnd = Date.parse(bounds.endUtc);
    }
    const key = JSON.stringify([record.originStationId, record.destinationStationId, bucketStart, bucketEnd]);
    const current = buckets.get(key);
    if (current) {
      current.passengerJourneyCount += record.passengerCount;
      current.sourceRecordCount += 1;
      if (record.passengerCount === 0) current.explicitZeroObservationCount += 1;
      current.sourceRecordIds.push(record.recordId);
      current.sourceRows.push(record.sourceRow);
      if (record.sourceOriginStationId && !current.sourceOriginStationIds.includes(record.sourceOriginStationId)) current.sourceOriginStationIds.push(record.sourceOriginStationId);
      if (record.sourceDestinationStationId && !current.sourceDestinationStationIds.includes(record.sourceDestinationStationId)) current.sourceDestinationStationIds.push(record.sourceDestinationStationId);
      if (record.validationStatus === 'NEEDS_REVIEW') current.validationStatus = 'NEEDS_REVIEW';
    } else {
      buckets.set(key, {
        originStationId: record.originStationId!,
        destinationStationId: record.destinationStationId!,
        periodStartUtc: new Date(bucketStart).toISOString(),
        periodEndUtc: new Date(bucketEnd).toISOString(),
        passengerJourneyCount: record.passengerCount,
        sourceRecordCount: 1,
        explicitZeroObservationCount: record.passengerCount === 0 ? 1 : 0,
        sourceOriginStationIds: record.sourceOriginStationId ? [record.sourceOriginStationId] : [],
        sourceDestinationStationIds: record.sourceDestinationStationId ? [record.sourceDestinationStationId] : [],
        sourceRecordIds: [record.recordId],
        sourceRows: [record.sourceRow],
        sourceDatasetId: report.metadata.datasetId,
        measurementType: 'OD_JOURNEYS',
        operatingTimezone: report.metadata.operatingTimezone,
        declaredOrigin: report.metadata.declaredOrigin,
        sourceVerificationStatus: report.metadata.sourceVerificationStatus,
        validationStatus: record.validationStatus,
      });
    }
  }
  const cells = [...buckets.values()].sort((left, right) => left.periodStartUtc.localeCompare(right.periodStartUtc)
    || left.originStationId.localeCompare(right.originStationId) || left.destinationStationId.localeCompare(right.destinationStationId));
  const selectedInstants = selected.map((record) => Date.parse(record.timestampUtc)).sort((left, right) => left - right);
  const windowStartUtc = start !== null ? new Date(start).toISOString() : (selectedInstants.length ? new Date(selectedInstants[0]).toISOString() : null);
  const windowEndUtc = end !== null ? new Date(end).toISOString() : (selectedInstants.length ? new Date(selectedInstants.at(-1)! + report.metadata.granularityMinutes * 60_000).toISOString() : null);
  const matrixStatus: HyderabadDemandQualityStatus = report.qualityStatus === 'NEEDS_REVIEW' || cells.some((cell) => cell.validationStatus === 'NEEDS_REVIEW') ? 'NEEDS_REVIEW' : 'VALID';
  return {
    sourceDatasetId: report.metadata.datasetId,
    sourceReference: report.metadata.sourceReference,
    networkSnapshotReference: report.metadata.networkSnapshotReference,
    measurementType: 'OD_JOURNEYS',
    operatingTimezone: report.metadata.operatingTimezone,
    aggregationUnit: request.unit,
    windowStartUtc,
    windowEndUtc,
    originStationIds: [...new Set(cells.map((cell) => cell.originStationId))].sort(),
    destinationStationIds: [...new Set(cells.map((cell) => cell.destinationStationId))].sort(),
    cells,
    missingPairSemantics: 'ABSENT_PAIR_IS_UNKNOWN_NOT_ZERO',
    qualityStatus: matrixStatus,
    declaredOrigin: report.metadata.declaredOrigin,
    sourceVerificationStatus: report.metadata.sourceVerificationStatus,
  };
}

export interface HyderabadOdStationTotal {
  stationId: string;
  passengerJourneyCount: number;
}

export interface HyderabadOdPairTotal {
  originStationId: string;
  destinationStationId: string;
  passengerJourneyCount: number;
  observedCellCount: number;
}

/** Totals only observed cells; absent pairs do not contribute zero-valued observations. */
export function summarizeHyderabadOdOrigins(matrix: HyderabadSparseOdMatrix): HyderabadOdStationTotal[] {
  return stationTotals(matrix.cells, (cell) => cell.originStationId);
}

/** Totals only observed cells; absent pairs do not contribute zero-valued observations. */
export function summarizeHyderabadOdDestinations(matrix: HyderabadSparseOdMatrix): HyderabadOdStationTotal[] {
  return stationTotals(matrix.cells, (cell) => cell.destinationStationId);
}

export function summarizeHyderabadOdPairs(matrix: HyderabadSparseOdMatrix): HyderabadOdPairTotal[] {
  const totals = new Map<string, HyderabadOdPairTotal>();
  for (const cell of matrix.cells) {
    const key = pairKey(cell.originStationId, cell.destinationStationId);
    const current = totals.get(key);
    if (current) {
      current.passengerJourneyCount += cell.passengerJourneyCount;
      current.observedCellCount += 1;
    } else {
      totals.set(key, { originStationId: cell.originStationId, destinationStationId: cell.destinationStationId, passengerJourneyCount: cell.passengerJourneyCount, observedCellCount: 1 });
    }
  }
  return [...totals.values()].sort((left, right) => right.passengerJourneyCount - left.passengerJourneyCount
    || left.originStationId.localeCompare(right.originStationId) || left.destinationStationId.localeCompare(right.destinationStationId));
}

function stationTotals(cells: HyderabadOdMatrixCell[], stationOf: (cell: HyderabadOdMatrixCell) => string): HyderabadOdStationTotal[] {
  const totals = new Map<string, number>();
  for (const cell of cells) totals.set(stationOf(cell), (totals.get(stationOf(cell)) ?? 0) + cell.passengerJourneyCount);
  return [...totals].map(([stationId, passengerJourneyCount]) => ({ stationId, passengerJourneyCount }))
    .sort((left, right) => right.passengerJourneyCount - left.passengerJourneyCount || left.stationId.localeCompare(right.stationId));
}

/** Converts a Hyderabad local date boundary to a UTC instant; Hyderabad is UTC+05:30. */
export function hyderabadLocalDateBoundaryUtc(date: string, hour = 0): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(hour) || hour < 0 || hour > 23) throw new RangeError('Use a valid ISO local date and hour from 0 through 23.');
  const [year, month, day] = date.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) throw new RangeError('Local date is invalid.');
  return new Date(Date.UTC(year, month - 1, day, hour) - HYDERABAD_OFFSET_MINUTES * 60_000).toISOString();
}
