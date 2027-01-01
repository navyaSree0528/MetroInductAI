/** Typed, source-preserving contracts for a static GTFS network snapshot. */

export type GtfsValidationSeverity = 'ERROR' | 'WARNING';
export type GtfsValidationStatus = 'VALID' | 'VALID_WITH_WARNINGS' | 'INVALID';
export type GtfsDirectionId = string;

export interface GtfsValidationIssue {
  severity: GtfsValidationSeverity;
  code: string;
  file: string;
  row: number | null;
  message: string;
}

export interface GtfsFileValidationSummary {
  file: string;
  required: boolean;
  present: boolean;
  totalRows: number;
  acceptedRows: number;
  rejectedRows: number;
}

export interface GtfsValidationReport {
  status: GtfsValidationStatus;
  acceptedRecordCount: number;
  rejectedRecordCount: number;
  errorCount: number;
  warningCount: number;
  files: GtfsFileValidationSummary[];
  issues: GtfsValidationIssue[];
}

export interface GtfsFeedMetadata {
  publisherName: string | null;
  publisherUrl: string | null;
  language: string | null;
  feedStartDate: string | null;
  feedEndDate: string | null;
  timezone: string;
  agencyId: string;
  agencyName: string;
  agencyUrl: string | null;
}

export interface GtfsRoute {
  routeId: string;
  agencyId: string | null;
  shortName: string | null;
  longName: string | null;
  routeType: number;
  color: string | null;
  textColor: string | null;
}

export interface GtfsParentStation {
  stationId: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  platformStopIds: string[];
}

export interface GtfsPlatformStop {
  stopId: string;
  name: string;
  parentStationId: string;
  platformCode: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface GtfsStationPlatformRelationship {
  stationId: string;
  platformStopId: string;
  platformCode: string | null;
}

export interface GtfsServiceCalendar {
  serviceId: string;
  weekdays: {
    monday: boolean;
    tuesday: boolean;
    wednesday: boolean;
    thursday: boolean;
    friday: boolean;
    saturday: boolean;
    sunday: boolean;
  };
  startDate: string;
  endDate: string;
  scheduledTripCount: number;
}

export interface GtfsScheduledStopTime {
  tripId: string;
  stopSequence: number;
  platformStopId: string;
  stationId: string;
  arrivalTime: string | null;
  departureTime: string | null;
  arrivalSecondsAfterServiceDayStart: number | null;
  departureSecondsAfterServiceDayStart: number | null;
  timepoint: boolean | null;
  shapeDistanceTravelled: number | null;
}

export interface GtfsTrip {
  tripId: string;
  routeId: string;
  serviceId: string;
  directionId: GtfsDirectionId | null;
  headsign: string | null;
  blockId: string | null;
  shapeId: string | null;
  routePatternId: string | null;
}

export interface GtfsRoutePattern {
  patternId: string;
  routeId: string;
  directionId: GtfsDirectionId | null;
  /** Parent-station identifiers in the exact scheduled order. */
  orderedStationIds: string[];
  /** Platform-level variants are retained even when their station path is shared. */
  platformStopSequenceVariants: string[][];
  tripIds: string[];
  serviceTripCounts: Record<string, number>;
  shapeIds: string[];
  scheduledTripCount: number;
  variationKind: 'STANDARD' | 'VARIANT' | 'SHORT_TURN_CANDIDATE';
}

export interface GtfsRouteShapePoint {
  shapeId: string;
  latitude: number;
  longitude: number;
  sequence: number;
  distanceTravelled: number | null;
}

export interface HyderabadGtfsNetwork {
  metadata: GtfsFeedMetadata;
  routes: GtfsRoute[];
  parentStations: GtfsParentStation[];
  platformStops: GtfsPlatformStop[];
  stationPlatformRelationships: GtfsStationPlatformRelationship[];
  trips: GtfsTrip[];
  routePatterns: GtfsRoutePattern[];
  serviceCalendars: GtfsServiceCalendar[];
  scheduledStopTimes: GtfsScheduledStopTime[];
  routeShapes: GtfsRouteShapePoint[];
  validation: GtfsValidationReport;
}
