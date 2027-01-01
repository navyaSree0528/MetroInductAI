import type { HyderabadGtfsNetwork, GtfsRoutePattern } from '../types/gtfs';
import type {
  MetroCorridor,
  MetroDirection,
  MetroNetworkGraph,
  MetroNetworkModelIssue,
  MetroRoutePattern,
  MetroStation,
  StationConnection,
} from '../types/metroNetwork';

function directionKey(routeId: string, directionId: string | null): string {
  return `${routeId}:${directionId === null ? 'unspecified' : encodeURIComponent(directionId)}`;
}

function stableUnique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function validatePattern(
  pattern: GtfsRoutePattern,
  network: HyderabadGtfsNetwork,
  knownPatternIds: Set<string>,
  issues: MetroNetworkModelIssue[],
): MetroRoutePattern | null {
  const reference = pattern.patternId;
  let valid = true;
  const report = (code: string, message: string) => {
    issues.push({ severity: 'ERROR', code, reference, message });
    valid = false;
  };
  if (knownPatternIds.has(pattern.patternId)) report('DUPLICATE_PATTERN_ID', 'Route pattern identifiers must be unique.');
  knownPatternIds.add(pattern.patternId);
  if (!network.routes.some((route) => route.routeId === pattern.routeId)) report('PATTERN_UNKNOWN_ROUTE', `Route ${pattern.routeId} is not in the validated feed.`);
  if (pattern.orderedStationIds.length < 2) report('PATTERN_TOO_SHORT', 'A route pattern must contain at least two ordered station positions.');
  const stationIds = new Set(network.parentStations.map((station) => station.stationId));
  for (const stationId of pattern.orderedStationIds) {
    if (!stationIds.has(stationId)) report('PATTERN_UNKNOWN_STATION', `Station ${stationId} is not a validated parent station.`);
  }
  if (pattern.platformStopSequenceVariants.length === 0) report('PATTERN_MISSING_PLATFORM_PATH', 'A route pattern must retain at least one source platform-stop path.');
  const platformById = new Map(network.platformStops.map((platform) => [platform.stopId, platform]));
  for (const [variantIndex, sequence] of pattern.platformStopSequenceVariants.entries()) {
    if (sequence.length !== pattern.orderedStationIds.length) {
      report('PLATFORM_SEQUENCE_LENGTH_MISMATCH', `Platform path variant ${variantIndex + 1} does not match the station sequence length.`);
      continue;
    }
    sequence.forEach((platformStopId, position) => {
      const platform = platformById.get(platformStopId);
      if (!platform) report('PATTERN_UNKNOWN_PLATFORM', `Platform stop ${platformStopId} is not in the validated feed.`);
      else if (platform.parentStationId !== pattern.orderedStationIds[position]) {
        report('PLATFORM_STATION_MISMATCH', `Platform stop ${platformStopId} does not map to station ${pattern.orderedStationIds[position]} at position ${position + 1}.`);
      }
    });
  }
  const tripById = new Map(network.trips.map((trip) => [trip.tripId, trip]));
  if (pattern.tripIds.length !== pattern.scheduledTripCount) report('PATTERN_TRIP_COUNT_MISMATCH', 'Pattern scheduledTripCount does not equal its associated trip ID count.');
  for (const tripId of pattern.tripIds) {
    const trip = tripById.get(tripId);
    if (!trip || trip.routeId !== pattern.routeId || trip.directionId !== pattern.directionId || trip.routePatternId !== pattern.patternId) {
      report('PATTERN_TRIP_REFERENCE_MISMATCH', `Trip ${tripId} does not refer back to this route, direction and pattern.`);
    }
  }
  return valid ? {
    patternId: pattern.patternId,
    routeId: pattern.routeId,
    directionId: pattern.directionId,
    orderedStationIds: [...pattern.orderedStationIds],
    platformStopSequenceVariants: pattern.platformStopSequenceVariants.map((sequence) => [...sequence]),
    originStationId: pattern.orderedStationIds[0],
    terminalStationId: pattern.orderedStationIds[pattern.orderedStationIds.length - 1],
    tripIds: [...pattern.tripIds],
    serviceTripCounts: { ...pattern.serviceTripCounts },
    scheduledTripCount: pattern.scheduledTripCount,
    shapeIds: [...pattern.shapeIds],
    variationKind: pattern.variationKind,
  } : null;
}

/** Builds canonical station/corridor/direction and directed connectivity models from validated GTFS only. */
export function buildHyderabadMetroNetworkModel(network: HyderabadGtfsNetwork): MetroNetworkGraph {
  const issues: MetroNetworkModelIssue[] = [];
  const knownPatternIds = new Set<string>();
  const routePatterns = network.routePatterns
    .map((pattern) => validatePattern(pattern, network, knownPatternIds, issues))
    .filter((pattern): pattern is MetroRoutePattern => pattern !== null);
  const patternsByRoute = new Map<string, MetroRoutePattern[]>();
  const patternsByDirection = new Map<string, MetroRoutePattern[]>();
  for (const pattern of routePatterns) {
    const routePatternsForId = patternsByRoute.get(pattern.routeId) ?? [];
    routePatternsForId.push(pattern);
    patternsByRoute.set(pattern.routeId, routePatternsForId);
    const key = directionKey(pattern.routeId, pattern.directionId);
    const directionalPatterns = patternsByDirection.get(key) ?? [];
    directionalPatterns.push(pattern);
    patternsByDirection.set(key, directionalPatterns);
  }

  const routeIdsByStation = new Map<string, Set<string>>();
  const positionsByStation = new Map<string, MetroStation['positions']>();
  for (const pattern of routePatterns) {
    pattern.orderedStationIds.forEach((stationId, index) => {
      const routes = routeIdsByStation.get(stationId) ?? new Set<string>();
      routes.add(pattern.routeId);
      routeIdsByStation.set(stationId, routes);
      const positions = positionsByStation.get(stationId) ?? [];
      positions.push({ routeId: pattern.routeId, directionId: pattern.directionId, routePatternId: pattern.patternId, position: index + 1 });
      positionsByStation.set(stationId, positions);
    });
  }
  const stations: MetroStation[] = network.parentStations.map((station) => {
    const routeIds = [...(routeIdsByStation.get(station.stationId) ?? new Set<string>())].sort();
    return {
      stationId: station.stationId,
      name: station.name,
      platformStopIds: [...station.platformStopIds],
      routeIds,
      positions: positionsByStation.get(station.stationId) ?? [],
      interchange: routeIds.length > 1,
      interchangeEvidence: routeIds.length > 1 ? 'SHARED_GTFS_PARENT_STATION_ID' : null,
    };
  });

  const corridors: MetroCorridor[] = network.routes.map((route) => {
    const routeSpecificPatterns = patternsByRoute.get(route.routeId) ?? [];
    if (routeSpecificPatterns.length === 0) issues.push({ severity: 'WARNING', code: 'ROUTE_WITHOUT_PATTERN', reference: route.routeId, message: 'This GTFS route has no validated route patterns.' });
    const stationIds = stableUnique(routeSpecificPatterns.flatMap((pattern) => pattern.orderedStationIds));
    const serviceTripCounts: Record<string, number> = {};
    routeSpecificPatterns.forEach((pattern) => Object.entries(pattern.serviceTripCounts).forEach(([serviceId, count]) => {
      serviceTripCounts[serviceId] = (serviceTripCounts[serviceId] ?? 0) + count;
    }));
    return {
      corridorId: route.routeId,
      routeId: route.routeId,
      corridorName: route.shortName ?? route.routeId,
      sourceRouteLongName: route.longName,
      stationIds,
      stationCount: stationIds.length,
      directionIds: stableUnique(routeSpecificPatterns.map((pattern) => pattern.directionId === null ? '' : pattern.directionId)).map((id) => id || null),
      routePatternIds: routeSpecificPatterns.map((pattern) => pattern.patternId),
      scheduledTripCount: routeSpecificPatterns.reduce((sum, pattern) => sum + pattern.scheduledTripCount, 0),
      serviceTripCounts,
      orderedStationSequences: routeSpecificPatterns.map((pattern) => ({ routePatternId: pattern.patternId, directionId: pattern.directionId, stationIds: [...pattern.orderedStationIds] })),
    };
  });

  const directions: MetroDirection[] = [...patternsByDirection.entries()].map(([key, patterns]) => ({
    directionKey: key,
    routeId: patterns[0].routeId,
    directionId: patterns[0].directionId,
    routePatternIds: patterns.map((pattern) => pattern.patternId),
    originStationIds: stableUnique(patterns.map((pattern) => pattern.originStationId)),
    terminalStationIds: stableUnique(patterns.map((pattern) => pattern.terminalStationId)),
    tripIds: patterns.flatMap((pattern) => pattern.tripIds),
  }));

  const connectionsByKey = new Map<string, StationConnection>();
  for (const pattern of routePatterns) {
    for (let index = 0; index < pattern.orderedStationIds.length - 1; index += 1) {
      const fromStationId = pattern.orderedStationIds[index];
      const toStationId = pattern.orderedStationIds[index + 1];
      const key = JSON.stringify([pattern.routeId, pattern.directionId, fromStationId, toStationId]);
      const connection = connectionsByKey.get(key) ?? {
        connectionId: `connection:${encodeURIComponent(pattern.routeId)}:${encodeURIComponent(pattern.directionId ?? 'unspecified')}:${encodeURIComponent(fromStationId)}:${encodeURIComponent(toStationId)}`,
        fromStationId,
        toStationId,
        routeId: pattern.routeId,
        directionId: pattern.directionId,
        routePatternIds: [],
        scheduledTripCountByPattern: {},
      };
      connection.routePatternIds.push(pattern.patternId);
      connection.scheduledTripCountByPattern[pattern.patternId] = pattern.scheduledTripCount;
      connectionsByKey.set(key, connection);
    }
  }
  const connections = [...connectionsByKey.values()].map((connection) => ({
    ...connection,
    routePatternIds: stableUnique(connection.routePatternIds),
  }));

  const interchangeStationIds = stations.filter((station) => station.interchange).map((station) => station.stationId);
  const errorCount = issues.filter((entry) => entry.severity === 'ERROR').length;
  const warningCount = issues.filter((entry) => entry.severity === 'WARNING').length;
  const sourceInvalid = network.validation.status === 'INVALID';
  const status = sourceInvalid || errorCount > 0
    ? 'INVALID'
    : network.validation.status === 'VALID_WITH_WARNINGS' || warningCount > 0
      ? 'VALID_WITH_WARNINGS'
      : 'VALID';

  return {
    feed: { ...network.metadata },
    sourceValidation: {
      ...network.validation,
      files: network.validation.files.map((file) => ({ ...file })),
      issues: network.validation.issues.map((issue) => ({ ...issue })),
    },
    status,
    issues,
    stations,
    corridors,
    directions,
    routePatterns,
    connections,
    interchangeStationIds,
    serviceCalendars: network.serviceCalendars.map((calendar) => ({ ...calendar, weekdays: { ...calendar.weekdays } })),
    shapePointCount: network.routeShapes.length,
  };
}
