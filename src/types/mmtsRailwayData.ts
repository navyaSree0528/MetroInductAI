/** Source-separated, provenance-carrying contracts for Hyderabad MMTS data. */
export type MmtsDatasetKind = 'stations' | 'routes_sections' | 'depots' | 'trainsets' | 'services_timetable' | 'maintenance_events' | 'passenger_observations';
export type MmtsRecordValidationStatus = 'VALID' | 'INVALID' | 'NEEDS_REVIEW';
export type MmtsDeclaredVerificationStatus = 'VERIFIED' | 'UNVERIFIED';
export type MmtsPassengerMeasure = 'STATION_ENTRIES' | 'STATION_EXITS' | 'OD_JOURNEY' | 'SEGMENT_LOAD' | 'TRAIN_ONBOARD_LOAD';

export interface MmtsProvenance {
  sourceSystem: 'HYDERABAD_MMTS';
  sourceSnapshotId: string;
  sourceReference: string;
  sourceFileName: string;
  contentSha256: string;
  receivedAt: string;
  /** CSV verification declarations are claims; this preview never promotes them to verified facts. */
  declaredVerificationStatus: MmtsDeclaredVerificationStatus | null;
  verificationStatus: 'UNVERIFIED';
}

export interface MmtsStation {
  stationId: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  operationalStatus: string | null;
  validFrom: string | null;
  validTo: string | null;
  provenance: MmtsProvenance;
}

export interface MmtsRouteSection {
  routeId: string;
  sectionId: string;
  originStationId: string;
  destinationStationId: string;
  orderedStationIds: string[];
  directionId: string;
  trackSharingInformation: string | null;
  distanceKm: number | null;
  provenance: MmtsProvenance;
}

export interface MmtsDepot {
  depotId: string;
  name: string;
  location: string | null;
  stablingCapacity: number | null;
  facilities: string[];
  provenance: MmtsProvenance;
}

export interface MmtsTrainset {
  trainsetId: string;
  depotId: string;
  rakeFormation: string | null;
  coachCount: number | null;
  capacityValue: number | null;
  capacityMeasure: string | null;
  fitnessStatus: string | null;
  maintenanceStatus: string | null;
  operationalAvailability: string | null;
  provenance: MmtsProvenance;
}

export interface MmtsScheduledStop {
  serviceId: string;
  serviceDate: string;
  routeOrSectionId: string;
  directionId: string;
  stopSequence: number;
  stationId: string;
  plannedArrivalLocal: string | null;
  plannedDepartureLocal: string | null;
  timeZone: string;
  trainsetId: string | null;
  provenance: MmtsProvenance;
}

export interface MmtsMaintenanceEvent {
  eventId: string;
  trainsetId: string;
  eventType: string;
  recordedAt: string;
  dueAt: string | null;
  completedAt: string | null;
  status: string;
  mileageKm: number | null;
  provenance: MmtsProvenance;
}

export interface MmtsPassengerObservation {
  observationId: string;
  measure: MmtsPassengerMeasure;
  originStationId: string | null;
  destinationStationId: string | null;
  stationId: string | null;
  routeOrSectionId: string | null;
  directionId: string | null;
  trainsetId: string | null;
  intervalStartLocal: string;
  intervalEndLocal: string;
  timeZone: string;
  passengerCount: number | null;
  missingnessStatus: string;
  provenance: MmtsProvenance;
}

export type MmtsValidatedRecord =
  | { kind: 'stations'; value: MmtsStation }
  | { kind: 'routes_sections'; value: MmtsRouteSection }
  | { kind: 'depots'; value: MmtsDepot }
  | { kind: 'trainsets'; value: MmtsTrainset }
  | { kind: 'services_timetable'; value: MmtsScheduledStop }
  | { kind: 'maintenance_events'; value: MmtsMaintenanceEvent }
  | { kind: 'passenger_observations'; value: MmtsPassengerObservation };

export interface MmtsValidationIssue {
  code: string;
  severity: 'ERROR' | 'REVIEW';
  message: string;
}

export interface MmtsValidatedCsvRow {
  rowNumber: number;
  status: MmtsRecordValidationStatus;
  raw: Record<string, string>;
  issues: MmtsValidationIssue[];
}

export interface MmtsImportPreview {
  datasetKind: MmtsDatasetKind;
  fileName: string;
  status: MmtsRecordValidationStatus;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  needsReviewRows: number;
  missingHeaders: string[];
  unexpectedHeaders: string[];
  rows: MmtsValidatedCsvRow[];
  /** Structurally valid typed records only; still unverified and not persisted. */
  validatedRecords: MmtsValidatedRecord[];
  rejectedReportCsv: string;
  persisted: false;
  contentSha256: string;
  provenance: {
    sourceSystem: string | null;
    sourceSnapshotIds: string[];
    sourceReferences: string[];
    declaredVerificationStatuses: string[];
    receivedAt: string;
    effectiveVerificationStatus: 'UNVERIFIED';
  };
}

/** Small, depot-scoped import audit record. It contains metadata only, never uploaded rows. */
export interface MmtsImportMetadataRecord {
  id: string;
  depotId: string;
  datasetKind: MmtsDatasetKind;
  fileName: string;
  contentSha256: string;
  sourceSystem: string | null;
  sourceSnapshotIds: string[];
  sourceReferences: string[];
  receivedAt: string;
  recordedAt: string;
  recordedBy: string;
  validationStatus: MmtsRecordValidationStatus;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  needsReviewRows: number;
  dataProvenance: 'IMPORTED';
  verificationStatus: 'UNVERIFIED';
  availableForPlanning: false;
}
