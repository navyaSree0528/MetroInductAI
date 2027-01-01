/** Explicit timetable contracts. These records are separate from the app's period-level induction plan. */
export type RailwayScheduleStatus = 'RECORDED' | 'PROPOSED' | 'SIMULATED';
export type RailwayScheduleProvenance = 'VERIFIED_SOURCE' | 'HISTORICAL_SOURCE' | 'UNVERIFIED_IMPORT' | 'SYNTHETIC' | 'UNKNOWN';
export type RailwayServiceTimingKind = 'SCHEDULED' | 'ACTUAL';
export type RailwayOperatingDay = 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY' | 'SATURDAY' | 'SUNDAY';

export interface RailwayScheduleStop {
  stationId: string;
  stationSequence: number;
  /** ISO-8601 timestamps with an explicit offset. Local-only wall times need an IANA zone and DST resolution first. */
  scheduledArrival: string | null;
  scheduledDeparture: string | null;
  actualArrival: string | null;
  actualDeparture: string | null;
}

export interface RailwayService {
  serviceId: string;
  trainNumber: string | null;
  trainsetId: string | null;
  routeId: string;
  directionId: string;
  originStationId: string;
  destinationStationId: string;
  serviceDate: string;
  timeZone: string;
  operatingDays: RailwayOperatingDay[];
  minimumHeadwayMinutes: number | null;
  requiredTurnaroundMinutes: number | null;
  timingKind: RailwayServiceTimingKind;
  stops: RailwayScheduleStop[];
}

export interface RailwayTimetable {
  timetableId: string;
  version: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  sourceReference: string;
  provenance: RailwayScheduleProvenance;
  verificationStatus: 'VERIFIED' | 'UNVERIFIED';
  status: RailwayScheduleStatus;
  services: RailwayService[];
}

export type ScheduleIssueSeverity = 'BLOCKING' | 'ADVISORY';
export type ScheduleIssueCode =
  | 'TIMETABLE_METADATA_MISSING' | 'TIMETABLE_EMPTY' | 'EFFECTIVE_RANGE_INVALID' | 'SERVICE_OUTSIDE_EFFECTIVE_RANGE' | 'DUPLICATE_SERVICE_ID'
  | 'SERVICE_FIELDS_MISSING' | 'SERVICE_TRAINSET_INCONSISTENT' | 'SERVICE_DATE_INVALID' | 'OPERATING_DAYS_MISSING' | 'OPERATING_DAY_INVALID'
  | 'HEADWAY_INVALID' | 'TURNAROUND_INVALID' | 'ROUTE_REFERENCE_MISSING' | 'DIRECTION_MISMATCH'
  | 'STATION_REFERENCE_MISSING' | 'ROUTE_SEQUENCE_MISMATCH' | 'STOP_SEQUENCE_INVALID'
  | 'STOP_TIME_MISSING' | 'TIMESTAMP_INVALID' | 'TIMESTAMP_AMBIGUOUS' | 'ARRIVAL_DEPARTURE_ORDER'
  | 'RUNNING_TIME_INVALID' | 'TRAINSET_UNASSIGNED' | 'TRAINSET_REFERENCE_UNKNOWN'
  | 'ELIGIBILITY_UNAVAILABLE' | 'TRAINSET_INELIGIBLE' | 'TRAINSET_SERVICE_OVERLAP'
  | 'TURNAROUND_INSUFFICIENT' | 'HEADWAY_VIOLATION' | 'UNVERIFIED_TIMETABLE'
  | 'DEPOT_OR_INFRASTRUCTURE_DATA_UNAVAILABLE';

export interface RailwayScheduleIssue {
  code: ScheduleIssueCode;
  severity: ScheduleIssueSeverity;
  serviceId: string | null;
  trainsetId: string | null;
  stationId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  message: string;
}

export interface RailwayTimetableValidationResult {
  status: 'VALID' | 'NEEDS_REVIEW' | 'INVALID';
  canUseForOperationalPlanning: false;
  issues: RailwayScheduleIssue[];
  validatedServiceCount: number;
  blockedServiceCount: number;
}

export interface SyntheticScheduleGenerationRequest {
  timetableId: string;
  version: string;
  effectiveFrom: string;
  sourceReference: string;
  routeId: string;
  directionId: string;
  orderedStationIds: readonly string[];
  serviceIdPrefix: string;
  trainNumber: string | null;
  trainsetId: string | null;
  serviceDate: string;
  operatingDays: readonly RailwayOperatingDay[];
  timeZone: string;
  firstDeparture: string;
  serviceCount: number;
  headwayMinutes: number | null;
  segmentRunningMinutes: readonly number[];
  dwellMinutesByStationId: Readonly<Record<string, number>>;
  requiredTurnaroundMinutes: number | null;
}
