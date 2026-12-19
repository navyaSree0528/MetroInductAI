import type {
  DemandMeasure,
  DemandForecastResult,
  OperatingPeriod,
  TrainEligibilityResult,
  TrainSet,
} from '../types';
import {
  DEFAULT_TRAIN_ELIGIBILITY_RULES,
  evaluateTrainEligibility,
  type TrainEligibilityRules,
} from './trainEligibility';

/**
 * Demand has to be declared explicitly because hourly station entries are not
 * the same quantity as passengers simultaneously carried by a train.
 */
export type PlanningDemandMeasure = DemandMeasure;

export interface DemandPlanningAssumptions {
  /** Prototype value, not an official Metro capacity. */
  nominalPassengerCapacityPerTrain: number;
  /** Expected load as a fraction of nominal capacity; project assumption. */
  targetLoadFactor: number;
  /** Number of capacity-bearing service cycles per train in the demand window. */
  serviceCyclesPerTrainPerWindow: number;
  /** Required standby target; project policy input, not inferred from demand. */
  standbyTarget: number;
}

export interface DemandToInductionPlanningRequest {
  forecast: DemandForecastResult | null;
  demandMeasure: PlanningDemandMeasure;
  demandScope: { type: 'STATION' | 'ROUTE' | 'SYSTEM'; id?: string };
  fleet: readonly TrainSet[];
  assumptions: DemandPlanningAssumptions;
  operatingPeriod: OperatingPeriod;
  eligibilityRules?: TrainEligibilityRules;
}

export interface DemandToInductionPlanningResult {
  status: 'READY' | 'BLOCKED' | 'SHORTAGE';
  demand: {
    predictedPassengerCount: number | null;
    measure: PlanningDemandMeasure;
    scope: DemandToInductionPlanningRequest['demandScope'];
    forecastTimestamp: string | null;
    operatingPeriod: OperatingPeriod;
    forecastMethod: DemandForecastResult['method'] | null;
    provenance: DemandForecastResult['dataProvenance'] | null;
  };
  assumptions: DemandPlanningAssumptions;
  effectivePassengerCapacityPerTrainPerWindow: number | null;
  requiredTrainEquivalents: number | null;
  eligibleDeploymentTrainIds: string[];
  eligibleStandbyTrainIds: string[];
  eligibilityResults: TrainEligibilityResult[];
  requiredStandbyTrains: number;
  deploymentShortage: number | null;
  standbyShortage: number;
  constraintViolations: string[];
  warnings: string[];
  explanation: string[];
}

function assertValidAssumptions(value: DemandPlanningAssumptions): void {
  if (!Number.isFinite(value.nominalPassengerCapacityPerTrain) || value.nominalPassengerCapacityPerTrain <= 0) {
    throw new RangeError('Nominal passenger capacity per train must be positive.');
  }
  if (!Number.isFinite(value.targetLoadFactor) || value.targetLoadFactor <= 0 || value.targetLoadFactor > 1) {
    throw new RangeError('Target load factor must be greater than 0 and no greater than 1.');
  }
  if (!Number.isFinite(value.serviceCyclesPerTrainPerWindow) || value.serviceCyclesPerTrainPerWindow <= 0) {
    throw new RangeError('Service cycles per train per demand window must be positive.');
  }
  if (!Number.isInteger(value.standbyTarget) || value.standbyTarget < 0) {
    throw new RangeError('Standby target must be a non-negative integer.');
  }
}

function canCompareDemandWithTrainCapacity(measure: PlanningDemandMeasure): boolean {
  return measure === 'PASSENGERS_PER_TRAIN_LOAD_WINDOW';
}

/**
 * Produces a deterministic, explainable requirement and fleet-feasibility
 * assessment. It does not select, dispatch, or persist train assignments.
 * Hourly entry counts are deliberately blocked until converted into a
 * defensible train-load-window estimate by an upstream domain process.
 */
export function planDemandToInduction(
  request: DemandToInductionPlanningRequest
): DemandToInductionPlanningResult {
  assertValidAssumptions(request.assumptions);
  const period = request.operatingPeriod;
  const rules = request.eligibilityRules ?? DEFAULT_TRAIN_ELIGIBILITY_RULES;
  const eligibilityResults = request.fleet.map((train) => evaluateTrainEligibility(train, period, rules));
  const eligibleDeploymentTrainIds = eligibilityResults
    .filter((result) => result.eligibleForDeployment)
    .map((result) => result.trainId)
    .sort((a, b) => a.localeCompare(b));
  const eligibleStandbyTrainIds = eligibilityResults
    .filter((result) => result.eligibleForStandby)
    .map((result) => result.trainId)
    .sort((a, b) => a.localeCompare(b));

  const warnings = request.forecast ? [...request.forecast.warnings] : [];
  const constraintViolations: string[] = [];
  const explanation: string[] = [];
  const forecastMeasureMismatch = request.forecast?.demandMeasure !== undefined &&
    request.forecast.demandMeasure !== request.demandMeasure;
  const compatibleDemand = canCompareDemandWithTrainCapacity(request.demandMeasure) && !forecastMeasureMismatch;
  const capacity = compatibleDemand
    ? Math.floor(
      request.assumptions.nominalPassengerCapacityPerTrain *
      request.assumptions.targetLoadFactor *
      request.assumptions.serviceCyclesPerTrainPerWindow
    )
    : null;

  if (!compatibleDemand) {
    const rejectedMeasure = forecastMeasureMismatch ? request.forecast?.demandMeasure : request.demandMeasure;
    constraintViolations.push(
      `Demand measure ${rejectedMeasure ?? 'MISSING_OR_UNKNOWN'} is not directly comparable to passengers carried per train load window.`
    );
    warnings.push(
      'No train-equivalent estimate was produced. Hourly station, route, or system entries are flow counts and do not establish simultaneous onboard load.'
    );
  }

  const validDemand = request.forecast != null &&
    Number.isFinite(request.forecast.predictedDemand) && request.forecast.predictedDemand >= 0;
  if (!validDemand) {
    constraintViolations.push(request.forecast == null
      ? 'A demand forecast is required before a train-equivalent estimate can be calculated.'
      : 'Forecast demand must be a finite, non-negative passenger count.');
  }
  if (compatibleDemand && capacity !== null && capacity <= 0) {
    constraintViolations.push('Configured assumptions produce zero effective passenger capacity per train per window.');
  }

  const canEstimate = compatibleDemand && validDemand && capacity !== null && capacity > 0;
  const requiredTrainEquivalents = canEstimate
    ? Math.ceil(request.forecast!.predictedDemand / capacity)
    : null;
  const deploymentShortage = requiredTrainEquivalents === null
    ? null
    : Math.max(0, requiredTrainEquivalents - eligibleDeploymentTrainIds.length);
  const nonStandbyDeploymentCount = eligibleDeploymentTrainIds.filter(
    (trainId) => !eligibleStandbyTrainIds.includes(trainId)
  ).length;
  const deploymentReservation = requiredTrainEquivalents === null
    ? 0
    : Math.max(0, requiredTrainEquivalents - nonStandbyDeploymentCount);
  const standbyAvailableAfterDeployment = Math.max(0, eligibleStandbyTrainIds.length - deploymentReservation);
  const standbyShortage = Math.max(0, request.assumptions.standbyTarget - standbyAvailableAfterDeployment);

  if (capacity !== null && capacity > 0) {
    explanation.push(
      `Effective capacity = floor(${request.assumptions.nominalPassengerCapacityPerTrain} nominal passengers × ${request.assumptions.targetLoadFactor} target load factor × ${request.assumptions.serviceCyclesPerTrainPerWindow} service cycles) = ${capacity} passengers per train per demand window.`
    );
  }
  if (requiredTrainEquivalents !== null) {
    explanation.push(
      `Theoretical train equivalents = ceil(${request.forecast!.predictedDemand} passengers ÷ ${capacity} passengers per train per window) = ${requiredTrainEquivalents}.`
    );
    explanation.push('This is a capacity estimate, not a dispatch instruction or a train assignment.');
  }
  explanation.push(
    `Eligibility reused the existing evaluator for the selected operating period: ${eligibleDeploymentTrainIds.length} deployment eligible and ${eligibleStandbyTrainIds.length} standby eligible before deployment reservation.`
  );
  if (requiredTrainEquivalents !== null) {
    explanation.push(`${standbyAvailableAfterDeployment} standby eligible train(s) remain after reserving deployment capacity.`);
  }

  if (request.demandScope.type === 'STATION') {
    warnings.push('The demand scope is one station. It must not be treated as a complete route or system demand total.');
  }
  warnings.push('Route compatibility is not evaluated because the current TrainSet model has no route-compatibility field.');
  warnings.push('Nominal capacity, load factor, service cycles, and standby target are configurable prototype assumptions, not official operating standards.');
  if (request.forecast?.dataProvenance === 'SYNTHETIC') {
    warnings.push('The forecast is synthetic and illustrative; resulting requirements are illustrative as well.');
  }
  if (deploymentShortage !== null && deploymentShortage > 0) {
    constraintViolations.push(`Eligible fleet is short by ${deploymentShortage} train(s) for the theoretical deployment requirement.`);
  }
  if (standbyShortage > 0) {
    constraintViolations.push(`Eligible standby fleet is short by ${standbyShortage} train(s) against the configured standby target.`);
  }

  const status: DemandToInductionPlanningResult['status'] = !canEstimate
    ? 'BLOCKED'
    : (deploymentShortage ?? 0) > 0 || standbyShortage > 0
      ? 'SHORTAGE'
      : 'READY';

  return {
    status,
    demand: {
      predictedPassengerCount: request.forecast?.predictedDemand ?? null,
      measure: request.demandMeasure,
      scope: request.demandScope,
      forecastTimestamp: request.forecast?.forecastTimestamp ?? null,
      operatingPeriod: period,
      forecastMethod: request.forecast?.method ?? null,
      provenance: request.forecast?.dataProvenance ?? null,
    },
    assumptions: { ...request.assumptions },
    effectivePassengerCapacityPerTrainPerWindow: capacity,
    requiredTrainEquivalents,
    eligibleDeploymentTrainIds,
    eligibleStandbyTrainIds,
    eligibilityResults,
    requiredStandbyTrains: request.assumptions.standbyTarget,
    deploymentShortage,
    standbyShortage,
    constraintViolations,
    warnings: [...new Set(warnings)],
    explanation,
  };
}
