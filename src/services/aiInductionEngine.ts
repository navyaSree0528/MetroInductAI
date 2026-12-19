import {
  TrainSet,
  HourlyDemandCycle,
  InductionDecisionPlan,
  DepotConfig,
  DemandForecastScenario,
  DemandForecaster,
  OperatingPeriod,
} from '../types';
import { evaluateTrainEligibility, DEFAULT_TRAIN_ELIGIBILITY_RULES } from './trainEligibility';
import { createDemandForecastRequest, syntheticBaselineForecaster } from './demandForecastService';
import { calculateDemandTrainRequirement } from './demandRequirementService';
import { addOperatingDays, DEMO_OPERATING_DATE, getDemoOperatingPeriod } from './operatingPeriod';

export { DEMO_OPERATING_DATE, getDemoOperatingPeriod } from './operatingPeriod';

/** Stable dates and limits used only by the synthetic demo fleet and its simulated shifts. */
export const DEMO_DATA_AS_OF = '2026-11-30T23:00:00.000Z';
export const DEMO_MILEAGE_LIMIT_KM = 50_000;
const SYNTHETIC_T112_ASSIGNMENT = getDemoOperatingPeriod(8);

interface DemandCycleOptions {
  operatingDate?: string;
  scenario?: DemandForecastScenario;
  specialEventHours?: readonly number[];
  forecaster?: DemandForecaster;
}

interface InductionPlanningOptions extends DemandCycleOptions {
  /** Pass the cycles already shown by the dashboard to keep demand and quota in sync. */
  demandCycles?: HourlyDemandCycle[];
}

function compareMileageThenId(a: TrainSet, b: TrainSet): number {
  return a.mileage - b.mileage || a.trainId.localeCompare(b.trainId);
}

function eligibleForPeriod(fleet: TrainSet[], period: OperatingPeriod) {
  return fleet.map((train) => ({
    train,
    result: evaluateTrainEligibility(train, period, DEFAULT_TRAIN_ELIGIBILITY_RULES),
  }));
}

function isMaintenanceAllocation(train: TrainSet, rejectionCodes: string[]): boolean {
  return train.operationalStatus === 'MAINTENANCE' || rejectionCodes.some((code) =>
    code === 'UNDER_MAINTENANCE' ||
    code === 'MAINTENANCE_DUE' ||
    code === 'MAINTENANCE_OVERDUE' ||
    code === 'CRITICAL_MAINTENANCE'
  );
}

export const DEFAULT_DEPOT: DepotConfig = {
  id: 'depot-central-01',
  code: 'DEP-C01',
  name: 'Central Metro Operations Depot',
  location: 'Line 1 Corridor, Sector 12',
  totalTracks: 16,
  totalCapacity: 24,
  nominalTrainCapacity: 1000,
  comfortFactor: 0.85, // 850 effective pax per train set
  minStandbyBuffer: 2,
};

// Builds display cycles through the replaceable forecaster contract.
export function generate24HourCycles(
  fleet: TrainSet[],
  depot: DepotConfig = DEFAULT_DEPOT,
  options: DemandCycleOptions = {}
): HourlyDemandCycle[] {
  const operatingDate = options.operatingDate ?? DEMO_OPERATING_DATE;
  const forecaster = options.forecaster ?? syntheticBaselineForecaster;
  const scenario = options.scenario ?? 'BASELINE';

  return Array.from({ length: 24 }, (_, hour) => {
    const period = getDemoOperatingPeriod(hour, operatingDate);
    const forecastRequest = createDemandForecastRequest(period, {
      scenario,
      specialEvent: options.specialEventHours?.includes(hour) ?? false,
    });
    const demandForecast = forecaster.forecast(forecastRequest);
    const predictedDemand = demandForecast.predictedDemand;
    // This legacy chart comparator remains synthetic and is explicitly labeled as such.
    const actualDemand = Math.round(predictedDemand * 0.99);
    const isPeak = forecastRequest.features.isPeakPeriod;
    const periodEligibility = eligibleForPeriod(fleet, period);
    const deploymentCandidates = periodEligibility
      .filter(({ result }) => result.eligibleForDeployment)
      .map(({ train }) => train)
      .sort(compareMileageThenId);
    const trainRequirement = calculateDemandTrainRequirement(
      demandForecast,
      {
        nominalPassengerCapacityPerTrain: depot.nominalTrainCapacity,
        comfortFactor: depot.comfortFactor,
        standbyTarget: depot.minStandbyBuffer,
      },
      deploymentCandidates.length
    );
    const requiredTrains = trainRequirement.requiredDeploymentTrains;
    const effectiveCapacity = trainRequirement.effectivePassengerCapacityPerTrain;
    const deployedTrains = Math.min(requiredTrains, deploymentCandidates.length);
    const deployedIds = new Set(deploymentCandidates.slice(0, deployedTrains).map((train) => train.trainId));
    const standbyTrains = Math.min(
      Math.max(0, depot.minStandbyBuffer),
      periodEligibility.filter(({ train, result }) => result.eligibleForStandby && !deployedIds.has(train.trainId)).length
    );
    const maintenanceTrains = periodEligibility.filter(({ train, result }) =>
      isMaintenanceAllocation(train, result.rejectionReasons.map((reason) => reason.code))
    ).length;
    const deploymentShortage = Math.max(0, requiredTrains - deployedTrains);
    const standbyShortage = Math.max(0, depot.minStandbyBuffer - standbyTrains);
    const unassignedTrains = Math.max(0, fleet.length - deployedTrains - standbyTrains - maintenanceTrains);

    const carryingCapacity = deployedTrains * effectiveCapacity;
    const satisfactionRate = Math.min(100, Math.round((carryingCapacity / actualDemand) * 100));

    return {
      hour,
      timeLabel: `${String(hour).padStart(2, '0')}:00`,
      predictedDemand,
      actualDemand,
      actualDemandProvenance: 'SYNTHETIC_REFERENCE',
      requiredTrains,
      deployedTrains,
      standbyTrains,
      maintenanceTrains,
      carryingCapacity,
      isPeak,
      satisfactionRate,
      deploymentShortage,
      standbyShortage,
      unassignedTrains,
      demandForecast,
      trainRequirement,
    };
  });
}

// Executes the existing eligibility-filtered rule allocation; legacy score fields are retained.
export function executeInductionPlanning(
  fleet: TrainSet[],
  hour: number,
  depot: DepotConfig = DEFAULT_DEPOT,
  options: InductionPlanningOptions = {}
): InductionDecisionPlan {
  const operatingDate = options.operatingDate ??
    options.demandCycles?.[hour]?.demandForecast?.operatingPeriod.operatingDate ??
    DEMO_OPERATING_DATE;
  const cycles = options.demandCycles ?? generate24HourCycles(fleet, depot, options);
  const currentCycle = cycles[hour] || cycles[8]; // default 08:00 morning peak
  const nextCycle = hour === 23
    ? generate24HourCycles(fleet, depot, {
      operatingDate: addOperatingDays(operatingDate, 1),
      scenario: options.scenario ?? currentCycle.demandForecast?.inputFeatures.scenario,
      specialEventHours: options.specialEventHours,
      forecaster: options.forecaster,
    })[0]
    : cycles[hour + 1]; // period t+1; midnight advances to the next operating date

  const requiredActive = currentCycle.requiredTrains;
  const deployedTrainIds: string[] = [];
  const standbyTrainIds: string[] = [];
  const maintenanceTrainIds: string[] = [];
  const unassignedTrainIds: string[] = [];
  const rationale: Record<string, string> = {};
  const period = currentCycle.demandForecast?.operatingPeriod ?? getDemoOperatingPeriod(hour, operatingDate);
  const eligibilityResults = eligibleForPeriod(fleet, period).map(({ result }) => result);
  const eligibilityByTrainId = new Map(eligibilityResults.map((result) => [result.trainId, result]));

  // Preserve the prototype's mileage-first selection, with a stable ID tie-breaker.
  const deployCandidates = fleet
    .filter((train) => eligibilityByTrainId.get(train.trainId)?.eligibleForDeployment)
    .sort(compareMileageThenId);
  const deployed = deployCandidates.slice(0, requiredActive);
  deployed.forEach((train) => {
    deployedTrainIds.push(train.trainId);
    rationale[train.trainId] = `Selected for deployment. Passed configured eligibility checks; mileage ${train.mileage.toLocaleString()} km.`;
  });

  const deployedIdSet = new Set(deployedTrainIds);
  const standbyCandidates = fleet
    .filter((train) => eligibilityByTrainId.get(train.trainId)?.eligibleForStandby && !deployedIdSet.has(train.trainId))
    .sort(compareMileageThenId);
  standbyCandidates.slice(0, Math.max(0, depot.minStandbyBuffer)).forEach((train) => {
    standbyTrainIds.push(train.trainId);
    rationale[train.trainId] = 'Assigned to standby explicitly; passed configured standby eligibility checks.';
  });

  const standbyIdSet = new Set(standbyTrainIds);
  for (const train of fleet) {
    if (deployedIdSet.has(train.trainId) || standbyIdSet.has(train.trainId)) continue;
    const eligibility = eligibilityByTrainId.get(train.trainId);
    const rejectionCodes = eligibility?.rejectionReasons.map((reason) => reason.code) ?? [];
    if (isMaintenanceAllocation(train, rejectionCodes)) {
      maintenanceTrainIds.push(train.trainId);
      rationale[train.trainId] = eligibility?.rejectionReasons.map((reason) => reason.message).join(' ') || 'Assigned to maintenance status.';
    } else {
      unassignedTrainIds.push(train.trainId);
      rationale[train.trainId] = eligibility?.eligibleForDeployment
        ? 'Eligible but left unassigned after deployment and standby targets were filled.'
        : eligibility?.rejectionReasons.map((reason) => reason.message).join(' ') || 'Eligibility could not be established.';
    }
  }

  // One-step lookahead evaluation for period t+1
  const projectedActiveNeeded_t1 = nextCycle.requiredTrains;
  const healthyRemainingAfterT = standbyTrainIds.length;
  const projectedDeficit = Math.max(0, projectedActiveNeeded_t1 - (deployedTrainIds.length + healthyRemainingAfterT));

  let lookaheadScore = 100;
  if (projectedDeficit > 0) {
    lookaheadScore = Math.max(30, Math.round(100 - (projectedDeficit / projectedActiveNeeded_t1) * 80));
  } else {
    lookaheadScore = Math.min(100, 85 + healthyRemainingAfterT * 3);
  }

  // Multi-objective reward calculation
  const serviceReward = deployedTrainIds.length >= requiredActive ? 50 : -60 * (requiredActive - deployedTrainIds.length);
  const maintenanceComplianceReward = maintenanceTrainIds.length * 10;
  const lookaheadPenalty = projectedDeficit * 25;
  const reward = serviceReward + maintenanceComplianceReward - lookaheadPenalty;

  const missingDeploymentTrains = Math.max(0, requiredActive - deployedTrainIds.length);
  const missingStandbyTrains = Math.max(0, depot.minStandbyBuffer - standbyTrainIds.length);

  return {
    id: `decision-${Date.now()}`,
    depotId: depot.id,
    timePeriod: `${currentCycle.timeLabel} - ${String((hour + 1) % 24).padStart(2, '0')}:00`,
    timestamp: new Date().toISOString(),
    predictedDemand: currentCycle.predictedDemand,
    requiredTrains: requiredActive,
    demandForecast: currentCycle.demandForecast,
    trainRequirement: currentCycle.trainRequirement,
    operatingPeriod: period,
    deployedTrainIds,
    standbyTrainIds,
    maintenanceTrainIds,
    unassignedTrainIds,
    eligibilityResults,
    allocationShortage: {
      requiredTrains: requiredActive,
      deployedTrains: deployedTrainIds.length,
      missingDeploymentTrains,
      standbyTarget: Math.max(0, depot.minStandbyBuffer),
      standbyAssigned: standbyTrainIds.length,
      missingStandbyTrains,
      status: missingDeploymentTrains > 0 || missingStandbyTrains > 0 ? 'SHORTAGE' : 'FEASIBLE',
    },
    lookaheadScore,
    lookaheadProjectedDeficit: projectedDeficit,
    futureReserveMargin: Math.max(0, healthyRemainingAfterT),
    reward,
    rationale,
  };
}

// Synthetic demo assumptions only; these values are not real metro fleet records or standards.
const DEMO_OPERATIONAL_FIELDS: Record<string, Partial<TrainSet>> = {
  'T-101': {
    operationalStatus: 'AVAILABLE', maintenanceDueDate: '2026-12-20T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-30T20:00:00.000Z', standbyEligible: true,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-101', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-102': {
    operationalStatus: 'MAINTENANCE', maintenanceDueDate: '2026-11-20T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-27T20:00:00.000Z', standbyEligible: false,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-102', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-103': {
    operationalStatus: 'AVAILABLE', maintenanceDueDate: '2026-12-18T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-30T20:00:00.000Z', standbyEligible: true,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-103', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-104': {
    operationalStatus: 'AVAILABLE', maintenanceDueDate: '2026-12-10T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-27T20:00:00.000Z', standbyEligible: true,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-104', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-105': {
    operationalStatus: 'STANDBY', maintenanceDueDate: '2026-12-22T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-30T20:00:00.000Z', standbyEligible: true,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-105', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-106': {
    operationalStatus: 'AVAILABLE', maintenanceDueDate: '2026-12-19T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-30T20:00:00.000Z', standbyEligible: true,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-106', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-107': {
    operationalStatus: 'AVAILABLE', maintenanceDueDate: '2026-12-21T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-30T20:00:00.000Z', standbyEligible: true,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-107', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-108': {
    operationalStatus: 'STANDBY', maintenanceDueDate: '2026-12-20T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-30T20:00:00.000Z', standbyEligible: true,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-108', status: 'EXPIRED', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2026-11-30T23:59:59.000Z' },
  },
  'T-109': {
    operationalStatus: 'UNAVAILABLE', maintenanceDueDate: '2026-12-15T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-30T20:00:00.000Z', standbyEligible: false,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-109', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-110': {
    operationalStatus: 'MAINTENANCE', maintenanceDueDate: '2026-11-15T00:00:00.000Z', mileage: 50100, mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-27T20:00:00.000Z', standbyEligible: false,
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-110', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-111': {
    operationalStatus: 'AVAILABLE', maintenanceDueDate: '2026-12-25T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-30T20:00:00.000Z', standbyEligible: true,
    activeRestrictions: [{ code: 'SYN-DEMO-CRITICAL-MAINTENANCE', description: 'Synthetic demo critical maintenance hold.', active: true, blocksDeployment: true, criticalMaintenance: true }],
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-111', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
  'T-112': {
    operationalStatus: 'AVAILABLE', maintenanceDueDate: '2026-12-26T00:00:00.000Z', mileageLimitKm: DEMO_MILEAGE_LIMIT_KM,
    lastCleaningDate: '2026-11-30T20:00:00.000Z', standbyEligible: true,
    currentAssignment: { scheduleId: 'SYN-DEMO-SHIFT-0800', periodStart: SYNTHETIC_T112_ASSIGNMENT.start, periodEnd: SYNTHETIC_T112_ASSIGNMENT.end, assignmentType: 'DEPLOYMENT' },
    fitnessCertificate: { certificateId: 'SYN-DEMO-CERT-112', status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' },
  },
};

// The old currentStatus values are retained for display. These explicit operationalStatus
// values describe this synthetic replanning demo; they are not a migration of live records.
export const INITIAL_DEMO_FLEET: TrainSet[] = ([
  {
    id: 't-101',
    trainId: 'T-101',
    depotId: 'depot-central-01',
    trainType: 'Alstom Metropolis 6-Car',
    passengerCapacity: 1000,
    mileage: 38400,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'DEPLOYED',
    trackNumber: 1,
    lastMaintenanceDate: '2026-09-15',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-102',
    trainId: 'T-102',
    depotId: 'depot-central-01',
    trainType: 'Alstom Metropolis 6-Car',
    passengerCapacity: 1000,
    mileage: 48250,
    maintenanceStatus: 'DUE',
    cleaningStatus: 'CLEAN',
    operationalReadiness: false,
    currentStatus: 'MAINTENANCE',
    trackNumber: 2,
    lastMaintenanceDate: '2026-08-10',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-103',
    trainId: 'T-103',
    depotId: 'depot-central-01',
    trainType: 'Alstom Metropolis 6-Car',
    passengerCapacity: 1000,
    mileage: 32100,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'DEPLOYED',
    trackNumber: 3,
    lastMaintenanceDate: '2026-09-20',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-104',
    trainId: 'T-104',
    depotId: 'depot-central-01',
    trainType: 'Bombardier Movia 6-Car',
    passengerCapacity: 1000,
    mileage: 45200,
    maintenanceStatus: 'OK',
    cleaningStatus: 'DIRTY',
    operationalReadiness: false,
    currentStatus: 'MAINTENANCE',
    trackNumber: 4,
    lastMaintenanceDate: '2026-09-02',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-105',
    trainId: 'T-105',
    depotId: 'depot-central-01',
    trainType: 'Bombardier Movia 6-Car',
    passengerCapacity: 1000,
    mileage: 29800,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'STANDBY',
    trackNumber: 5,
    lastMaintenanceDate: '2026-09-18',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-106',
    trainId: 'T-106',
    depotId: 'depot-central-01',
    trainType: 'Alstom Metropolis 6-Car',
    passengerCapacity: 1000,
    mileage: 35600,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'DEPLOYED',
    trackNumber: 6,
    lastMaintenanceDate: '2026-09-10',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-107',
    trainId: 'T-107',
    depotId: 'depot-central-01',
    trainType: 'Alstom Metropolis 6-Car',
    passengerCapacity: 1000,
    mileage: 41200,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'DEPLOYED',
    trackNumber: 7,
    lastMaintenanceDate: '2026-09-12',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-108',
    trainId: 'T-108',
    depotId: 'depot-central-01',
    trainType: 'Bombardier Movia 6-Car',
    passengerCapacity: 1000,
    mileage: 27500,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'STANDBY',
    trackNumber: 8,
    lastMaintenanceDate: '2026-09-22',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-109',
    trainId: 'T-109',
    depotId: 'depot-central-01',
    trainType: 'Alstom Metropolis 6-Car',
    passengerCapacity: 1000,
    mileage: 39900,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'DEPLOYED',
    trackNumber: 9,
    lastMaintenanceDate: '2026-09-14',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-110',
    trainId: 'T-110',
    depotId: 'depot-central-01',
    trainType: 'Bombardier Movia 6-Car',
    passengerCapacity: 1000,
    mileage: 49100,
    maintenanceStatus: 'DUE',
    cleaningStatus: 'CLEAN',
    operationalReadiness: false,
    currentStatus: 'MAINTENANCE',
    trackNumber: 10,
    lastMaintenanceDate: '2026-08-01',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-111',
    trainId: 'T-111',
    depotId: 'depot-central-01',
    trainType: 'Alstom Metropolis 6-Car',
    passengerCapacity: 1000,
    mileage: 31400,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'DEPLOYED',
    trackNumber: 11,
    lastMaintenanceDate: '2026-09-19',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 't-112',
    trainId: 'T-112',
    depotId: 'depot-central-01',
    trainType: 'Alstom Metropolis 6-Car',
    passengerCapacity: 1000,
    mileage: 33200,
    maintenanceStatus: 'OK',
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentStatus: 'DEPLOYED',
    trackNumber: 12,
    lastMaintenanceDate: '2026-09-17',
    updatedAt: new Date().toISOString(),
  },
] satisfies TrainSet[]).map((train) => ({
  ...train,
  ...DEMO_OPERATIONAL_FIELDS[train.trainId],
  dataProvenance: 'SYNTHETIC_DEMO',
  verificationStatus: 'UNVERIFIED',
  updatedAt: DEMO_DATA_AS_OF,
}));
