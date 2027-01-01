import type { MetroNetworkGraph, StationConnection } from '../types/metroNetwork';
import type {
  ApprovedOdRouteAssignment,
  DemandAggregationMetadata,
  DirectedSegmentFlowSummary,
  DirectionCandidateDemandSummary,
  HyderabadDemandIngestionReport,
  HyderabadOdAssignedFlowAnalysis,
  HyderabadOdAggregationRequest,
  HyderabadOdRouteCandidateAnalysis,
  OdRouteCandidateStatus,
  OdRoutePathCandidate,
  HyderabadSegmentFlowAnalysis,
} from '../types/hyderabadDemand';
import { hyderabadLocalBucketBoundsUtc } from './hyderabadOdDemandProcessing';

interface CandidateOptions {
  request: HyderabadOdAggregationRequest;
  expectedNetworkSnapshotReference: string;
  maximumCandidatePathsPerJourney?: number;
}

function validateWindow(request: HyderabadOdAggregationRequest) {
  const parse = (value: string | undefined) => {
    if (value === undefined) return null;
    const result = Date.parse(value);
    if (!Number.isFinite(result) || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) throw new RangeError('Analysis window bounds must be valid timezone-qualified timestamps.');
    return result;
  };
  const start = parse(request.windowStartUtc);
  const end = parse(request.windowEndUtc);
  if ((start === null) !== (end === null)) throw new RangeError('Both analysis window bounds must be provided together.');
  if (request.unit === 'CUSTOM_WINDOW' && start === null) throw new RangeError('Custom-window analysis needs explicit UTC boundaries.');
  if (start !== null && end !== null && start >= end) throw new RangeError('Analysis window start must be earlier than the exclusive end.');
  return { start, end };
}

function inWindow(timestampUtc: string, bounds: { start: number | null; end: number | null }) {
  const time = Date.parse(timestampUtc);
  return (bounds.start === null || time >= bounds.start) && (bounds.end === null || time < bounds.end);
}

function periodFor(timestampUtc: string, request: HyderabadOdAggregationRequest) {
  if (request.unit === 'CUSTOM_WINDOW') return { startUtc: new Date(Date.parse(request.windowStartUtc!)).toISOString(), endUtc: new Date(Date.parse(request.windowEndUtc!)).toISOString() };
  return hyderabadLocalBucketBoundsUtc(timestampUtc, request.unit);
}

function odMetadata(report: HyderabadDemandIngestionReport, method: DemandAggregationMetadata['aggregationMethod']): DemandAggregationMetadata {
  return {
    datasetIds: [report.metadata.datasetId],
    measurementTypes: ['OD_JOURNEYS'],
    observationIntervalMinutes: report.metadata.granularityMinutes,
    operatingTimezone: report.metadata.operatingTimezone,
    sourceReferences: [report.metadata.sourceReference],
    declaredOrigins: [report.metadata.declaredOrigin],
    sourceVerificationStatuses: [report.metadata.sourceVerificationStatus],
    validationStatus: report.qualityStatus,
    aggregationMethod: method,
    networkSnapshotReference: report.metadata.networkSnapshotReference,
    valueKind: 'DERIVED_FROM_OBSERVED_ROWS',
  };
}

function candidateId(recordId: string, segments: Array<{ connectionId: string; routePatternId: string }>) {
  return `${recordId}:${segments.map((segment) => `${segment.connectionId}@${segment.routePatternId}`).join('>')}`;
}

function discoverPaths(origin: string, destination: string, network: MetroNetworkGraph, maximum: number) {
  const adjacency = new Map<string, Array<{ edge: StationConnection; patternId: string }>>();
  for (const edge of network.connections) {
    for (const patternId of edge.routePatternIds) {
      const pattern = network.routePatterns.find((entry) => entry.patternId === patternId);
      const index = pattern?.orderedStationIds.indexOf(edge.fromStationId) ?? -1;
      if (!pattern || index < 0 || pattern.orderedStationIds[index + 1] !== edge.toStationId || pattern.routeId !== edge.routeId) continue;
      const list = adjacency.get(edge.fromStationId) ?? [];
      list.push({ edge, patternId });
      adjacency.set(edge.fromStationId, list);
    }
  }
  for (const list of adjacency.values()) list.sort((left, right) => left.edge.routeId.localeCompare(right.edge.routeId)
    || (left.edge.directionId ?? '').localeCompare(right.edge.directionId ?? '') || left.patternId.localeCompare(right.patternId) || left.edge.toStationId.localeCompare(right.edge.toStationId));

  const found = new Map<string, Omit<OdRoutePathCandidate, 'candidateId' | 'assignmentStatus'>>();
  let truncated = false;
  const visit = (stationId: string, visited: Set<string>, segments: OdRoutePathCandidate['segments']) => {
    if (found.size > maximum) { truncated = true; return; }
    if (stationId === destination) {
      const stationIds = [origin, ...segments.map((segment) => segment.toStationId)];
      const routeIds = [...new Set(segments.map((segment) => segment.routeId))];
      const directionIds = [...new Set(segments.map((segment) => segment.directionId))];
      const routePatternIds = [...new Set(segments.map((segment) => segment.routePatternId))];
      const interchangeStationIds = [...new Set(stationIds.filter((id) => network.stations.find((station) => station.stationId === id)?.interchange))];
      const signature = JSON.stringify(segments.map((segment) => [segment.connectionId, segment.routePatternId]));
      found.set(signature, { originStationId: origin, destinationStationId: destination, orderedStationIds: stationIds, routeIds, directionIds, routePatternIds, interchangeStationIds, segments: [...segments] });
      if (found.size > maximum) truncated = true;
      return;
    }
    if (segments.length >= Math.max(0, network.stations.length - 1)) return;
    for (const { edge, patternId } of adjacency.get(stationId) ?? []) {
      if (visited.has(edge.toStationId)) continue;
      const next = new Set(visited).add(edge.toStationId);
      visit(edge.toStationId, next, [...segments, {
        connectionId: edge.connectionId,
        fromStationId: edge.fromStationId,
        toStationId: edge.toStationId,
        routeId: edge.routeId,
        directionId: edge.directionId,
        routePatternId: patternId,
      }]);
      if (found.size > maximum) return;
    }
  };
  if (origin !== destination && network.stations.some((station) => station.stationId === origin) && network.stations.some((station) => station.stationId === destination)) visit(origin, new Set([origin]), []);
  return { candidates: [...found.values()].slice(0, maximum), truncated };
}

/** Finds GTFS-consistent directed path candidates. It never claims a passenger chose a candidate. */
export function discoverHyderabadOdRouteCandidates(
  report: HyderabadDemandIngestionReport,
  network: MetroNetworkGraph,
  options: CandidateOptions,
): HyderabadOdRouteCandidateAnalysis {
  if (report.metadata.measurementType !== 'OD_JOURNEYS') throw new TypeError('Route candidate discovery requires OD_JOURNEYS input.');
  if (!Number.isInteger(options.maximumCandidatePathsPerJourney ?? 50) || (options.maximumCandidatePathsPerJourney ?? 50) < 1) throw new RangeError('Maximum candidate paths must be a positive integer.');
  const bounds = validateWindow(options.request);
  const maximum = options.maximumCandidatePathsPerJourney ?? 50;
  const base = {
    sourceDatasetId: report.metadata.datasetId,
    networkSnapshotReference: report.metadata.networkSnapshotReference,
    measurementType: 'OD_JOURNEYS' as const,
    totalOdJourneys: 0,
    candidateJourneyCount: 0,
    unresolvedJourneyCount: 0,
    ambiguousJourneyCount: 0,
    noPathJourneyCount: 0,
    invalidJourneyCount: report.rejectedRows,
    candidatePathCount: 0,
    uniqueCandidatePathCount: 0,
    assignmentCoveragePercent: 0,
    candidatePathCoveragePercent: null,
    directionCandidateCoveragePercent: null,
    segmentCandidateCoveragePercent: null,
    missingIntervalCount: report.missingIntervalCount,
    records: [] as HyderabadOdRouteCandidateAnalysis['records'],
    warnings: ['GTFS describes scheduled paths, not the route or direction actually selected by a passenger. Candidate paths are not assignments.', 'Cross-route transitions at shared parent stations are structural candidates; this snapshot does not validate transfer availability or transfer time.', ...report.warnings],
  };
  if (report.metadata.networkSnapshotReference !== options.expectedNetworkSnapshotReference) {
    return { ...base, analysisStatus: 'BLOCKED_NETWORK_SNAPSHOT_MISMATCH', warnings: [...base.warnings, 'The demand import GTFS snapshot reference does not match the network snapshot supplied for candidate discovery.'] };
  }
  if (network.status === 'INVALID') return { ...base, analysisStatus: 'BLOCKED_INVALID_NETWORK', warnings: [...base.warnings, 'Candidate discovery is blocked because the supplied GTFS network model is invalid.'] };
  if (report.qualityStatus === 'INVALID') return { ...base, analysisStatus: 'BLOCKED_INVALID_DATASET', warnings: [...base.warnings, 'OD candidate discovery is blocked until invalid and duplicate rows are corrected.'] };
  const records = report.acceptedRecords.filter((record) => record.measurementType === 'OD_JOURNEYS' && record.sourceDatasetId === report.metadata.datasetId && inWindow(record.timestampUtc, bounds));
  const output: HyderabadOdRouteCandidateAnalysis['records'] = [];
  const uniquePaths = new Set<string>();
  for (const record of records) {
    const discovered = discoverPaths(record.originStationId ?? '', record.destinationStationId ?? '', network, maximum);
    const candidates = discovered.candidates.map((candidate) => ({
      ...candidate,
      candidateId: candidateId(record.recordId, candidate.segments),
      assignmentStatus: 'CANDIDATE_ONLY_NOT_ASSIGNED' as const,
    }));
    candidates.forEach((candidate) => uniquePaths.add(JSON.stringify(candidate.segments.map((segment) => [segment.connectionId, segment.routePatternId]))));
    const status: OdRouteCandidateStatus = discovered.truncated ? 'CANDIDATE_LIMIT_REACHED'
      : candidates.length > 1 ? 'AMBIGUOUS' : candidates.length === 1 ? 'UNRESOLVED_SINGLE_CANDIDATE' : 'NO_GTFS_PATH';
    output.push({ sourceRecordId: record.recordId, sourceRow: record.sourceRow, timestampUtc: record.timestampUtc, passengerJourneyCount: record.passengerCount, status, candidates });
  }
  const candidateJourneyCount = output.filter((record) => record.candidates.length > 0).length;
  const directionCandidateJourneyCount = output.filter((record) => record.candidates.some((candidate) => candidate.directionIds.some((directionId) => directionId !== null))).length;
  const segmentCandidateJourneyCount = output.filter((record) => record.candidates.some((candidate) => candidate.segments.length > 0)).length;
  const ambiguousJourneyCount = output.filter((record) => record.status === 'AMBIGUOUS' || record.status === 'CANDIDATE_LIMIT_REACHED').length;
  const noPathJourneyCount = output.filter((record) => record.status === 'NO_GTFS_PATH').length;
  const candidatePathCount = output.reduce((total, record) => total + record.candidates.length, 0);
  return {
    ...base,
    analysisStatus: output.length ? 'AVAILABLE' : 'NO_VALID_OD_RECORDS',
    totalOdJourneys: output.length,
    candidateJourneyCount,
    unresolvedJourneyCount: output.length,
    ambiguousJourneyCount,
    noPathJourneyCount,
    candidatePathCount,
    uniqueCandidatePathCount: uniquePaths.size,
    candidatePathCoveragePercent: output.length ? Math.round(candidateJourneyCount / output.length * 10_000) / 100 : null,
    directionCandidateCoveragePercent: output.length ? Math.round(directionCandidateJourneyCount / output.length * 10_000) / 100 : null,
    segmentCandidateCoveragePercent: output.length ? Math.round(segmentCandidateJourneyCount / output.length * 10_000) / 100 : null,
    records: output,
  };
}

/** Candidate counts can overlap and are deliberately labelled as candidate-only, never assigned demand. */
export function summarizeDirectionCandidates(analysis: HyderabadOdRouteCandidateAnalysis, request: HyderabadOdAggregationRequest): DirectionCandidateDemandSummary[] {
  const groups = new Map<string, DirectionCandidateDemandSummary>();
  const seenJourneyGroups = new Set<string>();
  for (const record of analysis.records) for (const candidate of record.candidates) for (const segment of candidate.segments) {
    const period = periodFor(record.timestampUtc, request);
    const groupKey = JSON.stringify([segment.routeId, segment.directionId, segment.routePatternId, period.startUtc]);
    const current = groups.get(groupKey) ?? { routeId: segment.routeId, directionId: segment.directionId, routePatternId: segment.routePatternId, periodStartUtc: period.startUtc, periodEndUtc: period.endUtc, candidateJourneyCount: 0, candidatePassengerJourneyCount: 0, candidateOnly: true as const };
    const journeyGroupKey = `${groupKey}:${record.sourceRecordId}`;
    if (!seenJourneyGroups.has(journeyGroupKey)) {
      current.candidateJourneyCount += 1;
      current.candidatePassengerJourneyCount += record.passengerJourneyCount;
      seenJourneyGroups.add(journeyGroupKey);
      groups.set(groupKey, current);
    }
  }
  return [...groups.values()].sort((left, right) => left.periodStartUtc.localeCompare(right.periodStartUtc) || left.routeId.localeCompare(right.routeId)
    || (left.directionId ?? '').localeCompare(right.directionId ?? '') || left.routePatternId.localeCompare(right.routePatternId));
}

function segmentMetadata(report: HyderabadDemandIngestionReport): DemandAggregationMetadata {
  return {
    datasetIds: [report.metadata.datasetId], measurementTypes: ['ROUTE_SEGMENT_PASSENGERS'], observationIntervalMinutes: report.metadata.granularityMinutes,
    operatingTimezone: report.metadata.operatingTimezone, sourceReferences: [report.metadata.sourceReference], declaredOrigins: [report.metadata.declaredOrigin],
    sourceVerificationStatuses: [report.metadata.sourceVerificationStatus], validationStatus: report.qualityStatus,
    aggregationMethod: 'EXPLICIT_ROUTE_SEGMENT_SUM', networkSnapshotReference: report.metadata.networkSnapshotReference, valueKind: 'OBSERVED',
  };
}

/** Direct source route-segment measurements only. Missing directed connection-periods are null/unknown. */
export function aggregateHyderabadDirectedSegmentFlows(
  report: HyderabadDemandIngestionReport,
  network: MetroNetworkGraph,
  request: HyderabadOdAggregationRequest,
  expectedNetworkSnapshotReference: string,
): HyderabadSegmentFlowAnalysis {
  if (report.metadata.measurementType !== 'ROUTE_SEGMENT_PASSENGERS') throw new TypeError('Directed segment flow aggregation requires ROUTE_SEGMENT_PASSENGERS input.');
  const bounds = validateWindow(request);
  const base = { sourceDatasetId: report.metadata.datasetId, totalSegmentObservations: 0, directedConnectionsWithObservations: 0, directedConnectionsWithoutObservations: 0, segmentCoveragePercent: null, missingIntervalCount: report.missingIntervalCount, explicitZeroObservations: 0, invalidJourneyCount: report.rejectedRows, flows: [] as DirectedSegmentFlowSummary[], warnings: [] as string[] };
    if (report.metadata.networkSnapshotReference !== expectedNetworkSnapshotReference) return { ...base, analysisStatus: 'BLOCKED_NETWORK_SNAPSHOT_MISMATCH', warnings: ['The imported segment dataset and active GTFS snapshot references do not match.'] };
  if (network.status === 'INVALID') return { ...base, analysisStatus: 'BLOCKED_INVALID_NETWORK', warnings: ['Segment aggregation is blocked because the supplied GTFS network model is invalid.'] };
  if (report.qualityStatus === 'INVALID') return { ...base, analysisStatus: 'BLOCKED_INVALID_DATASET', warnings: ['Segment-flow aggregation is blocked until invalid and duplicate records are reviewed.'] };
  const records = report.acceptedRecords.filter((record) => record.measurementType === 'ROUTE_SEGMENT_PASSENGERS' && record.sourceDatasetId === report.metadata.datasetId && inWindow(record.timestampUtc, bounds));
  const periodMap = new Map<string, { startUtc: string; endUtc: string }>();
  for (const record of records) { const period = periodFor(record.timestampUtc, request); periodMap.set(period.startUtc, period); }
  const connectionGroups = new Map<string, StationConnection[]>();
  for (const connection of network.connections) {
    const key = JSON.stringify([connection.routeId, connection.fromStationId, connection.toStationId]);
    connectionGroups.set(key, [...(connectionGroups.get(key) ?? []), connection]);
  }
  const observations = new Map<string, { value: number; count: number; zeroes: number; sourceIds: Set<string> }>();
  for (const record of records) {
    const connectionKey = JSON.stringify([record.routeId, record.fromStationId, record.toStationId]);
    const connections = connectionGroups.get(connectionKey);
    if (!connections?.length) throw new Error(`Validated segment ${record.routeId}: ${record.fromStationId} → ${record.toStationId} is absent from this GTFS snapshot.`);
    const period = periodFor(record.timestampUtc, request);
    const key = JSON.stringify([connectionKey, period.startUtc]);
    const current = observations.get(key) ?? { value: 0, count: 0, zeroes: 0, sourceIds: new Set<string>() };
    if (!current.sourceIds.has(record.recordId)) { current.value += record.passengerCount; current.count += 1; current.zeroes += record.passengerCount === 0 ? 1 : 0; current.sourceIds.add(record.recordId); }
    observations.set(key, current);
  }
  const metadata = segmentMetadata(report);
  const flows: DirectedSegmentFlowSummary[] = [];
  for (const [connectionKey, connections] of connectionGroups) for (const period of periodMap.values()) {
    const [routeId, fromStationId, toStationId] = JSON.parse(connectionKey) as [string, string, string];
    const found = observations.get(JSON.stringify([connectionKey, period.startUtc]));
    flows.push({
      segmentKey: `${routeId}:${fromStationId}>${toStationId}:${period.startUtc}`,
      connectionIds: [...new Set(connections.map((connection) => connection.connectionId))],
      fromStationId, toStationId, routeId,
      directionIds: [...new Set(connections.map((connection) => connection.directionId))],
      directionMatchStatus: [...new Set(connections.map((connection) => connection.directionId))].length > 1
        ? 'AMBIGUOUS_GTFS_DIRECTIONS'
        : connections.some((connection) => connection.directionId !== null) ? 'UNIQUE_GTFS_DIRECTION' : 'NO_GTFS_DIRECTION',
      routePatternIds: [...new Set(connections.flatMap((connection) => connection.routePatternIds))],
      periodStartUtc: period.startUtc, periodEndUtc: period.endUtc,
      passengerFlowCount: found ? found.value : null,
      sourceRecordCount: found?.count ?? 0,
      sourceRecordIds: found ? [...found.sourceIds] : [],
      explicitZeroObservationCount: found?.zeroes ?? 0,
      assignmentMethod: 'DIRECT_REPORTED_ROUTE_SEGMENT_MEASUREMENT', provenance: metadata,
      assignmentEvidenceReferences: [],
    });
  }
  const observedConnectionIds = new Set<string>();
  for (const key of observations.keys()) {
    const connectionKey = JSON.parse(key)[0] as string;
    for (const connection of connectionGroups.get(connectionKey) ?? []) observedConnectionIds.add(connection.connectionId);
  }
  const connectionCount = network.connections.length;
  const withObservations = observedConnectionIds.size;
  return {
    ...base,
    analysisStatus: records.length ? 'AVAILABLE' : 'NO_VALID_SEGMENT_RECORDS',
    totalSegmentObservations: records.length,
    directedConnectionsWithObservations: withObservations,
    directedConnectionsWithoutObservations: Math.max(0, connectionCount - withObservations),
    segmentCoveragePercent: connectionCount ? Math.round(withObservations / connectionCount * 10_000) / 100 : null,
    explicitZeroObservations: records.filter((record) => record.passengerCount === 0).length,
    flows: flows.sort((left, right) => left.periodStartUtc.localeCompare(right.periodStartUtc) || left.routeId.localeCompare(right.routeId) || left.fromStationId.localeCompare(right.fromStationId)),
  };
}

/** Converts only externally validated path decisions into flows; alternative candidates are never split or summed. */
export function aggregateApprovedOdRouteAssignments(
  report: HyderabadDemandIngestionReport,
  analysis: HyderabadOdRouteCandidateAnalysis,
  assignments: ApprovedOdRouteAssignment[],
  request: HyderabadOdAggregationRequest,
): HyderabadOdAssignedFlowAnalysis {
  if (report.metadata.measurementType !== 'OD_JOURNEYS' || report.qualityStatus === 'INVALID') throw new Error('Approved OD assignment aggregation requires a non-invalid OD dataset.');
  if (analysis.analysisStatus !== 'AVAILABLE') throw new Error('Approved OD assignment aggregation requires an available candidate analysis.');
  const bounds = validateWindow(request);
  if (analysis.sourceDatasetId !== report.metadata.datasetId || analysis.networkSnapshotReference !== report.metadata.networkSnapshotReference) throw new Error('Candidate analysis does not match the source OD dataset and network snapshot.');
  const seen = new Set<string>();
  const flows = new Map<string, { recordIds: Set<string>; evidenceReferences: Set<string>; value: number; zeroes: number; connectionIds: Set<string>; from: string; to: string; route: string; direction: string | null; pattern: string; start: string; end: string }>();
  const recordById = new Map(report.acceptedRecords.map((record) => [record.recordId, record]));
  for (const assignment of assignments) {
    if (assignment.method !== 'VALIDATED_EXTERNAL_ROUTE_CHOICE_EVIDENCE' || assignment.sourceVerificationStatus !== 'VERIFIED' || !assignment.evidenceReference.trim() || !assignment.reviewerIdentity.trim() || !Number.isFinite(Date.parse(assignment.reviewedAt))) throw new Error('Each assigned OD journey needs verified external route-choice evidence, reviewer identity, and a valid review timestamp.');
    if (!report.metadata.networkSnapshotReference || assignment.networkSnapshotReference !== report.metadata.networkSnapshotReference) throw new Error('Assignment evidence must reference the same GTFS snapshot as the OD data.');
    if (seen.has(assignment.sourceRecordId)) throw new Error(`OD source record ${assignment.sourceRecordId} has duplicate route assignments.`);
    seen.add(assignment.sourceRecordId);
    const record = recordById.get(assignment.sourceRecordId);
    const routeRecord = analysis.records.find((candidate) => candidate.sourceRecordId === assignment.sourceRecordId);
    const candidate = routeRecord?.candidates.find((item) => item.candidateId === assignment.candidateId);
    if (!record || !candidate) throw new Error(`Approved route assignment ${assignment.candidateId} does not match an OD journey and discovered path candidate.`);
    if (!analysis.records.some((item) => item.sourceRecordId === assignment.sourceRecordId)) throw new Error(`OD source record ${assignment.sourceRecordId} is outside the candidate analysis window.`);
    if (!inWindow(record.timestampUtc, bounds)) throw new Error(`OD source record ${record.recordId} is outside the selected assignment window.`);
    const period = periodFor(record.timestampUtc, request);
    for (const segment of candidate.segments) {
      const key = JSON.stringify([segment.routeId, segment.fromStationId, segment.toStationId, period.startUtc, segment.routePatternId]);
      const current = flows.get(key) ?? { recordIds: new Set<string>(), evidenceReferences: new Set<string>(), value: 0, zeroes: 0, connectionIds: new Set<string>(), from: segment.fromStationId, to: segment.toStationId, route: segment.routeId, direction: segment.directionId, pattern: segment.routePatternId, start: period.startUtc, end: period.endUtc };
      current.evidenceReferences.add(assignment.evidenceReference);
      if (!current.recordIds.has(record.recordId)) { current.recordIds.add(record.recordId); current.value += record.passengerCount; current.zeroes += record.passengerCount === 0 ? 1 : 0; current.connectionIds.add(segment.connectionId); }
      flows.set(key, current);
    }
  }
  const assignedFlowRows = [...flows.values()].map((flow) => ({ segmentKey: `${flow.route}:${flow.from}>${flow.to}:${flow.start}:${flow.pattern}`, connectionIds: [...flow.connectionIds], fromStationId: flow.from, toStationId: flow.to, routeId: flow.route, directionIds: [flow.direction], directionMatchStatus: flow.direction === null ? 'NO_GTFS_DIRECTION' as const : 'UNIQUE_GTFS_DIRECTION' as const, routePatternIds: [flow.pattern], periodStartUtc: flow.start, periodEndUtc: flow.end, passengerFlowCount: flow.value, sourceRecordCount: flow.recordIds.size, sourceRecordIds: [...flow.recordIds], explicitZeroObservationCount: flow.zeroes, assignmentMethod: 'VALIDATED_EXTERNAL_ROUTE_CHOICE_EVIDENCE' as const, assignmentEvidenceReferences: [...flow.evidenceReferences], provenance: odMetadata(report, 'VALIDATED_OD_ROUTE_ASSIGNMENT') }))
    .sort((left, right) => left.periodStartUtc.localeCompare(right.periodStartUtc) || left.routeId.localeCompare(right.routeId) || left.fromStationId.localeCompare(right.fromStationId));
  const totalOdJourneys = analysis.records.length;
  const assignedJourneys = analysis.records.filter((item) => seen.has(item.sourceRecordId));
  const percent = (count: number) => totalOdJourneys ? Math.round(count / totalOdJourneys * 10_000) / 100 : null;
  return {
    sourceDatasetId: report.metadata.datasetId,
    networkSnapshotReference: report.metadata.networkSnapshotReference,
    totalOdJourneys,
    assignedJourneyCount: assignedJourneys.length,
    unresolvedJourneyCount: totalOdJourneys - assignedJourneys.length,
    ambiguousJourneyCount: analysis.ambiguousJourneyCount,
    invalidJourneyCount: analysis.invalidJourneyCount,
    uniqueCandidatePathCount: analysis.uniqueCandidatePathCount,
    routeAssignmentCoveragePercent: percent(assignedJourneys.length),
    directionCoveragePercent: percent(assignedJourneys.filter((item) => item.candidates.some((candidate) => candidate.directionIds.some((directionId) => directionId !== null))).length),
    segmentCoveragePercent: percent(assignedJourneys.filter((item) => item.candidates.some((candidate) => candidate.segments.length > 0)).length),
    missingIntervalCount: analysis.missingIntervalCount,
    flows: assignedFlowRows,
    warnings: [...analysis.warnings, 'Assigned flows are derived only from externally validated route-choice evidence. Source OD counts remain separate from train occupancy.'],
  };
}
