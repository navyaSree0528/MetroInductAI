import type {
  DemandDayOfWeek,
  DemandForecastRequest,
  DemandForecastResult,
  DemandForecastScenario,
  DemandForecaster,
  OperatingPeriod,
} from '../types';

const DAY_NAMES: readonly DemandDayOfWeek[] = [
  'SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY',
];

/** Explicitly illustrative factors, not fitted to passenger observations. */
export const SYNTHETIC_DEMAND_PROFILE = {
  weekdayMultiplier: 1,
  weekendMultiplier: 0.72,
  specialEventMultiplier: 1.25,
  demonstrationSurgeMultiplier: 1.3,
} as const;

export interface DemandForecastRequestOptions {
  scenario?: DemandForecastScenario;
  specialEvent?: boolean;
  scenarioMultiplier?: number;
  forecastAsOf?: string;
}

function parseInstant(value: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new RangeError(`Invalid ISO 8601 instant: ${value}`);
  return parsed;
}

function localDateFor(period: OperatingPeriod): string {
  if (period.operatingDate) return period.operatingDate;
  return new Date(parseInstant(period.start)).toISOString().slice(0, 10);
}

function validateOperatingPeriod(period: OperatingPeriod): { start: number; end: number; date: string; hour: number } {
  const start = parseInstant(period.start);
  const end = parseInstant(period.end);
  if (start >= end) throw new RangeError('Operating period start must be before its end.');
  const date = localDateFor(period);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new RangeError('Operating date must use YYYY-MM-DD format.');
  const [, yearText, monthText, dayText] = match;
  const dayCheck = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
  if (
    dayCheck.getUTCFullYear() !== Number(yearText) ||
    dayCheck.getUTCMonth() !== Number(monthText) - 1 ||
    dayCheck.getUTCDate() !== Number(dayText)
  ) throw new RangeError('Operating date is not a valid calendar date.');

  const hour = period.hour ?? new Date(start).getUTCHours();
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new RangeError('Forecast hour must be from 0 through 23.');
  return { start, end, date, hour };
}

function isPeakHour(hour: number): boolean {
  return (hour >= 7 && hour <= 10) || (hour >= 17 && hour <= 20);
}

export function createDemandForecastRequest(
  operatingPeriod: OperatingPeriod,
  options: DemandForecastRequestOptions = {}
): DemandForecastRequest {
  const { start, end, date, hour } = validateOperatingPeriod(operatingPeriod);
  if (end - start !== 60 * 60 * 1000) {
    throw new RangeError('The synthetic baseline currently supports one-hour operating periods.');
  }
  const dayIndex = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  const dayOfWeek = DAY_NAMES[dayIndex];
  const scenario = options.scenario ?? 'BASELINE';
  const scenarioMultiplier = options.scenarioMultiplier ?? (
    scenario === 'SURGE' ? SYNTHETIC_DEMAND_PROFILE.demonstrationSurgeMultiplier : 1
  );
  if (!Number.isFinite(scenarioMultiplier) || scenarioMultiplier <= 0) {
    throw new RangeError('Scenario multiplier must be a finite positive number.');
  }
  if (options.forecastAsOf !== undefined) parseInstant(options.forecastAsOf);

  return {
    operatingPeriod,
    forecastHorizonHours: 1,
    features: {
      hour,
      dayOfWeek,
      isWeekend: dayOfWeek === 'SATURDAY' || dayOfWeek === 'SUNDAY',
      isPeakPeriod: isPeakHour(hour),
      specialEvent: options.specialEvent ?? false,
      scenario,
      scenarioMultiplier,
    },
    forecastAsOf: options.forecastAsOf,
  };
}

function hourlyProfile(hour: number): number {
  if (hour >= 7 && hour <= 10) {
    const peakFactor = 1 - Math.abs(hour - 8.5) * 0.4;
    return 7500 + peakFactor * 5200;
  }
  if (hour > 10 && hour < 17) return 3800 + Math.sin(hour) * 600;
  if (hour >= 17 && hour <= 20) {
    const peakFactor = 1 - Math.abs(hour - 18) * 0.35;
    return 8200 + peakFactor * 5400;
  }
  if (hour >= 21) return 2400 - (hour - 21) * 700;
  if (hour <= 5) return 500;
  return 1200;
}

/** Deterministic placeholder implementing the contract intended for future forecasters. */
export class SyntheticBaselineForecaster implements DemandForecaster {
  readonly method = 'SYNTHETIC_BASELINE' as const;

  forecast(request: DemandForecastRequest): DemandForecastResult {
    const { start, end, date, hour } = validateOperatingPeriod(request.operatingPeriod);
    if (request.forecastHorizonHours !== 1 || end - start !== 60 * 60 * 1000) {
      throw new RangeError('SyntheticBaselineForecaster supports exactly one-hour forecasts.');
    }
    if (!Number.isFinite(request.features.scenarioMultiplier) || request.features.scenarioMultiplier <= 0) {
      throw new RangeError('Scenario multiplier must be a finite positive number.');
    }
    const dayOfWeek = DAY_NAMES[new Date(`${date}T00:00:00.000Z`).getUTCDay()];
    const isWeekend = dayOfWeek === 'SATURDAY' || dayOfWeek === 'SUNDAY';
    if (
      request.features.hour !== hour ||
      request.features.dayOfWeek !== dayOfWeek ||
      request.features.isWeekend !== isWeekend ||
      request.features.isPeakPeriod !== isPeakHour(hour)
    ) {
      throw new RangeError('Forecast calendar features must match the operating period.');
    }
    if (request.forecastAsOf !== undefined) parseInstant(request.forecastAsOf);

    const dayMultiplier = request.features.isWeekend
      ? SYNTHETIC_DEMAND_PROFILE.weekendMultiplier
      : SYNTHETIC_DEMAND_PROFILE.weekdayMultiplier;
    const eventMultiplier = request.features.specialEvent
      ? SYNTHETIC_DEMAND_PROFILE.specialEventMultiplier
      : 1;
    const predictedDemand = Math.max(0, Math.round(
      hourlyProfile(hour) * dayMultiplier * eventMultiplier * request.features.scenarioMultiplier
    ));
    const warnings = [
      'Illustrative synthetic baseline; this value is not measured metro passenger demand.',
      'For the demo only, the generated value is explicitly defined as a comparable passenger load-window quantity; it is not converted from station entries.',
    ];
    if (request.features.scenario === 'SURGE') warnings.push('A configurable synthetic surge multiplier was applied.');

    return {
      predictedDemand,
      // This synthetic generator defines its own hypothetical compatible quantity;
      // it does not infer a load from station entries or real ridership data.
      demandMeasure: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW',
      operatingPeriod: request.operatingPeriod,
      forecastTimestamp: request.forecastAsOf ?? request.operatingPeriod.start,
      method: this.method,
      modelName: 'Synthetic hourly profile',
      dataProvenance: 'SYNTHETIC',
      inputFeatures: { ...request.features },
      warnings,
    };
  }
}

export const syntheticBaselineForecaster = new SyntheticBaselineForecaster();
