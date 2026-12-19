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

export async function getAblationBenchmarks(): Promise<AblationBenchmarkResponse> {
  let response: Response;
  try {
    response = await fetch(`${METROINDUCT_API_URL}/api/v1/benchmarks/ablation`, { method: 'GET' });
  } catch {
    throw new Error('Benchmark service is unavailable. Start the ML backend to load saved experiment artifacts.');
  }
  if (!response.ok) throw new Error('Saved benchmark artifacts could not be loaded.');
  const value: unknown = await response.json();
  if (!isRecord(value) || !(value.study === null || isRecord(value.study)) ||
      !(value.historical_run === null || isRecord(value.historical_run)) || typeof value.current_source_status !== 'string' ||
      !(value.message === null || typeof value.message === 'string')) {
    throw new Error('The ML backend returned an invalid benchmark artifact.');
  }
  return value as unknown as AblationBenchmarkResponse;
}
