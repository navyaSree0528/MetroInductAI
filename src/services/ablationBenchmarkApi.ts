import { METROINDUCT_API_URL } from './agentApi';

export interface AblationResultRow {
  name: string;
  status: 'COMPLETED' | 'SAVED_HISTORICAL' | 'BLOCKED';
  feature_groups: string[];
  metrics: Record<string, number | null> | null;
  model_version?: string;
  training_duration_seconds?: number | null;
  inference_duration_seconds?: number | null;
  reason?: string;
}

export interface SavedHistoricalRun {
  run_id: string;
  created_at_utc: string;
  source_filename: string;
  source_sha256: string;
  validation_status: string;
  coverage_percent: number;
  model_version: string;
  test_start: string;
  test_end: string;
  test_row_count: number;
  metric_label_correction: { status: 'APPLIED'; correction_file: string; scope: string } | null;
  baseline_metrics: Record<string, number | null>;
  xgboost_metrics: Record<string, number | null>;
}

export interface AblationBenchmarkResponse {
  study: { study: { study_id: string; created_at_utc: string; status: string }; dataset: Record<string, unknown>; experiments: AblationResultRow[]; reasons: string[] } | null;
  historical_run: SavedHistoricalRun | null;
  current_source_status: string;
  message: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isMetricRecord(value: unknown): value is Record<string, number | null> {
  return isRecord(value) && Object.values(value).every((item) => item === null || (typeof item === 'number' && Number.isFinite(item)));
}

function isExperiment(value: unknown): value is AblationResultRow {
  if (!isRecord(value)) return false;
  return typeof value.name === 'string' && ['COMPLETED', 'SAVED_HISTORICAL', 'BLOCKED'].includes(String(value.status)) &&
    isStringArray(value.feature_groups) && (value.metrics === null || isMetricRecord(value.metrics)) &&
    (value.model_version === undefined || typeof value.model_version === 'string') &&
    (value.training_duration_seconds === undefined || value.training_duration_seconds === null || (typeof value.training_duration_seconds === 'number' && Number.isFinite(value.training_duration_seconds) && value.training_duration_seconds >= 0)) &&
    (value.inference_duration_seconds === undefined || value.inference_duration_seconds === null || (typeof value.inference_duration_seconds === 'number' && Number.isFinite(value.inference_duration_seconds) && value.inference_duration_seconds >= 0)) &&
    (value.reason === undefined || typeof value.reason === 'string');
}

function isStudy(value: unknown): boolean {
  if (value === null) return true;
  if (!isRecord(value) || !isRecord(value.study) || !isRecord(value.dataset)) return false;
  return typeof value.study.study_id === 'string' && typeof value.study.created_at_utc === 'string' &&
    typeof value.study.status === 'string' && Array.isArray(value.experiments) && value.experiments.every(isExperiment) &&
    isStringArray(value.reasons);
}

function isHistoricalRun(value: unknown): value is SavedHistoricalRun | null {
  if (value === null) return true;
  if (!isRecord(value)) return false;
  const correction = value.metric_label_correction;
  return typeof value.run_id === 'string' && typeof value.created_at_utc === 'string' && typeof value.source_filename === 'string' &&
    typeof value.source_sha256 === 'string' && /^[0-9a-f]{64}$/.test(value.source_sha256) && typeof value.validation_status === 'string' &&
    typeof value.coverage_percent === 'number' && Number.isFinite(value.coverage_percent) && value.coverage_percent >= 0 && value.coverage_percent <= 100 &&
    typeof value.model_version === 'string' && typeof value.test_start === 'string' && typeof value.test_end === 'string' &&
    typeof value.test_row_count === 'number' && Number.isInteger(value.test_row_count) && value.test_row_count >= 0 &&
    (correction === null || (isRecord(correction) && correction.status === 'APPLIED' && typeof correction.correction_file === 'string' && typeof correction.scope === 'string')) &&
    isMetricRecord(value.baseline_metrics) && isMetricRecord(value.xgboost_metrics);
}

export async function getAblationBenchmarks(timeoutMs = 15_000): Promise<AblationBenchmarkResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(`${METROINDUCT_API_URL}/api/v1/benchmarks/ablation`, { method: 'GET', signal: controller.signal });
    } catch {
      if (controller.signal.aborted) throw new Error('Benchmark request timed out. Check the ML backend and try again.');
      throw new Error('Benchmark service is unavailable. Start the ML backend to load saved experiment artifacts.');
    }
    if (!response.ok) throw new Error(`Saved benchmark artifacts could not be loaded (HTTP ${response.status}).`);
    let value: unknown;
    try { value = await response.json(); } catch { throw new Error('The ML backend returned unreadable benchmark data.'); }
    if (!isRecord(value) || !isStudy(value.study) || !isHistoricalRun(value.historical_run) ||
        typeof value.current_source_status !== 'string' || !(value.message === null || typeof value.message === 'string')) {
      throw new Error('The ML backend returned an invalid benchmark artifact.');
    }
    return value as unknown as AblationBenchmarkResponse;
  } finally {
    clearTimeout(timeout);
  }
}
