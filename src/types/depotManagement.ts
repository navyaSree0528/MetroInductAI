import type { DepotConfig, TrainEligibilityResult, TrainSet } from './index';

export type DepotOperationalStatus = 'ACTIVE' | 'INACTIVE' | 'UNKNOWN';
export type DepotDataProvenance = 'VERIFIED_OPERATIONAL' | 'USER_ENTERED' | 'IMPORTED_UNVERIFIED' | 'SYNTHETIC_DEMO' | 'UNKNOWN';
export type DepotRecordVerificationStatus = 'VERIFIED' | 'UNVERIFIED';

export interface DepotInspectionRecord {
  inspectionId: string;
  depotId: string;
  inspectionType: string;
  scheduledAt: string | null;
  completedAt: string | null;
  status: string;
  sourceReference: string | null;
  provenance: DepotDataProvenance;
  verificationStatus: DepotRecordVerificationStatus;
}

export interface DepotMaintenanceEventRecord {
  eventId: string;
  depotId: string;
  trainsetId: string;
  category: string;
  description: string | null;
  scheduledAt: string | null;
  actualStartAt: string | null;
  completedAt: string | null;
  status: string;
  nextInspectionAt: string | null;
  sourceReference: string | null;
  provenance: DepotDataProvenance;
  verificationStatus: DepotRecordVerificationStatus;
  inspectionDate?: string | null;
  maintenanceType?: string;
  odometerKm?: number | null;
  inspectionResult?: string;
  findingOrDescription?: string | null;
  actionTaken?: string | null;
  declaredDataProvenance?: string;
  validationStatus?: string;
  importedAt?: string;
  importedBy?: string;
  sourceDepotId?: string;
  sourceMaintenanceType?: string;
  sourceInspectionResult?: string;
  sourceValidationStatus?: string;
}

/** Multi-depot model. `recordedOccupancy` is physical occupied stabling only, not roster size. */
export interface DepotManagementRecord {
  depot: DepotConfig;
  operatorOrRailway: string | null;
  operationalStatus: DepotOperationalStatus;
  recordedOccupancy: number | null;
  assignedTrainsetIds: string[];
  maintenanceCapabilities: string[];
  inspections: DepotInspectionRecord[];
  maintenanceEvents: DepotMaintenanceEventRecord[];
  provenance: DepotDataProvenance;
  verificationStatus: DepotRecordVerificationStatus;
  sourceReference: string | null;
}

export type DepotManagementWarningCode =
  | 'REGISTERED_FLEET_OVER_CONFIGURED_CAPACITY'
  | 'RECORDED_OCCUPANCY_OVER_CAPACITY'
  | 'DEPOT_RECORD_INVALID'
  | 'DUPLICATE_DEPOT_RECORD'
  | 'TRAINSET_DEPOT_REFERENCE_MISSING'
  | 'TRAINSET_DEPOT_REFERENCE_UNKNOWN'
  | 'DUPLICATE_TRAINSET_ASSIGNMENT'
  | 'TRAINSET_ASSIGNED_TO_INACTIVE_DEPOT'
  | 'INSPECTION_OVERDUE'
  | 'MAINTENANCE_UPCOMING'
  | 'MAINTENANCE_OVERDUE'
  | 'MAINTENANCE_RECORD_INCOMPLETE'
  | 'UNVERIFIED_DATA';

export interface DepotManagementWarning {
  code: DepotManagementWarningCode;
  depotId: string | null;
  trainsetId?: string;
  recordId?: string;
  message: string;
}

export interface DepotRecordValidationIssue {
  depotId: string | null;
  code: 'MISSING_DEPOT_ID' | 'DUPLICATE_DEPOT_ID' | 'INVALID_STABLING_CAPACITY' | 'INVALID_TRACK_COUNT' | 'INVALID_RECORDED_OCCUPANCY' | 'DUPLICATE_TRAINSET_ID_IN_REGISTER';
  message: string;
}

export interface DepotManagementKpis {
  totalDepots: number;
  totalRecordedTrainsets: number;
  eligibleTrainsetsForSelectedPeriod: number | null;
  trainsetsAssignedToDepotRegisters: number;
  maintenanceTrainsets: number;
  overdueInspections: number;
  upcomingMaintenance: number;
  capacityWarnings: number;
}

export interface DepotAssignmentProposal {
  trainId: string;
  targetDepotId: string;
}

export interface DepotAssignmentValidationIssue {
  trainId: string;
  code: 'UNKNOWN_TRAINSET' | 'UNKNOWN_DEPOT' | 'INACTIVE_DEPOT' | 'INELIGIBLE_FOR_SERVICE' | 'DUPLICATE_ASSIGNMENT' | 'CAPACITY_EXCEEDED' | 'DEPOT_STATUS_UNVERIFIED';
  message: string;
}

export interface DepotAssignmentValidationResult {
  valid: boolean;
  issues: DepotAssignmentValidationIssue[];
  resultingRegisterCountByDepot: Record<string, number>;
  canPersist: false;
  persistenceLimitation: string;
}

export interface BuildDepotManagementInput {
  depots: readonly DepotManagementRecord[];
  fleet: readonly TrainSet[];
  eligibilityResults?: readonly TrainEligibilityResult[];
  assessmentAt: string;
  upcomingWindowDays?: number;
}

export interface DepotManagementSnapshot {
  records: DepotManagementRecord[];
  kpis: DepotManagementKpis;
  warnings: DepotManagementWarning[];
  selectedPeriodEligibilityByTrainId: Record<string, boolean>;
  assessmentAt: string;
  upcomingWindowDays: number;
  physicalOccupancyAvailable: boolean;
  persistentAssignmentAvailable: false;
  inspectionPersistenceAvailable: false;
}

export interface DepotRegisterRow {
  depot: DepotManagementRecord;
  assignedTrainsets: TrainSet[];
  availableCapacity: number | null;
  capacityBasis: 'VERIFIED_RECORDED_OCCUPANCY' | 'UNAVAILABLE';
}
