import { METROINDUCT_API_URL } from './agentApi';

export type ForecastQualityGateStatus = 'BLOCKED' | 'NEEDS_REVIEW' | 'QUALITY_CHECKS_PASSED';

export interface ForecastRegressionMetrics {
  evaluation_row_count: number;
  mae: number | null;
  rmse: number | null;
  wape_percent: number | null;
  mape_percent: number | null;
  mape_zero_target_exclusion_count: number;
  mape_evaluation_row_count: number;
}

export interface ForecastModelEvaluation {
  model_run_id: string;
  source_filename: string;
  source_sha256: string;
  source_validation_status: 'VALID' | 'NEEDS_REVIEW';
  feature_schema_version: string;
  test_period_start_timestamp_utc: string;
  test_period_end_timestamp_utc: string;
  test_unique_timestamp_count: number;
  test_row_count: number;
  same_rows_for_both_predictors: true;
  baseline_method: 'station_route_specific_hour_of_week_mean';
  baseline_metrics: ForecastRegressionMetrics;
  xgboost_metrics: ForecastRegressionMetrics;
  actual_prediction_pairs_included: false;
}

export interface DemandForecastRunResult {
  status: 'FORECASTED' | 'FORECASTED_NEEDS_REVIEW' | 'NO_PREDICTIONS';
  prediction_run_id: string;
  run_created_at_utc: string;
  source: {
    source_filename: string;
    source_sha256: string;
    dataset_designation: string;
    dataset_identity_verified_by_pipeline: false;
    validation_status: 'VALID' | 'INVALID' | 'NEEDS_REVIEW';
    quality_gate: {
      status: ForecastQualityGateStatus;
      minimum_coverage_percent: number;
      reasons: string[];
      operational_use_eligible: false;
    };
    total_rows_read: number;
    accepted_rows: number;
    rejected_rows: number;
    missing_passenger_counts: number;
    observed_hourly_coverage_percent: number;
    missing_hourly_intervals: number;
    suspicious_count: number;
    timezone_offset_minutes: number;
    validation_warnings: string[];
  };
  model: {
    run_id: string;
    artifact: string;
    feature_schema_version: string;
    timezone_offset_minutes: number;
  };
  model_evaluation?: ForecastModelEvaluation | null;
  prediction_scope: 'single next-hour prediction per station/route series; no recursion';
  demand_measure: 'PREDICTED_PASSENGER_ENTRIES_PER_STATION_ROUTE_SERIES_PER_HOUR';
  demand_scope: 'STATION_ROUTE_SERIES';
  series_discovered: number;
  series_predicted: number;
  series_skipped: number;
  forecasts: Array<{
    station_id: string;
    route_id: string | null;
    latest_observed_timestamp_utc: string;
    predicted_timestamp_utc: string;
    predicted_passenger_entries: number;
  }>;
  forecasts_truncated: boolean;
  warnings: string[];
  limitations: string[];
}

export interface DemandForecastColumnMapping {
  timestamp?: string;
  date?: string;
  hour?: string;
  passenger_count: string;
  station_id: string;
  route_id?: string;
  station_level: true;
}

export class DemandForecastApiError extends Error {
  readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'DemandForecastApiError';
    this.statusCode = statusCode;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isRegressionMetrics(value: unknown): value is ForecastRegressionMetrics {
  if (!isRecord(value)) return false;
  const nullableMetric = (entry: unknown) => entry === null || (typeof entry === 'number' && Number.isFinite(entry) && entry >= 0);
  return isNonNegativeInteger(value.evaluation_row_count) &&
    nullableMetric(value.mae) && nullableMetric(value.rmse) && nullableMetric(value.wape_percent) && nullableMetric(value.mape_percent) &&
    isNonNegativeInteger(value.mape_zero_target_exclusion_count) &&
    isNonNegativeInteger(value.mape_evaluation_row_count) &&
    value.mape_zero_target_exclusion_count + value.mape_evaluation_row_count === value.evaluation_row_count;
}

function isModelEvaluation(value: unknown): value is ForecastModelEvaluation {
  if (!isRecord(value)) return false;
  return typeof value.model_run_id === 'string' && typeof value.source_filename === 'string' &&
    typeof value.source_sha256 === 'string' && /^[0-9a-f]{64}$/.test(value.source_sha256) &&
    ['VALID', 'NEEDS_REVIEW'].includes(String(value.source_validation_status)) &&
    typeof value.feature_schema_version === 'string' &&
    typeof value.test_period_start_timestamp_utc === 'string' && typeof value.test_period_end_timestamp_utc === 'string' &&
    isNonNegativeInteger(value.test_unique_timestamp_count) && value.test_unique_timestamp_count > 0 &&
    isNonNegativeInteger(value.test_row_count) && value.test_row_count > 0 &&
    value.same_rows_for_both_predictors === true &&
    value.baseline_method === 'station_route_specific_hour_of_week_mean' &&
    isRegressionMetrics(value.baseline_metrics) && isRegressionMetrics(value.xgboost_metrics) &&
    value.baseline_metrics.evaluation_row_count === value.test_row_count &&
    value.xgboost_metrics.evaluation_row_count === value.test_row_count &&
    value.actual_prediction_pairs_included === false;
}

export function parseDemandForecastRunResult(value: unknown): DemandForecastRunResult {
  if (!isRecord(value) || !isRecord(value.source) || !isRecord(value.model)) {
    throw new DemandForecastApiError('The ML backend returned an unsupported forecast result.');
  }
  const source = value.source;
  const quality = source.quality_gate;
  const model = value.model;
  if (!isRecord(quality)) throw new DemandForecastApiError('The ML backend returned an invalid forecast result.');
  const valid = ['FORECASTED', 'FORECASTED_NEEDS_REVIEW', 'NO_PREDICTIONS'].includes(String(value.status)) &&
    typeof value.prediction_run_id === 'string' && typeof value.run_created_at_utc === 'string' &&
    typeof source.source_filename === 'string' && typeof source.source_sha256 === 'string' &&
    typeof source.dataset_designation === 'string' && source.dataset_identity_verified_by_pipeline === false &&
    ['VALID', 'INVALID', 'NEEDS_REVIEW'].includes(String(source.validation_status)) &&
    ['BLOCKED', 'NEEDS_REVIEW', 'QUALITY_CHECKS_PASSED'].includes(String(quality.status)) &&
    quality.operational_use_eligible === false && typeof quality.minimum_coverage_percent === 'number' &&
    Number.isFinite(quality.minimum_coverage_percent) && quality.minimum_coverage_percent >= 0 && quality.minimum_coverage_percent <= 100 &&
    isStringArray(quality.reasons) && typeof model.run_id === 'string' && typeof model.artifact === 'string' &&
    typeof model.feature_schema_version === 'string' &&
    isNonNegativeInteger(source.total_rows_read) && isNonNegativeInteger(source.accepted_rows) &&
    isNonNegativeInteger(source.rejected_rows) && isNonNegativeInteger(source.missing_passenger_counts) &&
    typeof source.observed_hourly_coverage_percent === 'number' && Number.isFinite(source.observed_hourly_coverage_percent) &&
    source.observed_hourly_coverage_percent >= 0 && source.observed_hourly_coverage_percent <= 100 &&
    isNonNegativeInteger(source.missing_hourly_intervals) && isNonNegativeInteger(source.suspicious_count) &&
    typeof source.timezone_offset_minutes === 'number' && Number.isInteger(source.timezone_offset_minutes) &&
    source.timezone_offset_minutes >= -840 && source.timezone_offset_minutes <= 840 &&
    typeof model.timezone_offset_minutes === 'number' && Number.isInteger(model.timezone_offset_minutes) &&
    model.timezone_offset_minutes >= -840 && model.timezone_offset_minutes <= 840 &&
    isNonNegativeInteger(value.series_discovered) && isNonNegativeInteger(value.series_predicted) &&
    isNonNegativeInteger(value.series_skipped) && isStringArray(source.validation_warnings) &&
    value.prediction_scope === 'single next-hour prediction per station/route series; no recursion' &&
    value.demand_measure === 'PREDICTED_PASSENGER_ENTRIES_PER_STATION_ROUTE_SERIES_PER_HOUR' &&
    value.demand_scope === 'STATION_ROUTE_SERIES' && Array.isArray(value.forecasts) &&
    value.forecasts.length <= 10 && typeof value.forecasts_truncated === 'boolean' &&
    isStringArray(value.warnings) && isStringArray(value.limitations) &&
    (value.model_evaluation === undefined || value.model_evaluation === null || isModelEvaluation(value.model_evaluation)) &&
    value.forecasts.every((item) => isRecord(item) && typeof item.station_id === 'string' &&
      (item.route_id === null || typeof item.route_id === 'string') &&
      typeof item.latest_observed_timestamp_utc === 'string' && typeof item.predicted_timestamp_utc === 'string' &&
      typeof item.predicted_passenger_entries === 'number' && Number.isFinite(item.predicted_passenger_entries));
  if (!valid) throw new DemandForecastApiError('The ML backend returned an invalid forecast result.');
  return value as unknown as DemandForecastRunResult;
}

export async function runDemandForecast(
  file: File,
  mapping: DemandForecastColumnMapping,
  timezoneOffsetMinutes = 330,
): Promise<DemandForecastRunResult> {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('column_mapping', JSON.stringify(mapping));
  form.append('timezone_offset_minutes', String(timezoneOffsetMinutes));

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 180_000);
  try {
    const response = await fetch(`${METROINDUCT_API_URL}/api/v1/forecasts/run`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    let body: unknown;
    try { body = await response.json(); } catch { body = null; }
    if (!response.ok) {
      const detail = isRecord(body) && typeof body.detail === 'string' ? body.detail.slice(0, 500) : '';
      throw new DemandForecastApiError(detail || 'The ML backend could not run the forecast.', response.status);
    }
    return parseDemandForecastRunResult(body);
  } catch (error) {
    if (error instanceof DemandForecastApiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new DemandForecastApiError('Forecast request timed out. Check the backend and try again.');
    }
    throw new DemandForecastApiError('The forecasting backend is unavailable. Start FastAPI and try again.');
  } finally {
    clearTimeout(timeoutId);
  }
}
