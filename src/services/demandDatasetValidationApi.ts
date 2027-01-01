import { METROINDUCT_API_URL } from './agentApi';
import type { DemandColumnMapping } from '../types';

export interface BackendDatasetValidationResult {
  dataset_status: 'VALID' | 'INVALID' | 'NEEDS_REVIEW';
  quality_gate: {
    status: 'BLOCKED' | 'NEEDS_REVIEW' | 'QUALITY_CHECKS_PASSED';
    minimum_coverage_percent: number;
    reasons: string[];
    operational_use_eligible: false;
    exploratory_analysis_eligible: boolean;
    baseline_forecast_eligible: boolean;
    prototype_training_eligible: boolean;
  };
  report: {
    total_rows_read: number;
    accepted_rows: number;
    rejected_rows: number;
    duplicate_count: number;
    observed_hourly_coverage_percent: number;
    missing_hourly_intervals: number;
    validation_warnings: string[];
    validation_errors: string[];
    legacy_global_suspicious_count?: number;
    station_aware_suspicious_count?: number;
    insufficient_station_history_count?: number;
    validation_scope?: string;
    threshold_set_id?: string | null;
    missingness_classification?: string;
  };
}

export class DatasetValidationApiError extends Error {
  readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'DatasetValidationApiError';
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

export function parseBackendDatasetValidation(value: unknown): BackendDatasetValidationResult {
  if (!isRecord(value) || !isRecord(value.quality_gate) || !isRecord(value.report)) {
    throw new DatasetValidationApiError('The ML backend returned an unsupported validation result.');
  }
  const gate = value.quality_gate;
  const report = value.report;
  const valid = ['VALID', 'INVALID', 'NEEDS_REVIEW'].includes(String(value.dataset_status)) &&
    ['BLOCKED', 'NEEDS_REVIEW', 'QUALITY_CHECKS_PASSED'].includes(String(gate.status)) &&
    typeof gate.minimum_coverage_percent === 'number' && Number.isFinite(gate.minimum_coverage_percent) &&
    gate.minimum_coverage_percent >= 0 && gate.minimum_coverage_percent <= 100 &&
    isStringArray(gate.reasons) && gate.operational_use_eligible === false &&
    (gate.exploratory_analysis_eligible === undefined || typeof gate.exploratory_analysis_eligible === 'boolean') &&
    (gate.baseline_forecast_eligible === undefined || typeof gate.baseline_forecast_eligible === 'boolean') &&
    (gate.prototype_training_eligible === undefined || typeof gate.prototype_training_eligible === 'boolean') &&
    isNonNegativeInteger(report.total_rows_read) && isNonNegativeInteger(report.accepted_rows) &&
    isNonNegativeInteger(report.rejected_rows) && report.total_rows_read === report.accepted_rows + report.rejected_rows &&
    isNonNegativeInteger(report.duplicate_count) &&
    typeof report.observed_hourly_coverage_percent === 'number' && Number.isFinite(report.observed_hourly_coverage_percent) &&
    report.observed_hourly_coverage_percent >= 0 && report.observed_hourly_coverage_percent <= 100 &&
    isNonNegativeInteger(report.missing_hourly_intervals) &&
    isStringArray(report.validation_warnings) && isStringArray(report.validation_errors);
  if (!valid) throw new DatasetValidationApiError('The ML backend returned an invalid validation result.');
  return {
    ...value,
    quality_gate: {
      ...gate,
      exploratory_analysis_eligible: gate.exploratory_analysis_eligible === true,
      baseline_forecast_eligible: gate.baseline_forecast_eligible === true,
      prototype_training_eligible: gate.prototype_training_eligible === true,
    },
  } as unknown as BackendDatasetValidationResult;
}

export async function validateDemandDatasetWithBackend(
  file: File,
  mapping: Partial<DemandColumnMapping>,
  timezoneOffsetMinutes = 330,
): Promise<BackendDatasetValidationResult> {
  const columnMapping = {
    timestamp: mapping.timestamp || undefined,
    date: mapping.date || undefined,
    hour: mapping.hour || undefined,
    passenger_count: mapping.passengerCount || '',
    station_id: mapping.stationId || undefined,
    route_id: mapping.routeId || undefined,
    data_source: mapping.dataSource || undefined,
    station_level: Boolean(mapping.stationId),
  };
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('column_mapping', JSON.stringify(columnMapping));
  form.append('timezone_offset_minutes', String(timezoneOffsetMinutes));
  form.append('interval_minutes', '60');
  form.append('dataset_name', file.name);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 180_000);
  try {
    let response: Response;
    try {
      response = await fetch(`${METROINDUCT_API_URL}/api/v1/datasets/validate`, {
        method: 'POST',
        body: form,
        signal: controller.signal,
        credentials: 'omit',
      });
    } catch {
      if (controller.signal.aborted) throw new DatasetValidationApiError('Backend dataset validation timed out.');
      throw new DatasetValidationApiError('The ML backend could not validate the uploaded dataset.');
    }
    let body: unknown;
    try { body = await response.json(); } catch { body = null; }
    if (!response.ok) {
      const detail = isRecord(body) && typeof body.detail === 'string' ? body.detail.slice(0, 300) : '';
      throw new DatasetValidationApiError(detail || 'The ML backend could not validate the uploaded dataset.', response.status);
    }
    return parseBackendDatasetValidation(body);
  } finally {
    clearTimeout(timeoutId);
  }
}
