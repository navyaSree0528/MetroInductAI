import type { GtfsFeedMetadata, GtfsRoutePattern, GtfsServiceCalendar, GtfsValidationReport } from './gtfs';

export type MetroNetworkIssueSeverity = 'ERROR' | 'WARNING';
export type MetroNetworkModelStatus = 'VALID' | 'VALID_WITH_WARNINGS' | 'INVALID';

export interface MetroNetworkModelIssue {
  severity: MetroNetworkIssueSeverity;
  code: string;
  reference: string;
  message: string;
}

export interface MetroStationPosition {
  routeId: string;
  directionId: string | null;
  routePatternId: string;
  position: number;
}

export interface MetroStation {
  stationId: string;
  name: string;
  platformStopIds: string[];
  routeIds: string[];
  positions: MetroStationPosition[];
  interchange: boolean;
  interchangeEvidence: 'SHARED_GTFS_PARENT_STATION_ID' | null;
}

export interface MetroRoutePattern {
  patternId: string;
  routeId: string;
  directionId: string | null;
  orderedStationIds: string[];
  platformStopSequenceVariants: string[][];
  originStationId: string;
  terminalStationId: string;
  tripIds: string[];
  serviceTripCounts: Record<string, number>;
  scheduledTripCount: number;
  shapeIds: string[];
  variationKind: GtfsRoutePattern['variationKind'];
}

export interface MetroDirection {
  directionKey: string;
  routeId: string;
  directionId: string | null;
  routePatternIds: string[];
  originStationIds: string[];
  terminalStationIds: string[];
  tripIds: string[];
}

export interface MetroCorridor {
  corridorId: string;
  routeId: string;
  /** GTFS route short name where available, otherwise the source route ID. */
  corridorName: string;
  sourceRouteLongName: string | null;
  stationIds: string[];
  stationCount: number;
  directionIds: Array<string | null>;
  routePatternIds: string[];
  scheduledTripCount: number;
  serviceTripCounts: Record<string, number>;
  /** Each sequence retains its route-pattern and direction context. */
  orderedStationSequences: Array<{ routePatternId: string; directionId: string | null; stationIds: string[] }>;
}

export interface StationConnection {
  connectionId: string;
  fromStationId: string;
  toStationId: string;
  routeId: string;
  directionId: string | null;
  routePatternIds: string[];
  scheduledTripCountByPattern: Record<string, number>;
}

export interface MetroNetworkGraph {
  feed: GtfsFeedMetadata;
  sourceValidation: GtfsValidationReport;
  status: MetroNetworkModelStatus;
  issues: MetroNetworkModelIssue[];
  stations: MetroStation[];
  corridors: MetroCorridor[];
  directions: MetroDirection[];
  routePatterns: MetroRoutePattern[];
  connections: StationConnection[];
  interchangeStationIds: string[];
  serviceCalendars: GtfsServiceCalendar[];
  shapePointCount: number;
}
