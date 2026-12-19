import type { DemandForecastResult, DemandTrainRequirement, DemandTrainRequirementConfig } from '../types';

/**
 * Converts forecast passengers into fleet counts. It does not select trains;
 * the allocator remains responsible for applying eligibility and making assignments.
 */
export function calculateDemandTrainRequirement(
  forecast: DemandForecastResult,
  config: DemandTrainRequirementConfig,
  eligibleTrainCount?: number
): DemandTrainRequirement {
  if (forecast.demandMeasure !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW') {
    const measure = forecast.demandMeasure ?? 'MISSING_OR_UNKNOWN';
    throw new RangeError(
      `Demand measure ${measure} is not directly comparable to train capacity. ` +
      'No train requirement was calculated. Provide a validated passenger load per train load window; ' +
      'station, route, or system entry counts need an explicit, validated conversion methodology.'
    );
  }
  if (!Number.isFinite(forecast.predictedDemand) || forecast.predictedDemand < 0) {
    throw new RangeError('Predicted demand must be a finite non-negative passenger count.');
  }
  if (!Number.isFinite(config.nominalPassengerCapacityPerTrain) || config.nominalPassengerCapacityPerTrain <= 0) {
    throw new RangeError('Nominal passenger capacity per train must be positive.');
  }
  if (!Number.isFinite(config.comfortFactor) || config.comfortFactor <= 0 || config.comfortFactor > 1) {
    throw new RangeError('Comfort factor must be greater than 0 and no greater than 1.');
  }
  if (!Number.isInteger(config.standbyTarget) || config.standbyTarget < 0) {
    throw new RangeError('Standby target must be a non-negative integer.');
  }
  if (eligibleTrainCount !== undefined && (!Number.isInteger(eligibleTrainCount) || eligibleTrainCount < 0)) {
    throw new RangeError('Eligible train count must be a non-negative integer.');
  }

  const effectivePassengerCapacityPerTrain = Math.round(
    config.nominalPassengerCapacityPerTrain * config.comfortFactor
  );
  if (effectivePassengerCapacityPerTrain <= 0) {
    throw new RangeError('Configured values produce zero effective capacity per train.');
  }
  const requiredDeploymentTrains = Math.ceil(forecast.predictedDemand / effectivePassengerCapacityPerTrain);
  const totalRequiredTrains = requiredDeploymentTrains + config.standbyTarget;

  return {
    predictedDemand: forecast.predictedDemand,
    effectivePassengerCapacityPerTrain,
    requiredDeploymentTrains,
    configuredStandbyTrains: config.standbyTarget,
    totalRequiredTrains,
    ...(eligibleTrainCount === undefined ? {} : {
      eligibleTrainCount,
      deploymentShortage: Math.max(0, requiredDeploymentTrains - eligibleTrainCount),
      totalFleetShortage: Math.max(0, totalRequiredTrains - eligibleTrainCount),
    }),
  };
}
