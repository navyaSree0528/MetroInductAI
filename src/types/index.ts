export type UserRole = 'ROLE_ADMIN' | 'ROLE_DEPOT_MANAGER';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  depotId: string;
  firstLogin: boolean;
  createdAt: string;
}

export interface DepotConfig {
  id: string;
  code: string;
  name: string;
  location: string;
  totalTracks: number;
  totalCapacity: number;
  nominalTrainCapacity: number; // e.g. 1000 passengers
  comfortFactor: number; // e.g. 0.85
  minStandbyBuffer: number; // e.g. 2 trains
}

export type TrainMaintenanceStatus = 'OK' | 'DUE' | 'OVERDUE' | 'IN_PROGRESS';
export type TrainCleaningStatus = 'CLEAN' | 'DIRTY' | 'IN_PROGRESS';
export type TrainOperationalStatus = 'DEPLOYED' | 'STANDBY' | 'MAINTENANCE' | 'DEPOT_STATIONARY';
export type TrainAvailabilityStatus =
  | 'AVAILABLE'
  | 'UNAVAILABLE'
  | 'MAINTENANCE'
  | 'DEPOT_STATIONARY'
  | 'DEPLOYED'
  | 'STANDBY';

export type FitnessCertificateStatus = 'VALID' | 'INVALID' | 'EXPIRED' | 'SUSPENDED' | 'UNKNOWN';
export type TrainVerificationStatus = 'UNVERIFIED' | 'VERIFIED';

export interface TrainFitnessCertificate {
  certificateId?: string;
  status: FitnessCertificateStatus;
  validFrom: string;
  validUntil: string;
  issuingAuthority?: string;
}

export interface TrainScheduleAssignment {
  scheduleId: string;
  periodStart: string;
  periodEnd: string;
  assignmentType: 'DEPLOYMENT' | 'STANDBY' | 'MAINTENANCE';
}

export interface TrainOperationalRestriction {
  code: string;
  description: string;
  active: boolean;
  blocksDeployment: boolean;
  criticalMaintenance?: boolean;
}

export type TrainRejectionReasonCode =
  | 'INVALID_OPERATING_PERIOD'
  | 'UNKNOWN_OPERATIONAL_STATUS'
  | 'UNAVAILABLE'
  | 'UNDER_MAINTENANCE'
  | 'MAINTENANCE_DUE'
  | 'MAINTENANCE_OVERDUE'
  | 'CRITICAL_MAINTENANCE'
  | 'CERTIFICATE_INVALID'
  | 'CERTIFICATE_EXPIRED'
  | 'CERTIFICATE_SUSPENDED'
  | 'CERTIFICATE_UNKNOWN'
  | 'CERTIFICATE_NOT_VALID_FOR_PERIOD'
  | 'MILEAGE_LIMIT_NOT_CONFIGURED'
  | 'MILEAGE_LIMIT_EXCEEDED'
  | 'CLEANING_IN_PROGRESS'
  | 'CLEANING_REQUIRED'
  | 'NOT_OPERATIONALLY_READY'
  | 'CONFLICTING_SCHEDULE_ASSIGNMENT'
  | 'ACTIVE_RESTRICTION'
  | 'NOT_STANDBY_ELIGIBLE';

export interface TrainRejectionReason {
  code: TrainRejectionReasonCode;
  message: string;
  appliesTo: 'DEPLOYMENT' | 'STANDBY' | 'BOTH';
  restrictionCode?: string;
}

export interface TrainEligibilityWarning {
  code: 'MILEAGE_NEAR_LIMIT';
  message: string;
}

export interface TrainEligibilityResult {
  trainId: string;
  eligibleForDeployment: boolean;
  eligibleForStandby: boolean;
  rejectionReasons: TrainRejectionReason[];
  warnings: TrainEligibilityWarning[];
}

export interface TrainSet {
  id: string;
  trainId: string; // e.g. "T-101"
  depotId: string;
  trainType: string; // e.g. "Alstom Metropolis 6-Car"
  passengerCapacity: number;
  mileage: number; // km
  /** Operational status used by the eligibility engine. Optional while legacy fleet records are migrated. */
  operationalStatus?: TrainAvailabilityStatus;
  maintenanceStatus: TrainMaintenanceStatus;
  /** ISO date/time when the next maintenance is due; optional for legacy records. */
  maintenanceDueDate?: string | null;
  /** Configured per-train operating mileage limit in kilometres. */
  mileageLimitKm?: number;
  cleaningStatus: TrainCleaningStatus;
  /** ISO date/time of the most recent cleaning. */
  lastCleaningDate?: string | null;
  fitnessCertificate?: TrainFitnessCertificate | null;
  operationalReadiness: boolean;
  currentAssignment?: TrainScheduleAssignment | null;
  activeRestrictions?: TrainOperationalRestriction[];
  /** Indicates explicit operational permission to be considered for standby. Does not assign standby. */
  standbyEligible?: boolean;
  /** Data provenance marker; demo seed values are synthetic assumptions. */
  dataProvenance?: 'SYNTHETIC_DEMO' | 'USER_PROVIDED' | 'IMPORTED' | 'UNKNOWN';
  /** Explicit review status. Missing legacy values are treated as unverified. */
  verificationStatus?: TrainVerificationStatus;
  currentStatus: TrainOperationalStatus;
  trackNumber: number;
  lastMaintenanceDate: string;
  updatedAt: string;
}

export interface OperatingPeriod {
  /** Start is inclusive and end is exclusive. Both are ISO 8601 instants. */
  start: string;
  end: string;
  /** Local operating date and hour used to build synthetic schedule periods. */
  operatingDate?: string;
  hour?: number;
  timeZone?: string;
}

export type DemandDayOfWeek =
  | 'SUNDAY'
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY';

export type DemandForecastScenario = 'BASELINE' | 'SURGE';
export type DemandForecastMethod = 'SYNTHETIC_BASELINE' | 'HISTORICAL_BASELINE' | 'MODEL';
export type DemandDataProvenance = 'SYNTHETIC' | 'HISTORICAL' | 'MODEL_GENERATED';
export type DemandMeasure =
  | 'PASSENGERS_PER_TRAIN_LOAD_WINDOW'
  | 'HOURLY_STATION_ENTRIES'
  | 'HOURLY_ROUTE_ENTRIES'
  | 'HOURLY_SYSTEM_ENTRIES'
  | 'UNKNOWN';

export interface DemandObservation {
  recordId: string;
  operatingPeriod: OperatingPeriod;
  passengerCount: number;
  dayOfWeek: DemandDayOfWeek;
  isWeekend: boolean;
  isPeakPeriod: boolean;
  specialEvent?: boolean;
  dataSource: string;
  dataProvenance: 'OBSERVED' | 'IMPORTED' | 'SYNTHETIC';
  additionalFeatures?: Record<string, string | number | boolean | null>;
}

/** Canonical hourly historical passenger observation. Timestamp is normalized to UTC ISO format. */
export interface HistoricalDemandRecord {
  recordId: string;
  timestamp: string;
  passengerCount: number;
  stationId?: string;
  routeId?: string;
  dataSource: string;
  dataProvenance: 'OBSERVED' | 'IMPORTED' | 'SYNTHETIC';
  dataQualityStatus: 'VALID' | 'SUSPICIOUS' | 'CORRECTED';
  isHoliday?: boolean;
  specialEvent?: boolean;
  sourceRow: number;
  rawValues: Record<string, string>;
}

export type DemandIngestionErrorCode =
  | 'MISSING_REQUIRED_COLUMN'
  | 'MISSING_REQUIRED_VALUE'
  | 'MALFORMED_ROW'
  | 'INVALID_TIMESTAMP'
  | 'UNEXPECTED_INTERVAL'
  | 'INVALID_PASSENGER_COUNT'
  | 'NEGATIVE_PASSENGER_COUNT'
  | 'DUPLICATE_RECORD'
  | 'INVALID_BOOLEAN';

export interface DemandIngestionIssue {
  row: number | null;
  code: DemandIngestionErrorCode;
  message: string;
  field?: string;
  values?: Record<string, string>;
}

export interface DemandIngestionReport {
  totalRowsRead: number;
  validRecords: number;
  invalidRecords: number;
  duplicateRecords: number;
  missingRequiredValues: number;
  missingRequiredValuesByField: Record<string, number>;
  acceptedRecords: HistoricalDemandRecord[];
  rejectedRecords: Array<{ row: number; values: Record<string, string>; issues: DemandIngestionIssue[] }>;
  duplicateDetails: Array<{ row: number; duplicateOfRow: number; key: string; values: Record<string, string> }>;
  validationErrors: DemandIngestionIssue[];
  warnings: string[];
}

export interface DemandColumnMapping {
  timestamp?: string;
  date?: string;
  hour?: string;
  passengerCount: string;
  recordId?: string;
  stationId?: string;
  routeId?: string;
  dataSource?: string;
  isHoliday?: string;
  specialEvent?: string;
}

export interface DemandIngestionOptions {
  columnMapping?: Partial<DemandColumnMapping>;
  intervalMinutes?: number;
  /** UTC offset used to interpret date + hour columns that represent local wall-clock time. */
  sourceTimeZoneOffsetMinutes?: number;
  unusuallyHighDemandThreshold?: number;
  sourceName?: string;
}

export interface DemandFeatureRecord extends Omit<HistoricalDemandRecord, 'isHoliday' | 'specialEvent'> {
  hour: number;
  dayOfWeek: number;
  dayOfMonth: number;
  month: number;
  isWeekend: boolean;
  isPeakPeriod: boolean;
  isHoliday: boolean | null;
  specialEvent: boolean | null;
  lag1Demand: number | null;
  lag24Demand: number | null;
  lag168Demand: number | null;
  rollingMean3h: number | null;
  rollingMean24h: number | null;
}

export interface DemandCleaningDecision {
  recordId: string;
  action: 'RETAIN' | 'EXCLUDE' | 'CORRECT';
  correctedTimestamp?: string;
  correctedPassengerCount?: number;
  reason?: string;
}

export interface DemandCleaningResult {
  records: HistoricalDemandRecord[];
  excludedRecords: HistoricalDemandRecord[];
  decisionsApplied: DemandCleaningDecision[];
}

export interface DemandQualityReport {
  recordCount: number;
  dateCoverage: { start: string | null; end: string | null };
  missingValues: Record<string, number>;
  duplicateRecords: number;
  invalidRecords: number;
  missingTimePeriods: string[];
  demandStatistics: { minimum: number | null; maximum: number | null; mean: number | null; median: number | null };
  outlierRecordIds: string[];
  suspiciousRecordIds: string[];
  completenessPercent: number;
  warnings: string[];
}

export interface ChronologicalDemandSplit<T> {
  train: T[];
  validation: T[];
  test: T[];
  boundaries: { trainEnd: string | null; validationEnd: string | null; testEnd: string | null };
}

export interface DemandForecastFeatures {
  hour: number;
  dayOfWeek: DemandDayOfWeek;
  isWeekend: boolean;
  isPeakPeriod: boolean;
  specialEvent: boolean;
  scenario: DemandForecastScenario;
  scenarioMultiplier: number;
}

export interface DemandForecastRequest {
  operatingPeriod: OperatingPeriod;
  forecastHorizonHours: number;
  features: DemandForecastFeatures;
  /** Stable reference time; defaults to the operating period start. */
  forecastAsOf?: string;
}

export interface DemandForecastResult {
  predictedDemand: number;
  /** Optional for compatibility with older forecast results; missing means non-plannable. */
  demandMeasure?: DemandMeasure;
  operatingPeriod: OperatingPeriod;
  forecastTimestamp: string;
  method: DemandForecastMethod;
  modelName: string;
  dataProvenance: DemandDataProvenance;
  inputFeatures: DemandForecastFeatures;
  warnings: string[];
}

export interface DemandForecaster {
  readonly method: DemandForecastMethod;
  forecast(request: DemandForecastRequest): DemandForecastResult;
}

export interface DemandTrainRequirementConfig {
  nominalPassengerCapacityPerTrain: number;
  comfortFactor: number;
  standbyTarget: number;
}

export interface DemandTrainRequirement {
  predictedDemand: number;
  effectivePassengerCapacityPerTrain: number;
  requiredDeploymentTrains: number;
  configuredStandbyTrains: number;
  totalRequiredTrains: number;
  eligibleTrainCount?: number;
  deploymentShortage?: number;
  totalFleetShortage?: number;
}

export interface HourlyDemandCycle {
  hour: number;
  timeLabel: string; // "00:00", "01:00", ...
  predictedDemand: number; // in passengers
  actualDemand: number;
  requiredTrains: number; // K_req calculated by Service Agent
  deployedTrains: number; // Selected by the eligibility-filtered rule allocator
  standbyTrains: number;
  maintenanceTrains: number;
  carryingCapacity: number; // deployedTrains * effectiveCapacity
  isPeak: boolean;
  satisfactionRate: number; // % of demand met
  deploymentShortage?: number;
  standbyShortage?: number;
  unassignedTrains?: number;
  demandForecast?: DemandForecastResult;
  trainRequirement?: DemandTrainRequirement;
  actualDemandProvenance?: 'SYNTHETIC_REFERENCE' | 'OBSERVED';
}

export interface MaintenanceReportRecord {
  id: string;
  depotId: string;
  uploadedBy: string;
  fileName: string;
  fileType: string;
  status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  extractedRecordsCount: number;
  confidenceScore: number;
  extractedText: string;
  createdAt: string;
  diffItems: TrainDiffItem[];
}

export interface TrainDiffItem {
  trainId: string;
  field: 'mileage' | 'maintenanceStatus' | 'cleaningStatus' | 'operationalReadiness';
  oldValue: string | number | boolean;
  newValue: string | number | boolean;
  confidence: number;
  approved: boolean;
}

export interface InductionDecisionPlan {
  id: string;
  depotId: string;
  timePeriod: string;
  timestamp: string;
  predictedDemand: number;
  requiredTrains: number;
  deployedTrainIds: string[];
  standbyTrainIds: string[];
  maintenanceTrainIds: string[];
  lookaheadScore: number; // 0 to 100
  lookaheadProjectedDeficit: number;
  futureReserveMargin: number;
  reward: number;
  rationale: Record<string, string>; // e.g. "T-102": "Excluded due to mileage exceeding 48,000 km threshold"
  /** Per-train eligibility evidence used for this plan. Optional for older saved decisions. */
  eligibilityResults?: TrainEligibilityResult[];
  /** Eligible but not selected for deployment or standby. */
  unassignedTrainIds?: string[];
  allocationShortage?: {
    requiredTrains: number;
    deployedTrains: number;
    missingDeploymentTrains: number;
    standbyTarget: number;
    standbyAssigned: number;
    missingStandbyTrains: number;
    status: 'FEASIBLE' | 'SHORTAGE';
  };
  demandForecast?: DemandForecastResult;
  trainRequirement?: DemandTrainRequirement;
  operatingPeriod?: OperatingPeriod;
}

export type ScheduleLifecycleStatus = 'GENERATED' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED';
export type ScheduleLifecycleAction = 'SUBMIT_FOR_REVIEW' | 'APPROVE' | 'REJECT' | 'REVISE';
export type ScheduleVersionAction = 'GENERATED' | 'SUBMITTED_FOR_REVIEW' | 'APPROVED' | 'REJECTED' | 'REVISED';

/** Client-supplied display metadata for a demonstrational review record, not verified identity. */
export interface ScheduleActorMetadata {
  actorId: string;
  actorLabel: string;
}

/** Immutable full plan snapshot for one simulated lifecycle state/version. */
export interface InductionScheduleVersion {
  id: string;
  scheduleId: string;
  depotId: string;
  versionNumber: number;
  status: ScheduleLifecycleStatus;
  action: ScheduleVersionAction;
  plan: InductionDecisionPlan;
  actor: ScheduleActorMetadata;
  createdAt: string;
  parentVersionId: string | null;
  reviewNote: string | null;
  rejectionReason: string | null;
  changedPlanFields: string[];
  simulated: true;
}

/** Mutable pointer to the latest append-only version; all versions remain in Firestore history. */
export interface InductionScheduleRecord {
  id: string;
  depotId: string;
  currentVersionId: string;
  currentVersionNumber: number;
  currentStatus: ScheduleLifecycleStatus;
  createdAt: string;
  updatedAt: string;
  createdBy: ScheduleActorMetadata;
  simulated: true;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  depotId: string;
  action: string;
  details: string;
  timestamp: string;
}

export type SystemRushLevel = 'LOW' | 'MODERATE' | 'HEAVY_RUSH' | 'CRITICAL_SURGE';
export type TrainRushStatus = 'COMFORTABLE' | 'MODERATE_SEATING' | 'CROWDED' | 'OVERCROWDED_SURGE';

export interface TrainTicketStatus {
  trainId: string;
  ticketsBooked: number;
  passengerCapacity: number;
  occupancyPercent: number;
  rushStatus: TrainRushStatus;
  originStation: string;
  nextStop: string;
  crowdTrend: 'RISING' | 'STABLE' | 'FALLING';
}

export interface StationBookingHotspot {
  stationName: string;
  bookingsLast15Min: number;
  flowDirection: 'INBOUND' | 'OUTBOUND';
  congestionIndex: number; // 0 to 100
}

export interface TicketBookingTelemetry {
  totalTicketsBookedCurrentHour: number;
  ticketingVelocityPerMin: number;
  rushLevel: SystemRushLevel;
  systemOccupancyRate: number;
  trainBookings: TrainTicketStatus[];
  stationHotspots: StationBookingHotspot[];
  lastUpdated: string;
}

