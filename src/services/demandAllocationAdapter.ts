import type { DemandForecastResult, OperatingPeriod } from '../types';

export type DemandAllocationAdapterResult =
  | { status: 'READY'; forecast: DemandForecastResult; warnings: string[] }
  | { status: 'BLOCKED'; forecast: DemandForecastResult | null; blockingReasons: string[]; warnings: string[] };

function samePeriod(left: OperatingPeriod, right: OperatingPeriod): boolean {
  return left.start === right.start && left.end === right.end;
}

/**
 * Explicit boundary into the deterministic train requirement calculation.
 * This adapter does not convert station/route entries. It only passes a
 * finite, period-matched forecast that already declares passengers per train
 * load window. The current live demo source is the synthetic baseline; the
 * Dataset 03 XGBoost model remains station-entry-only and is therefore blocked.
 */
export function adaptDemandForecastForAllocation(
  forecast: DemandForecastResult | null,
  selectedPeriod: OperatingPeriod,
): DemandAllocationAdapterResult {
  const blockingReasons: string[] = [];
  if (!forecast) blockingReasons.push('No demand forecast is available for the selected operating period.');
  else {
    if (forecast.demandMeasure !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW') {
      blockingReasons.push(`Demand measure ${forecast.demandMeasure ?? 'MISSING_OR_UNKNOWN'} is not compatible with train capacity. Station and route entry counts are not converted.`);
    }
    if (!Number.isFinite(forecast.predictedDemand) || forecast.predictedDemand < 0) {
      blockingReasons.push('Forecast demand must be a finite non-negative passenger count.');
    }
    if (!samePeriod(forecast.operatingPeriod, selectedPeriod)) {
      blockingReasons.push('Demand forecast operating period does not match the selected planning period.');
    }
    if (Date.parse(forecast.operatingPeriod.end) - Date.parse(forecast.operatingPeriod.start) !== 60 * 60 * 1000) {
      blockingReasons.push('The active allocator requires one-hour train-load windows.');
    }
    if (!Number.isFinite(Date.parse(forecast.forecastTimestamp))) {
      blockingReasons.push('Demand forecast timestamp is invalid.');
    }
  }
  return blockingReasons.length || !forecast
    ? { status: 'BLOCKED', forecast, blockingReasons, warnings: ['No train requirement or allocation demand is derived from an incompatible forecast.'] }
    : {
      status: 'READY', forecast,
      warnings: forecast.dataProvenance === 'SYNTHETIC'
        ? ['Demand is a synthetic train-load-window scenario; it is not observed MMTS passenger load.']
        : [],
    };
}
