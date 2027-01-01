import { METROINDUCT_API_URL } from './agentApi';

export interface HyderabadForecastStatus {
  status: 'INSUFFICIENT_DATA' | 'NOT_TRAINED' | 'TRAINED' | 'NEEDS_REVIEW';
  training_status: 'NOT_TRAINED' | 'TRAINED';
  target_measurement: 'STATION_ENTRIES';
  geography: 'HYDERABAD';
  transport_system: 'HYDERABAD_MMTS';
  timezone: 'Asia/Kolkata';
  forecast_horizon: 'one hour ahead per station/route series; no recursion';
  operational_use_eligible: false;
  evaluation_status: 'NOT_EVALUATED' | 'INSUFFICIENT_DATA' | 'NEEDS_REVIEW' | 'VALIDATED' | 'FAILED';
  message: string;
  model_run_id: string | null;
  source_dataset_id: string | null;
  source_filename: string | null;
  source_sha256: string | null;
  source_verification_status: 'VERIFIED' | 'UNVERIFIED' | null;
  network_snapshot_reference: string | null;
  dataset_validation_status: 'VALID' | 'INVALID' | 'NEEDS_REVIEW' | null;
  quality_gate_status: 'BLOCKED' | 'NEEDS_REVIEW' | 'QUALITY_CHECKS_PASSED' | null;
  quality_gate_reasons: string[];
  observed_hourly_coverage_percent: number | null;
  accepted_rows: number | null;
  rejected_rows: number | null;
  suspicious_rows: number | null;
  training_period_start_utc: string | null;
  training_period_end_utc: string | null;
  test_metrics: Record<string, number | null> | null;
  evaluation_report: {
    evaluation_status: 'NOT_EVALUATED' | 'INSUFFICIENT_DATA' | 'NEEDS_REVIEW' | 'VALIDATED' | 'FAILED';
    target_measurement: 'STATION_ENTRIES';
    partitions: Record<string, {
      evaluation_role: string;
      target_row_count: number;
      common_comparison_row_count: number;
      predictors: Record<string, { common_subset_metrics: {
        evaluation_row_count: number;
        mae: number | null;
        rmse: number | null;
        wape_percent: number | null;
        mape_percent: number | null;
        mape_zero_target_exclusion_count: number;
        mape_evaluation_row_count: number;
      } }>;
    }>;
  } | null;
  test_prediction_samples: Array<{
    timestamp_utc: string;
    station_id: string;
    route_id: string | null;
    actual_station_entries: number;
    xgboost_predicted_station_entries: number;
  }>;
  warnings: string[];
}

export interface HyderabadForecastRun {
  status: 'FORECASTED' | 'FORECASTED_NEEDS_REVIEW' | 'NO_PREDICTIONS';
  prediction_run_id: string;
  model_run_id: string;
  model_artifact: string;
  feature_schema_version: string;
  target_measurement: 'PREDICTED_STATION_ENTRIES';
  unit: 'passenger entries per station/route series per hour';
  forecast_horizon: 'one hour ahead per station/route series; no recursion';
  timezone: 'Asia/Kolkata';
  input_sha256: string;
  validation_status: 'VALID' | 'INVALID' | 'NEEDS_REVIEW';
  quality_gate: Record<string, unknown>;
  series_discovered: number;
  series_predicted: number;
  series_skipped: number;
  forecasts: Array<{
    station_id: string;
    route_id: string | null;
    latest_observed_timestamp_utc: string;
    predicted_timestamp_utc: string;
    predicted_station_entries: number;
  }>;
  warnings: string[];
  limitations: string[];
}

export class HyderabadForecastApiError extends Error {
  constructor(message: string) { super(message); this.name = 'HyderabadForecastApiError'; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isMetricSet(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const optionalMetric = (entry: unknown) => entry === null || (typeof entry === 'number' && Number.isFinite(entry));
  return isCount(value.evaluation_row_count) && optionalMetric(value.mae) && optionalMetric(value.rmse) &&
    optionalMetric(value.wape_percent) && optionalMetric(value.mape_percent) &&
    isCount(value.mape_zero_target_exclusion_count) && isCount(value.mape_evaluation_row_count);
}

function isEvaluationReport(value: unknown): boolean {
  if (!isRecord(value) || value.target_measurement !== 'STATION_ENTRIES' ||
      !['NOT_EVALUATED', 'INSUFFICIENT_DATA', 'NEEDS_REVIEW', 'VALIDATED', 'FAILED'].includes(String(value.evaluation_status)) ||
      !isRecord(value.partitions)) return false;
  for (const split of ['training', 'validation', 'test']) {
    const partition = value.partitions[split];
    if (partition === undefined) continue;
    if (!isRecord(partition) || typeof partition.evaluation_role !== 'string' || !isCount(partition.target_row_count) ||
        !isCount(partition.common_comparison_row_count) || !isRecord(partition.predictors)) return false;
    for (const result of Object.values(partition.predictors)) {
      if (!isRecord(result) || !isMetricSet(result.common_subset_metrics)) return false;
    }
  }
  return true;
}

export function parseHyderabadForecastStatus(value: unknown): HyderabadForecastStatus {
  if (!isRecord(value) || !['INSUFFICIENT_DATA', 'NOT_TRAINED', 'TRAINED', 'NEEDS_REVIEW'].includes(String(value.status)) ||
      !['NOT_TRAINED', 'TRAINED'].includes(String(value.training_status)) || value.target_measurement !== 'STATION_ENTRIES' ||
      value.geography !== 'HYDERABAD' || value.transport_system !== 'HYDERABAD_MMTS' ||
      value.timezone !== 'Asia/Kolkata' || value.forecast_horizon !== 'one hour ahead per station/route series; no recursion' ||
      value.operational_use_eligible !== false || typeof value.message !== 'string' || !isStringArray(value.warnings) ||
      !isStringArray(value.quality_gate_reasons) ||
      !['NOT_EVALUATED', 'INSUFFICIENT_DATA', 'NEEDS_REVIEW', 'VALIDATED', 'FAILED'].includes(String(value.evaluation_status)) ||
      !(value.evaluation_report === null || isEvaluationReport(value.evaluation_report)) ||
      !Array.isArray(value.test_prediction_samples) || value.test_prediction_samples.some((row) =>
        !isRecord(row) || typeof row.timestamp_utc !== 'string' || typeof row.station_id !== 'string' ||
        !(row.route_id === null || typeof row.route_id === 'string') ||
        typeof row.actual_station_entries !== 'number' || !Number.isFinite(row.actual_station_entries) || row.actual_station_entries < 0 ||
        typeof row.xgboost_predicted_station_entries !== 'number' || !Number.isFinite(row.xgboost_predicted_station_entries))) {
    throw new HyderabadForecastApiError('The backend returned an invalid Hyderabad model status.');
  }
  return value as unknown as HyderabadForecastStatus;
}

function parseRun(value: unknown): HyderabadForecastRun {
  if (!isRecord(value) || !['FORECASTED', 'FORECASTED_NEEDS_REVIEW', 'NO_PREDICTIONS'].includes(String(value.status)) ||
      typeof value.prediction_run_id !== 'string' || typeof value.model_run_id !== 'string' ||
      value.target_measurement !== 'PREDICTED_STATION_ENTRIES' || value.timezone !== 'Asia/Kolkata' ||
      !Array.isArray(value.forecasts) || !isStringArray(value.warnings) || !isStringArray(value.limitations) ||
      value.forecasts.some((row) => !isRecord(row) || typeof row.station_id !== 'string' ||
        !(row.route_id === null || typeof row.route_id === 'string') || typeof row.predicted_station_entries !== 'number' ||
        !Number.isFinite(row.predicted_station_entries) || row.predicted_station_entries < 0 ||
        typeof row.predicted_timestamp_utc !== 'string')) {
    throw new HyderabadForecastApiError('The backend returned an invalid Hyderabad forecast result.');
  }
  return value as unknown as HyderabadForecastRun;
}

async function requestJson(url: string, init?: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 180_000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    let body: unknown;
    try { body = await response.json(); } catch { body = null; }
    if (!response.ok) {
      const detail = isRecord(body) && typeof body.detail === 'string' ? body.detail.slice(0, 500) : 'Hyderabad forecasting backend request failed.';
      throw new HyderabadForecastApiError(detail);
    }
    return body;
  } catch (error) {
    if (error instanceof HyderabadForecastApiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw new HyderabadForecastApiError('Hyderabad forecast request timed out.');
    throw new HyderabadForecastApiError('Hyderabad forecasting backend is unavailable.');
  } finally { clearTimeout(timeout); }
}

export async function getHyderabadForecastStatus(): Promise<HyderabadForecastStatus> {
  return parseHyderabadForecastStatus(await requestJson(`${METROINDUCT_API_URL}/api/v1/forecasts/hyderabad/status`));
}

export async function runHyderabadStationEntryForecast(file: File, networkSnapshotReference: string): Promise<HyderabadForecastRun> {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('column_mapping', JSON.stringify({
    timestamp: 'timestamp_utc', passenger_count: 'passenger_count', station_id: 'station_id',
    route_id: 'route_id', station_level: true,
  }));
  form.append('measurement_type', 'STATION_ENTRIES');
  form.append('network_snapshot_reference', networkSnapshotReference);
  return parseRun(await requestJson(`${METROINDUCT_API_URL}/api/v1/forecasts/hyderabad/run`, { method: 'POST', body: form }));
}
