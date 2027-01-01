import type { MetroNetworkGraph } from '../types/metroNetwork';
import type {
  DemandAggregationMetadata,
  HyderabadCorridorDemandAggregationResult,
  HyderabadDemandAggregationMethod,
  HyderabadDemandIngestionReport,
  HyderabadDemandMeasurementType,
  HyderabadDemandQualityStatus,
  HyderabadOdAggregationRequest,
  HyderabadPassengerDemandRecord,
  HyderabadStationDemandAggregationResult,
  SharedStationDemand,
  StationDemandSummary,
  StationEntryExitComparison,
  StationTimeSeries,
  CorridorDemandSummary,
  CorridorTimeSeries,
} from '../types/hyderabadDemand';
import { aggregateHyderabadOdDemand, hyderabadLocalBucketBoundsUtc } from './hyderabadOdDemandProcessing';

type SupportedStationMeasure = 'STATION_ENTRIES' | 'STATION_EXITS' | 'STATION_PASSENGER_COUNT';
type EndpointRole = 'ORIGIN' | 'DESTINATION';

function validateReport(report: HyderabadDemandIngestionReport, allowed: HyderabadDemandMeasurementType[]): HyderabadPassengerDemandRecord[] {
  if (!allowed.includes(report.metadata.measurementType)) throw new TypeError(`This aggregation requires ${allowed.join(' or ')} data; received ${report.metadata.measurementType}.`);
  if (report.qualityStatus === 'INVALID') throw new Error('Aggregation is blocked because this dataset contains invalid or rejected rows. Review the import report first.');
  if (report.acceptedRecords.some((record) => record.measurementType !== report.metadata.measurementType || record.sourceDatasetId !== report.metadata.datasetId)) {
    throw new Error('Accepted demand rows do not consistently match their dataset measure and identity.');
  }
  return report.acceptedRecords;
}

function requestBounds(request: HyderabadOdAggregationRequest): { start: number | null; end: number | null } {
  const start = request.windowStartUtc ? Date.parse(request.windowStartUtc) : null;
  const end = request.windowEndUtc ? Date.parse(request.windowEndUtc) : null;
  if ((start === null) !== (end === null)) throw new RangeError('Both demand window bounds must be supplied together.');
  if (request.windowStartUtc && (!Number.isFinite(start) || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(request.windowStartUtc))) throw new RangeError('Demand window start must be a valid timezone-qualified timestamp.');
  if (request.windowEndUtc && (!Number.isFinite(end) || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(request.windowEndUtc))) throw new RangeError('Demand window end must be a valid timezone-qualified timestamp.');
  if (request.unit === 'CUSTOM_WINDOW' && (start === null || end === null)) throw new RangeError('CUSTOM_WINDOW aggregation requires explicit UTC window bounds.');
  if (start !== null && end !== null && start >= end) throw new RangeError('Demand window start must be earlier than its exclusive end.');
  return { start, end };
}

function selectRecords(records: HyderabadPassengerDemandRecord[], request: HyderabadOdAggregationRequest): HyderabadPassengerDemandRecord[] {
  const { start, end } = requestBounds(request);
  return records.filter((record) => {
    const time = Date.parse(record.timestampUtc);
    return (start === null || time >= start) && (end === null || time < end);
  });
}

function periodBounds(record: HyderabadPassengerDemandRecord, request: HyderabadOdAggregationRequest): { startUtc: string; endUtc: string } {
  if (request.unit === 'CUSTOM_WINDOW') return { startUtc: new Date(Date.parse(request.windowStartUtc!)).toISOString(), endUtc: new Date(Date.parse(request.windowEndUtc!)).toISOString() };
  return hyderabadLocalBucketBoundsUtc(record.timestampUtc, request.unit);
}

function qualityStatus(reports: HyderabadDemandIngestionReport[]): HyderabadDemandQualityStatus {
  return reports.some((report) => report.qualityStatus === 'NEEDS_REVIEW') ? 'NEEDS_REVIEW' : 'VALID';
}

function metadataFor(reports: HyderabadDemandIngestionReport[], method: HyderabadDemandAggregationMethod, derived = false): DemandAggregationMetadata {
  const first = reports[0];
  return {
    datasetIds: reports.map((report) => report.metadata.datasetId),
    measurementTypes: reports.map((report) => report.metadata.measurementType),
    observationIntervalMinutes: first.metadata.granularityMinutes,
    operatingTimezone: first.metadata.operatingTimezone,
    sourceReferences: reports.map((report) => report.metadata.sourceReference),
    declaredOrigins: reports.map((report) => report.metadata.declaredOrigin),
    sourceVerificationStatuses: reports.map((report) => report.metadata.sourceVerificationStatus),
    validationStatus: qualityStatus(reports),
    aggregationMethod: method,
    networkSnapshotReference: first.metadata.networkSnapshotReference,
    valueKind: derived ? 'DERIVED_FROM_OBSERVED_ROWS' : 'OBSERVED',
  };
}

function stationInfo(network: MetroNetworkGraph, stationId: string) {
  const station = network.stations.find((item) => item.stationId === stationId);
  if (!station) throw new Error(`Canonical station ${stationId} is not present in the supplied network snapshot.`);
  return station;
}

function missingIntervals(records: HyderabadPassengerDemandRecord[], intervalMinutes: number): number {
  const series = new Map<string, Set<number>>();
  for (const record of records) {
    if (!record.stationId) continue;
    const times = series.get(record.stationId) ?? new Set<number>();
    times.add(Date.parse(record.timestampUtc));
    series.set(record.stationId, times);
  }
  let missing = 0;
  const step = intervalMinutes * 60_000;
  for (const timestamps of series.values()) {
    const ordered = [...timestamps].sort((left, right) => left - right);
    for (let index = 1; index < ordered.length; index += 1) {
      const delta = ordered[index] - ordered[index - 1];
      if (delta > step) missing += Math.max(0, Math.floor(delta / step) - 1);
    }
  }
  return missing;
}

function qualityMetrics(network: MetroNetworkGraph, coveredStationIds: Set<string>, allStationRecords: HyderabadPassengerDemandRecord[], reports: HyderabadDemandIngestionReport[], explicitZeros: number, sharedRecords: number, missing: number) {
  const coveredCorridorIds = new Set<string>();
  for (const stationId of coveredStationIds) for (const corridor of network.corridors) if (corridor.stationIds.includes(stationId)) coveredCorridorIds.add(corridor.corridorId);
  const instants = allStationRecords.map((record) => Date.parse(record.timestampUtc)).filter(Number.isFinite).sort((a, b) => a - b);
  const incompatibleMeasurementTypeRows = reports.reduce((total, report) => total + report.rejectedRecords.filter((row) => row.code === 'INCONSISTENT_MEASUREMENT_TYPE' || row.code === 'INVALID_MEASUREMENT_TYPE').length, 0);
  return {
    stationsWithObservations: coveredStationIds.size,
    stationsWithoutObservations: Math.max(0, network.stations.length - coveredStationIds.size),
    stationCoveragePercent: network.stations.length ? Math.round(coveredStationIds.size / network.stations.length * 10_000) / 100 : null,
    corridorsWithObservations: coveredCorridorIds.size,
    corridorsWithoutObservations: Math.max(0, network.corridors.length - coveredCorridorIds.size),
    corridorCoveragePercent: network.corridors.length ? Math.round(coveredCorridorIds.size / network.corridors.length * 10_000) / 100 : null,
    timeCoverageStartUtc: instants.length ? new Date(instants[0]).toISOString() : null,
    timeCoverageEndUtc: instants.length ? new Date(instants[instants.length - 1]).toISOString() : null,
    missingObservationIntervals: missing,
    explicitZeroObservations: explicitZeros,
    sharedStationRecords: sharedRecords,
    unknownStationRows: reports.reduce((total, report) => total + report.unknownStationRows, 0),
    incompatibleMeasurementTypeRows,
    networkWideValuesDeduplicateStationIds: true as const,
  };
}

function recordContribution(records: HyderabadPassengerDemandRecord[], request: HyderabadOdAggregationRequest, stationIdOf: (record: HyderabadPassengerDemandRecord) => string) {
  const summary = new Map<string, { value: number; zeroes: number; intervals: Set<string>; sourceIds: Set<string> }>();
  const series = new Map<string, Omit<StationTimeSeries, 'metadata'>>();
  for (const record of records) {
    const stationId = stationIdOf(record);
    const period = periodBounds(record, request);
    const aggregate = summary.get(stationId) ?? { value: 0, zeroes: 0, intervals: new Set<string>(), sourceIds: new Set<string>() };
    aggregate.value += record.passengerCount;
    aggregate.zeroes += record.passengerCount === 0 ? 1 : 0;
    aggregate.intervals.add(record.timestampUtc);
    if (record.sourceStationId) aggregate.sourceIds.add(record.sourceStationId);
    if (record.sourceOriginStationId) aggregate.sourceIds.add(record.sourceOriginStationId);
    if (record.sourceDestinationStationId) aggregate.sourceIds.add(record.sourceDestinationStationId);
    summary.set(stationId, aggregate);
    const key = JSON.stringify([stationId, period.startUtc]);
    const current = series.get(key);
    if (current) {
      current.observedValue += record.passengerCount;
      current.sourceRecordCount += 1;
      current.explicitZeroObservationCount += record.passengerCount === 0 ? 1 : 0;
    } else {
      series.set(key, { stationId, periodStartUtc: period.startUtc, periodEndUtc: period.endUtc, observedValue: record.passengerCount, sourceRecordCount: 1, explicitZeroObservationCount: record.passengerCount === 0 ? 1 : 0 });
    }
  }
  return { summary, series: [...series.values()] };
}

function comparePeriod(left: { periodStartUtc: string }, right: { periodStartUtc: string }) { return left.periodStartUtc.localeCompare(right.periodStartUtc); }

/** Aggregates direct station measurements or separate OD endpoint marginals. It never mixes measures. */
export function aggregateHyderabadStationDemand(
  report: HyderabadDemandIngestionReport,
  network: MetroNetworkGraph,
  request: HyderabadOdAggregationRequest,
): HyderabadStationDemandAggregationResult {
  const measure = report.metadata.measurementType;
  const metadata = metadataFor([report], measure === 'OD_JOURNEYS' ? 'OD_ENDPOINT_MARGINALS' : 'DIRECT_STATION_OBSERVATIONS', measure === 'OD_JOURNEYS');
  if (['STATION_ENTRIES', 'STATION_EXITS', 'STATION_PASSENGER_COUNT'].includes(measure)) {
    const records = selectRecords(validateReport(report, ['STATION_ENTRIES', 'STATION_EXITS', 'STATION_PASSENGER_COUNT']), request);
    const { summary, series } = recordContribution(records, request, (record) => record.stationId!);
    const summaries: StationDemandSummary[] = [...summary.entries()].map(([stationId, aggregate]) => {
      const station = stationInfo(network, stationId);
      return { stationId, stationName: station.name, routeIds: [...station.routeIds], sharedStation: station.routeIds.length > 1, observedValue: aggregate.value, explicitZeroObservationCount: aggregate.zeroes, observedIntervalCount: aggregate.intervals.size, sourceStationIds: [...aggregate.sourceIds], metadata };
    }).sort((left, right) => right.observedValue - left.observedValue || left.stationId.localeCompare(right.stationId));
    const covered = new Set(summaries.map((entry) => entry.stationId));
    const sharedRecords = records.filter((record) => stationInfo(network, record.stationId!).routeIds.length > 1).length;
    const timeSeries = series.map((entry) => ({ ...entry, metadata })).sort((left, right) => left.stationId.localeCompare(right.stationId) || comparePeriod(left, right));
    const sharedStations: SharedStationDemand[] = summaries.filter((entry) => entry.sharedStation).map((entry) => ({ stationId: entry.stationId, stationName: entry.stationName, corridorIds: network.corridors.filter((corridor) => corridor.stationIds.includes(entry.stationId)).map((corridor) => corridor.corridorId), routeIds: entry.routeIds, observedValue: entry.observedValue, explicitZeroObservationCount: entry.explicitZeroObservationCount, metadata }));
    const quality = qualityMetrics(network, covered, records, [report], records.filter((record) => record.passengerCount === 0).length, sharedRecords, missingIntervals(records, report.metadata.granularityMinutes));
    return { summaries, timeSeries, sharedStations, quality, networkWideDistinctObservedValue: summaries.length ? summaries.reduce((total, entry) => total + entry.observedValue, 0) : null, networkWideUniqueSourceRecordCount: records.length, metadata };
  }

  if (measure !== 'OD_JOURNEYS') throw new TypeError('Station aggregation supports station observations or OD journey endpoints; route-segment data belongs in corridor analysis.');
  const matrix = aggregateHyderabadOdDemand(report, request);
  const odRecords = selectRecords(validateReport(report, ['OD_JOURNEYS']), request);
  const endpointSummary = new Map<string, { role: EndpointRole; value: number; zeroes: number; intervals: Set<string>; sourceIds: Set<string> }>();
  const timeSeries = new Map<string, StationTimeSeries>();
  const sharedSourceIds = new Set<string>();
  for (const cell of matrix.cells) {
    for (const endpoint of [
      { role: 'ORIGIN' as const, stationId: cell.originStationId, sourceIds: cell.sourceOriginStationIds },
      { role: 'DESTINATION' as const, stationId: cell.destinationStationId, sourceIds: cell.sourceDestinationStationIds },
    ]) {
      const key = JSON.stringify([endpoint.role, endpoint.stationId]);
      const aggregate = endpointSummary.get(key) ?? { role: endpoint.role, value: 0, zeroes: 0, intervals: new Set<string>(), sourceIds: new Set<string>() };
      aggregate.value += cell.passengerJourneyCount;
      aggregate.zeroes += cell.explicitZeroObservationCount;
      aggregate.intervals.add(cell.periodStartUtc);
      endpoint.sourceIds.forEach((sourceId) => aggregate.sourceIds.add(sourceId));
      endpointSummary.set(key, aggregate);
      const seriesKey = JSON.stringify([endpoint.role, endpoint.stationId, cell.periodStartUtc]);
      const current = timeSeries.get(seriesKey);
      if (current) { current.observedValue += cell.passengerJourneyCount; current.sourceRecordCount += cell.sourceRecordCount; current.explicitZeroObservationCount += cell.explicitZeroObservationCount; }
      else timeSeries.set(seriesKey, { stationId: endpoint.stationId, periodStartUtc: cell.periodStartUtc, periodEndUtc: cell.periodEndUtc, observedValue: cell.passengerJourneyCount, sourceRecordCount: cell.sourceRecordCount, explicitZeroObservationCount: cell.explicitZeroObservationCount, endpointRole: endpoint.role, metadata });
      if (stationInfo(network, endpoint.stationId).routeIds.length > 1) cell.sourceRecordIds.forEach((id) => sharedSourceIds.add(id));
    }
  }
  const summaries: StationDemandSummary[] = [...endpointSummary.entries()].map(([key, aggregate]) => {
    const stationId = JSON.parse(key)[1] as string;
    const station = stationInfo(network, stationId);
    return { stationId, stationName: station.name, routeIds: [...station.routeIds], sharedStation: station.routeIds.length > 1, observedValue: aggregate.value, explicitZeroObservationCount: aggregate.zeroes, observedIntervalCount: aggregate.intervals.size, sourceStationIds: [...aggregate.sourceIds], endpointRole: aggregate.role, metadata };
  }).sort((left, right) => (left.endpointRole ?? '').localeCompare(right.endpointRole ?? '') || right.observedValue - left.observedValue || left.stationId.localeCompare(right.stationId));
  const covered = new Set(summaries.map((entry) => entry.stationId));
  const timeSeriesValues = [...timeSeries.values()].sort((left, right) => left.stationId.localeCompare(right.stationId) || comparePeriod(left, right));
  const quality = qualityMetrics(network, covered, odRecords, [report], matrix.cells.reduce((total, cell) => total + cell.explicitZeroObservationCount, 0), sharedSourceIds.size, Math.max(0, report.missingIntervalCount));
  return { summaries, timeSeries: timeSeriesValues, sharedStations: [], quality, networkWideDistinctObservedValue: null, networkWideUniqueSourceRecordCount: matrix.cells.reduce((total, cell) => total + cell.sourceRecordCount, 0), metadata };
}

/** Entry and exit values are paired side-by-side; they are never summed into a passenger total. */
export function compareHyderabadStationEntriesAndExits(
  entries: HyderabadDemandIngestionReport,
  exits: HyderabadDemandIngestionReport,
  request: HyderabadOdAggregationRequest,
): StationEntryExitComparison[] {
  validateReport(entries, ['STATION_ENTRIES']);
  validateReport(exits, ['STATION_EXITS']);
  if (entries.metadata.granularityMinutes !== exits.metadata.granularityMinutes || entries.metadata.operatingTimezone !== exits.metadata.operatingTimezone
    || !entries.metadata.networkSnapshotReference || entries.metadata.networkSnapshotReference !== exits.metadata.networkSnapshotReference) {
    throw new Error('Entry and exit data must use the same interval, timezone, and explicit GTFS network snapshot reference.');
  }
  const entryRecords = selectRecords(entries.acceptedRecords, request);
  const exitRecords = selectRecords(exits.acceptedRecords, request);
  const grouped = new Map<string, { stationId: string; periodStartUtc: string; entries: number | null; exits: number | null }>();
  for (const [records, field] of [[entryRecords, 'entries'], [exitRecords, 'exits']] as const) {
    for (const record of records) {
      const period = periodBounds(record, request);
      const key = JSON.stringify([record.stationId, period.startUtc]);
      const item = grouped.get(key) ?? { stationId: record.stationId!, periodStartUtc: period.startUtc, entries: null, exits: null };
      item[field] = (item[field] ?? 0) + record.passengerCount;
      grouped.set(key, item);
    }
  }
  const metadata = metadataFor([entries, exits], 'DIRECT_STATION_OBSERVATIONS', true);
  return [...grouped.values()].map((item) => ({ ...item, missingMeasureSemantics: 'NULL_MEANS_NO_OBSERVATION_NOT_ZERO' as const, metadata }))
    .sort((left, right) => left.periodStartUtc.localeCompare(right.periodStartUtc) || left.stationId.localeCompare(right.stationId));
}

/** Corridor totals are built only from direct station/segment measures or OD endpoint marginals. */
export function aggregateHyderabadCorridorDemand(
  report: HyderabadDemandIngestionReport,
  network: MetroNetworkGraph,
  request: HyderabadOdAggregationRequest,
): HyderabadCorridorDemandAggregationResult {
  const measure = report.metadata.measurementType;
  const supported = ['STATION_ENTRIES', 'STATION_EXITS', 'STATION_PASSENGER_COUNT', 'ROUTE_SEGMENT_PASSENGERS', 'OD_JOURNEYS'] as const;
  const records = selectRecords(validateReport(report, [...supported]), request);
  const metadata = metadataFor([report], measure === 'OD_JOURNEYS' ? 'OD_ENDPOINT_MARGINALS' : measure === 'ROUTE_SEGMENT_PASSENGERS' ? 'EXPLICIT_ROUTE_SEGMENT_SUM' : 'DIRECT_STATION_OBSERVATIONS', measure === 'OD_JOURNEYS');
  const summaries = new Map<string, { observed: number; origins: number; destinations: number; stations: Map<string, CorridorDemandSummary['stationContributions'][number]>; observedStationIds: Set<string>; periods: Map<string, { observed: number; origins: number; destinations: number; originRecords: number; destinationRecords: number }>; sourceIds: Set<string>; originSourceIds: Set<string>; destinationSourceIds: Set<string> }>();
  const get = (corridorId: string) => {
    const current = summaries.get(corridorId) ?? { observed: 0, origins: 0, destinations: 0, stations: new Map(), observedStationIds: new Set<string>(), periods: new Map(), sourceIds: new Set<string>(), originSourceIds: new Set<string>(), destinationSourceIds: new Set<string>() };
    summaries.set(corridorId, current); return current;
  };
  const addStation = (aggregate: ReturnType<typeof get>, stationId: string, value: number, endpointRole?: EndpointRole) => {
    const station = stationInfo(network, stationId);
    aggregate.observedStationIds.add(stationId);
    const stationKey = JSON.stringify([stationId, endpointRole ?? null]);
    const contribution = aggregate.stations.get(stationKey);
    if (contribution) contribution.observedValue += value;
    else aggregate.stations.set(stationKey, { stationId, stationName: station.name, sharedStation: station.routeIds.length > 1, observedValue: value, ...(endpointRole ? { endpointRole } : {}) });
  };
  const addPeriod = (aggregate: ReturnType<typeof get>, startUtc: string) => {
    const current = aggregate.periods.get(startUtc);
    if (current) return current;
    const created = { observed: 0, origins: 0, destinations: 0, originRecords: 0, destinationRecords: 0 };
    aggregate.periods.set(startUtc, created);
    return created;
  };

  let odUniqueSourceRecordCount = 0;
  let sharedOdSourceCount = 0;
  if (measure === 'OD_JOURNEYS') {
    const matrix = aggregateHyderabadOdDemand(report, request);
    odUniqueSourceRecordCount = matrix.cells.reduce((total, cell) => total + cell.sourceRecordCount, 0);
    const sharedOdSourceIds = new Set<string>();
    for (const cell of matrix.cells) {
      const originCorridors = network.corridors.filter((corridor) => corridor.stationIds.includes(cell.originStationId));
      const destinationCorridors = network.corridors.filter((corridor) => corridor.stationIds.includes(cell.destinationStationId));
      for (const corridor of originCorridors) { const aggregate = get(corridor.corridorId); aggregate.origins += cell.passengerJourneyCount; cell.sourceRecordIds.forEach((id) => aggregate.originSourceIds.add(id)); addStation(aggregate, cell.originStationId, cell.passengerJourneyCount, 'ORIGIN'); const period = addPeriod(aggregate, cell.periodStartUtc); period.origins += cell.passengerJourneyCount; period.originRecords += cell.sourceRecordCount; }
      for (const corridor of destinationCorridors) { const aggregate = get(corridor.corridorId); aggregate.destinations += cell.passengerJourneyCount; cell.sourceRecordIds.forEach((id) => aggregate.destinationSourceIds.add(id)); addStation(aggregate, cell.destinationStationId, cell.passengerJourneyCount, 'DESTINATION'); const period = addPeriod(aggregate, cell.periodStartUtc); period.destinations += cell.passengerJourneyCount; period.destinationRecords += cell.sourceRecordCount; }
      if (network.stations.some((station) => (station.stationId === cell.originStationId || station.stationId === cell.destinationStationId) && station.routeIds.length > 1)) cell.sourceRecordIds.forEach((id) => sharedOdSourceIds.add(id));
    }
    sharedOdSourceCount = sharedOdSourceIds.size;
  } else if (measure === 'ROUTE_SEGMENT_PASSENGERS') {
    for (const record of records) {
      const corridor = network.corridors.find((item) => item.routeId === record.routeId);
      if (!corridor) throw new Error(`Route segment ${record.routeId ?? '(missing route)'} has no matching network corridor.`);
      const aggregate = get(corridor.corridorId); aggregate.observed += record.passengerCount; aggregate.sourceIds.add(record.recordId);
      if (record.fromStationId) aggregate.observedStationIds.add(record.fromStationId);
      if (record.toStationId) aggregate.observedStationIds.add(record.toStationId);
      addPeriod(aggregate, periodBounds(record, request).startUtc).observed += record.passengerCount;
    }
  } else {
    for (const record of records) {
      const stationId = record.stationId!;
      for (const corridor of network.corridors.filter((item) => item.stationIds.includes(stationId))) {
        const aggregate = get(corridor.corridorId); aggregate.observed += record.passengerCount; aggregate.sourceIds.add(record.recordId); addStation(aggregate, stationId, record.passengerCount);
        addPeriod(aggregate, periodBounds(record, request).startUtc).observed += record.passengerCount;
      }
    }
  }

  const result: CorridorDemandSummary[] = network.corridors.map((corridor) => {
    const aggregate = summaries.get(corridor.corridorId);
    const stationContributions = [...(aggregate?.stations.values() ?? [])].sort((left, right) => right.observedValue - left.observedValue || left.stationId.localeCompare(right.stationId));
    return {
      corridorId: corridor.corridorId, corridorName: corridor.corridorName, measurementType: measure,
      observedValue: measure === 'OD_JOURNEYS' || !aggregate || aggregate.sourceIds.size === 0 ? null : aggregate.observed,
      odOriginEndpointJourneys: measure === 'OD_JOURNEYS' && aggregate?.originSourceIds.size ? aggregate.origins : null,
      odDestinationEndpointJourneys: measure === 'OD_JOURNEYS' && aggregate?.destinationSourceIds.size ? aggregate.destinations : null,
      stationsWithObservations: aggregate?.observedStationIds.size ?? 0,
      totalCorridorStations: corridor.stationIds.length,
      sharedStationIds: corridor.stationIds.filter((stationId) => (network.stations.find((station) => station.stationId === stationId)?.routeIds.length ?? 0) > 1),
      stationContributions, metadata,
    };
  });
  const timeSeries: CorridorTimeSeries[] = [];
  for (const corridor of network.corridors) for (const [periodStartUtc, values] of summaries.get(corridor.corridorId)?.periods ?? []) {
    const periodEndUtc = request.unit === 'CUSTOM_WINDOW' ? new Date(Date.parse(request.windowEndUtc!)).toISOString() : hyderabadLocalBucketBoundsUtc(periodStartUtc, request.unit).endUtc;
    timeSeries.push({ corridorId: corridor.corridorId, periodStartUtc, periodEndUtc, measurementType: measure, observedValue: measure === 'OD_JOURNEYS' ? null : values.observed, odOriginEndpointJourneys: measure === 'OD_JOURNEYS' && values.originRecords ? values.origins : null, odDestinationEndpointJourneys: measure === 'OD_JOURNEYS' && values.destinationRecords ? values.destinations : null, metadata });
  }
  timeSeries.sort((left, right) => left.corridorId.localeCompare(right.corridorId) || comparePeriod(left, right));
  const coveredStationIds = new Set(result.flatMap((entry) => summaries.get(entry.corridorId) ? [...summaries.get(entry.corridorId)!.observedStationIds] : []));
  const stationRecords = records.filter((record) => Boolean(record.stationId));
  const sharedRecords = measure === 'OD_JOURNEYS' ? sharedOdSourceCount : records.filter((record) => {
    const ids = measure === 'ROUTE_SEGMENT_PASSENGERS' ? [record.fromStationId, record.toStationId] : [record.stationId];
    return ids.some((stationId) => stationId && stationInfo(network, stationId).routeIds.length > 1);
  }).length;
  const quality = qualityMetrics(network, coveredStationIds, measure === 'OD_JOURNEYS' ? records : stationRecords, [report], records.filter((record) => record.passengerCount === 0).length, sharedRecords, measure === 'OD_JOURNEYS' ? report.missingIntervalCount : missingIntervals(stationRecords, report.metadata.granularityMinutes));
  const networkValue = measure === 'OD_JOURNEYS' || measure === 'ROUTE_SEGMENT_PASSENGERS' || records.length === 0 ? null
    : [...new Map(records.map((record) => [record.recordId, record])).values()].reduce((total, record) => total + record.passengerCount, 0);
  return { summaries: result, timeSeries, quality, networkWideDistinctObservedValue: networkValue, networkWideUniqueSourceRecordCount: measure === 'OD_JOURNEYS' ? odUniqueSourceRecordCount : records.length, metadata, corridorTotalsMayOverlapAtSharedStations: measure !== 'ROUTE_SEGMENT_PASSENGERS' };
}
