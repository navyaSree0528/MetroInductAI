export const HYDERABAD_OPERATING_TIMEZONE = 'Asia/Kolkata';

export type HyderabadDemandMeasurementType =
  | 'STATION_ENTRIES'
  | 'STATION_EXITS'
  | 'STATION_PASSENGER_COUNT'
  | 'OD_JOURNEYS'
  | 'ROUTE_SEGMENT_PASSENGERS';

export type HyderabadDemandDeclaredOrigin =
  | 'HYDERABAD_METRO_PROVIDER'
  | 'EXTERNAL_PROXY'
  | 'SYNTHETIC_DEMONSTRATION'
  | 'UNKNOWN';

export type HyderabadDemandLicenseStatus = 'DOCUMENTED' | 'UNKNOWN' | 'RESTRICTED' | 'NOT_PROVIDED';
export type HyderabadDemandQualityStatus = 'VALID' | 'NEEDS_REVIEW' | 'INVALID';
export type HyderabadDemandRecordStatus = 'VALID' | 'NEEDS_REVIEW';

export interface HyderabadDemandDatasetMetadata {
  datasetId: string;
  /** Source system; unknown proxy origins are not relabelled as HMRL. */
  transportSystem: 'HMRL' | 'SYNTHETIC_SCENARIO' | 'UNKNOWN';
  /** Network registry used only for identifier validation; not the demand source identity. */
  networkRegistrySystem: 'HMRL';
  geography: 'HYDERABAD';
  measurementType: HyderabadDemandMeasurementType;
  datasetName: string;
  provider: string;
  sourceReference: string;
  networkSnapshotReference: string | null;
  sourceFilename: string;
  collectionStart: string;
  collectionEnd: string;
  measurementDefinition: string;
  geographicCoverage: string;
  granularityMinutes: number;
  licenseStatus: HyderabadDemandLicenseStatus;
  licenseReference: string;
  declaredOrigin: HyderabadDemandDeclaredOrigin;
  operatingTimezone: typeof HYDERABAD_OPERATING_TIMEZONE;
  importedAt: string;
  /** User-provided metadata is never treated as independently verified by this importer. */
  sourceVerificationStatus: 'UNVERIFIED';
}

export type HyderabadStationMappingMethod = 'EXACT_PARENT_STATION_ID' | 'PLATFORM_PARENT_ID' | 'USER_CONFIRMED';

export interface HyderabadStationMappingEntry {
  sourceStationId: string;
  canonicalStationId: string;
  mappingMethod: HyderabadStationMappingMethod;
  sourceReference: string;
}

export interface HyderabadDemandColumnMapping {
  timestamp?: string;
  date?: string;
  hour?: string;
  passengerCount: string;
  measurementType?: string;
  recordId?: string;
  stationId?: string;
  originStationId?: string;
  destinationStationId?: string;
  routeId?: string;
  fromStationId?: string;
  toStationId?: string;
}

/** A validated source observation; no entries/OD/segment measure is converted to onboard occupancy. */
export interface HyderabadPassengerDemandRecord {
  recordId: string;
  sourceRow: number;
  timestampUtc: string;
  operatingTimezone: typeof HYDERABAD_OPERATING_TIMEZONE;
  intervalMinutes: number;
  passengerCount: number;
  measurementType: HyderabadDemandMeasurementType;
  sourceStationId?: string;
  stationId?: string;
  sourceOriginStationId?: string;
  originStationId?: string;
  sourceDestinationStationId?: string;
  destinationStationId?: string;
  routeId?: string;
  sourceFromStationId?: string;
  fromStationId?: string;
  sourceToStationId?: string;
  toStationId?: string;
  sourceDatasetId: string;
  sourceReference: string;
  sourceVerificationStatus: 'UNVERIFIED';
  validationStatus: HyderabadDemandRecordStatus;
  rawValues: Record<string, string>;
}

export interface HyderabadDemandRowIssue {
  sourceRow: number;
  code: string;
  message: string;
  rawValues: Record<string, string>;
}

export interface HyderabadDemandIngestionReport {
  metadata: HyderabadDemandDatasetMetadata;
  qualityStatus: HyderabadDemandQualityStatus;
  totalRowsRead: number;
  acceptedRows: number;
  rejectedRows: number;
  duplicateRows: number;
  conflictingDuplicateRows: number;
  unknownStationRows: number;
  missingIntervalCount: number;
  missingIntervalSamples: string[];
  acceptedRecords: HyderabadPassengerDemandRecord[];
  rejectedRecords: HyderabadDemandRowIssue[];
  stationMappings: HyderabadStationMappingEntry[];
  warnings: string[];
  validationErrors: string[];
}

export type HyderabadOdAggregationUnit = 'HOURLY' | 'DAILY' | 'CUSTOM_WINDOW';

export interface HyderabadOdAggregationRequest {
  unit: HyderabadOdAggregationUnit;
  /** Optional UTC bounds, start inclusive and end exclusive. */
  windowStartUtc?: string;
  windowEndUtc?: string;
}

export interface HyderabadOdMatrixCell {
  originStationId: string;
  destinationStationId: string;
  periodStartUtc: string;
  periodEndUtc: string;
  passengerJourneyCount: number;
  sourceRecordCount: number;
  explicitZeroObservationCount: number;
  sourceOriginStationIds: string[];
  sourceDestinationStationIds: string[];
  sourceRecordIds: string[];
  sourceRows: number[];
  sourceDatasetId: string;
  measurementType: 'OD_JOURNEYS';
  operatingTimezone: typeof HYDERABAD_OPERATING_TIMEZONE;
  declaredOrigin: HyderabadDemandDeclaredOrigin;
  sourceVerificationStatus: 'UNVERIFIED';
  validationStatus: HyderabadDemandRecordStatus;
}

export interface HyderabadSparseOdMatrix {
  sourceDatasetId: string;
  sourceReference: string;
  networkSnapshotReference: string | null;
  measurementType: 'OD_JOURNEYS';
  operatingTimezone: typeof HYDERABAD_OPERATING_TIMEZONE;
  aggregationUnit: HyderabadOdAggregationUnit;
  windowStartUtc: string | null;
  windowEndUtc: string | null;
  originStationIds: string[];
  destinationStationIds: string[];
  cells: HyderabadOdMatrixCell[];
  missingPairSemantics: 'ABSENT_PAIR_IS_UNKNOWN_NOT_ZERO';
  qualityStatus: HyderabadDemandQualityStatus;
  declaredOrigin: HyderabadDemandDeclaredOrigin;
  sourceVerificationStatus: 'UNVERIFIED';
}

export interface HyderabadOdQualitySummary {
  totalImportedOdRecords: number;
  validRecords: number;
  recordsRequiringReview: number;
  datasetQualityStatus: HyderabadDemandQualityStatus;
  invalidRecords: number;
  uniqueOriginStations: number;
  uniqueDestinationStations: number;
  uniqueOdPairs: number;
  timeCoverageStartUtc: string | null;
  timeCoverageEndUtc: string | null;
  observedPairIntervals: number;
  expectedPairIntervalsBetweenObservedEndpoints: number;
  observedCoveragePercent: number | null;
  duplicateRecords: number;
  conflictingDuplicateRecords: number;
  unknownStationReferences: number;
  coverageDefinition: 'OBSERVED_PAIR_INTERVALS_BETWEEN_FIRST_AND_LAST_RECORD';
}

export type HyderabadDemandAggregationMethod = 'DIRECT_STATION_OBSERVATIONS' | 'OD_ENDPOINT_MARGINALS' | 'EXPLICIT_ROUTE_SEGMENT_SUM' | 'VALIDATED_OD_ROUTE_ASSIGNMENT';

export interface DemandAggregationMetadata {
  datasetIds: string[];
  measurementTypes: HyderabadDemandMeasurementType[];
  observationIntervalMinutes: number;
  operatingTimezone: typeof HYDERABAD_OPERATING_TIMEZONE;
  sourceReferences: string[];
  declaredOrigins: HyderabadDemandDeclaredOrigin[];
  sourceVerificationStatuses: Array<'UNVERIFIED'>;
  validationStatus: HyderabadDemandQualityStatus;
  aggregationMethod: HyderabadDemandAggregationMethod;
  networkSnapshotReference: string | null;
  valueKind: 'OBSERVED' | 'DERIVED_FROM_OBSERVED_ROWS';
}

export interface StationDemandSummary {
  stationId: string;
  stationName: string;
  routeIds: string[];
  sharedStation: boolean;
  observedValue: number;
  explicitZeroObservationCount: number;
  observedIntervalCount: number;
  endpointRole?: 'ORIGIN' | 'DESTINATION';
  sourceStationIds: string[];
  metadata: DemandAggregationMetadata;
}

export interface StationTimeSeries {
  stationId: string;
  periodStartUtc: string;
  periodEndUtc: string;
  observedValue: number;
  sourceRecordCount: number;
  explicitZeroObservationCount: number;
  endpointRole?: 'ORIGIN' | 'DESTINATION';
  metadata: DemandAggregationMetadata;
}

export interface CorridorStationContribution {
  stationId: string;
  stationName: string;
  sharedStation: boolean;
  observedValue: number;
  endpointRole?: 'ORIGIN' | 'DESTINATION';
}

export interface CorridorDemandSummary {
  corridorId: string;
  corridorName: string;
  measurementType: HyderabadDemandMeasurementType;
  observedValue: number | null;
  odOriginEndpointJourneys: number | null;
  odDestinationEndpointJourneys: number | null;
  stationsWithObservations: number;
  totalCorridorStations: number;
  sharedStationIds: string[];
  stationContributions: CorridorStationContribution[];
  metadata: DemandAggregationMetadata;
}

export interface CorridorTimeSeries {
  corridorId: string;
  periodStartUtc: string;
  periodEndUtc: string;
  measurementType: HyderabadDemandMeasurementType;
  observedValue: number | null;
  odOriginEndpointJourneys: number | null;
  odDestinationEndpointJourneys: number | null;
  metadata: DemandAggregationMetadata;
}

export interface SharedStationDemand {
  stationId: string;
  stationName: string;
  corridorIds: string[];
  routeIds: string[];
  observedValue: number;
  explicitZeroObservationCount: number;
  metadata: DemandAggregationMetadata;
}

export interface HyderabadStationDemandQualitySummary {
  stationsWithObservations: number;
  stationsWithoutObservations: number;
  stationCoveragePercent: number | null;
  corridorsWithObservations: number;
  corridorsWithoutObservations: number;
  corridorCoveragePercent: number | null;
  timeCoverageStartUtc: string | null;
  timeCoverageEndUtc: string | null;
  missingObservationIntervals: number;
  explicitZeroObservations: number;
  sharedStationRecords: number;
  unknownStationRows: number;
  incompatibleMeasurementTypeRows: number;
  networkWideValuesDeduplicateStationIds: true;
}

export interface StationEntryExitComparison {
  stationId: string;
  periodStartUtc: string;
  entries: number | null;
  exits: number | null;
  missingMeasureSemantics: 'NULL_MEANS_NO_OBSERVATION_NOT_ZERO';
  metadata: DemandAggregationMetadata;
}

export type OdRouteCandidateStatus = 'UNRESOLVED_SINGLE_CANDIDATE' | 'AMBIGUOUS' | 'NO_GTFS_PATH' | 'CANDIDATE_LIMIT_REACHED';

export interface OdRoutePathSegmentCandidate {
  connectionId: string;
  fromStationId: string;
  toStationId: string;
  routeId: string;
  directionId: string | null;
  routePatternId: string;
}

export interface OdRoutePathCandidate {
  candidateId: string;
  originStationId: string;
  destinationStationId: string;
  orderedStationIds: string[];
  routeIds: string[];
  directionIds: Array<string | null>;
  routePatternIds: string[];
  interchangeStationIds: string[];
  segments: OdRoutePathSegmentCandidate[];
  assignmentStatus: 'CANDIDATE_ONLY_NOT_ASSIGNED';
}

export interface OdRouteCandidateRecord {
  sourceRecordId: string;
  sourceRow: number;
  timestampUtc: string;
  passengerJourneyCount: number;
  status: OdRouteCandidateStatus;
  candidates: OdRoutePathCandidate[];
}

export interface HyderabadOdRouteCandidateAnalysis {
  sourceDatasetId: string;
  networkSnapshotReference: string | null;
  measurementType: 'OD_JOURNEYS';
  analysisStatus: 'AVAILABLE' | 'BLOCKED_INVALID_DATASET' | 'BLOCKED_INVALID_NETWORK' | 'BLOCKED_NETWORK_SNAPSHOT_MISMATCH' | 'NO_VALID_OD_RECORDS';
  totalOdJourneys: number;
  candidateJourneyCount: number;
  unresolvedJourneyCount: number;
  ambiguousJourneyCount: number;
  noPathJourneyCount: number;
  invalidJourneyCount: number;
  candidatePathCount: number;
  uniqueCandidatePathCount: number;
  assignmentCoveragePercent: number;
  candidatePathCoveragePercent: number | null;
  directionCandidateCoveragePercent: number | null;
  segmentCandidateCoveragePercent: number | null;
  missingIntervalCount: number;
  records: OdRouteCandidateRecord[];
  warnings: string[];
}

export interface HyderabadOdAssignedFlowAnalysis {
  sourceDatasetId: string;
  networkSnapshotReference: string | null;
  totalOdJourneys: number;
  assignedJourneyCount: number;
  unresolvedJourneyCount: number;
  ambiguousJourneyCount: number;
  invalidJourneyCount: number;
  uniqueCandidatePathCount: number;
  routeAssignmentCoveragePercent: number | null;
  directionCoveragePercent: number | null;
  segmentCoveragePercent: number | null;
  missingIntervalCount: number;
  flows: DirectedSegmentFlowSummary[];
  warnings: string[];
}

export interface DirectionCandidateDemandSummary {
  routeId: string;
  directionId: string | null;
  routePatternId: string;
  periodStartUtc: string;
  periodEndUtc: string;
  candidateJourneyCount: number;
  candidatePassengerJourneyCount: number;
  candidateOnly: true;
}

export interface DirectedSegmentFlowSummary {
  segmentKey: string;
  connectionIds: string[];
  fromStationId: string;
  toStationId: string;
  routeId: string;
  directionIds: Array<string | null>;
  directionMatchStatus: 'UNIQUE_GTFS_DIRECTION' | 'AMBIGUOUS_GTFS_DIRECTIONS' | 'NO_GTFS_DIRECTION';
  routePatternIds: string[];
  periodStartUtc: string;
  periodEndUtc: string;
  passengerFlowCount: number | null;
  sourceRecordCount: number;
  sourceRecordIds: string[];
  explicitZeroObservationCount: number;
  assignmentMethod: 'DIRECT_REPORTED_ROUTE_SEGMENT_MEASUREMENT' | 'VALIDATED_EXTERNAL_ROUTE_CHOICE_EVIDENCE';
  assignmentEvidenceReferences: string[];
  provenance: DemandAggregationMetadata;
}

export interface HyderabadSegmentFlowAnalysis {
  sourceDatasetId: string;
  analysisStatus: 'AVAILABLE' | 'BLOCKED_INVALID_DATASET' | 'BLOCKED_INVALID_NETWORK' | 'BLOCKED_NETWORK_SNAPSHOT_MISMATCH' | 'NO_VALID_SEGMENT_RECORDS';
  totalSegmentObservations: number;
  directedConnectionsWithObservations: number;
  directedConnectionsWithoutObservations: number;
  segmentCoveragePercent: number | null;
  missingIntervalCount: number;
  explicitZeroObservations: number;
  invalidJourneyCount: number;
  flows: DirectedSegmentFlowSummary[];
  warnings: string[];
}

export interface ApprovedOdRouteAssignment {
  sourceRecordId: string;
  candidateId: string;
  method: 'VALIDATED_EXTERNAL_ROUTE_CHOICE_EVIDENCE';
  evidenceReference: string;
  reviewerIdentity: string;
  reviewedAt: string;
  sourceVerificationStatus: 'VERIFIED';
  networkSnapshotReference: string;
}

export interface HyderabadStationDemandAggregationResult {
  summaries: StationDemandSummary[];
  timeSeries: StationTimeSeries[];
  sharedStations: SharedStationDemand[];
  quality: HyderabadStationDemandQualitySummary;
  networkWideDistinctObservedValue: number | null;
  networkWideUniqueSourceRecordCount: number;
  metadata: DemandAggregationMetadata;
}

export interface HyderabadCorridorDemandAggregationResult {
  summaries: CorridorDemandSummary[];
  timeSeries: CorridorTimeSeries[];
  quality: HyderabadStationDemandQualitySummary;
  networkWideDistinctObservedValue: number | null;
  networkWideUniqueSourceRecordCount: number;
  metadata: DemandAggregationMetadata;
  corridorTotalsMayOverlapAtSharedStations: boolean;
}

export interface HyderabadXgboostCompatibilityPreview {
  schemaCompatible: boolean;
  reason: string;
  records: Array<{
    timestamp: string;
    passenger_count: number;
    station_id: string;
    route_id?: string;
  }>;
  modelExecutionStarted: false;
}
