import React, { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type SyntheticMmtsSummary = {
  dataset_id: string;
  simulation_version: string;
  data_provenance: 'SYNTHETIC';
  timezone: string;
  period_start_local: string;
  period_end_local: string;
  station_count: number;
  station_hour_records: number;
  random_seed: number;
  summary_statistics: {
    mean_station_activity_per_station_hour: number;
    weekday_mean: number;
    weekend_mean: number;
    hour_of_day_mean: number[];
    station_mean_activity: Record<string, number>;
    station_names: Record<string, string>;
    morning_peak_hours: number[];
    evening_peak_hours: number[];
  };
  xgboost_training: { status: string; target_unit: string };
};
type SyntheticMmtsTrainingStatus = {
  status: string;
  model_trained: boolean;
  synthetic_pipeline_training_eligible?: boolean;
  blocking_reasons?: string[];
  run_id?: string;
  random_seed?: number;
  split?: { total_row_count?: number };
  target_unit?: string;
  metrics?: {
    evaluation_rows?: number;
    zero_actual_rows_excluded_from_mape?: number;
    baseline?: { mae?: number | null; rmse?: number | null; wape_percent?: number | null; mape_percent?: number | null; mape_evaluation_row_count?: number; mape_zero_target_exclusion_count?: number };
    xgboost?: { mae?: number | null; rmse?: number | null; wape_percent?: number | null; mape_percent?: number | null; mape_evaluation_row_count?: number; mape_zero_target_exclusion_count?: number };
  };
};

const compactNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export function describeSyntheticTrainingDatasetScope(rowCount: number | undefined): string {
  if (rowCount !== undefined && Number.isSafeInteger(rowCount) && rowCount > 0) {
    return `Training metrics use ${compactNumber.format(rowCount)} station-hour rows from a separate saved synthetic experiment dataset, not the 7-day scenario summary above.`;
  }
  return 'Training dataset row count is unavailable; these metrics belong to a separate saved synthetic experiment.';
}

export const SyntheticMmtsDemandOverview: React.FC<{ isActive?: boolean }> = ({ isActive = true }) => {
  const [summary, setSummary] = useState<SyntheticMmtsSummary | null>(null);
  const [trainingStatus, setTrainingStatus] = useState<SyntheticMmtsTrainingStatus | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch('/datasets/mmts_dataset_03_summary.json')
      .then((response) => {
        if (!response.ok) throw new Error('Summary unavailable');
        return response.json() as Promise<SyntheticMmtsSummary>;
      })
      .then((value) => {
        if (active && value.data_provenance === 'SYNTHETIC' && value.dataset_id === 'DATASET_03') setSummary(value);
        else if (active) setLoadError(true);
      })
      .catch(() => { if (active) setLoadError(true); });
    void fetch('/datasets/mmts_dataset_03_xgboost_status.json')
      .then((response) => response.ok ? response.json() as Promise<SyntheticMmtsTrainingStatus> : null)
      .then((value) => { if (active && value) setTrainingStatus(value); })
      .catch(() => { /* No status artifact means no synthetic model run has been recorded. */ });
    return () => { active = false; };
  }, []);

  const stationLeaders = useMemo(() => summary
    ? Object.entries(summary.summary_statistics.station_mean_activity)
      .sort((left, right) => right[1] - left[1])
      .slice(0, 5)
      .map(([stationId, mean]) => ({ station: summary.summary_statistics.station_names[stationId] || stationId, mean }))
    : [], [summary]);

  if (loadError) return <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900" aria-label="Synthetic MMTS demand summary unavailable">Dataset 03 summary is unavailable. Existing demand ingestion and forecasting tools remain available below.</section>;
  if (!summary) return <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600" role="status">Loading the synthetic MMTS demand summary…</section>;

  const hourly = summary.summary_statistics.hour_of_day_mean.map((mean, hour) => ({ hour: `${String(hour).padStart(2, '0')}:00`, mean }));
  const displayDate = (value: string) => value.slice(0, 10);
  const modelState = trainingStatus?.status === 'BLOCKED_BY_EXISTING_QUALITY_GATE'
    ? 'Blocked by quality gate'
    : trainingStatus?.synthetic_pipeline_training_eligible ? 'Eligible · not run'
    : trainingStatus?.model_trained ? 'Experiment completed' : 'Not run';
  const metricRows = trainingStatus?.model_trained && trainingStatus.metrics?.baseline && trainingStatus.metrics.xgboost
    ? [
      { label: 'MAE', key: 'mae' as const, suffix: '' },
      { label: 'RMSE', key: 'rmse' as const, suffix: '' },
      { label: 'WAPE', key: 'wape_percent' as const, suffix: '%' },
      { label: 'MAPE', key: 'mape_percent' as const, suffix: '%' },
    ]
    : [];

  return <section className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="synthetic-mmts-title">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-indigo-700">Dataset 03 · Hyderabad MMTS</p>
        <h2 id="synthetic-mmts-title" className="mt-1 text-xl font-bold text-slate-900">Synthetic Passenger-Demand Scenarios</h2>
        <p className="mt-1 text-sm text-slate-600">Reproducible station activity, OD and section-load simulation for pipeline development.</p>
      </div>
      <span className="rounded-full border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-indigo-900">SYNTHETIC · NOT OBSERVED</span>
    </div>

    <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-500">Local simulation period</p><p className="mt-1 text-sm font-bold text-slate-900">{displayDate(summary.period_start_local)} — {displayDate(summary.period_end_local)}</p><p className="text-xs text-slate-500">{summary.timezone} · hourly</p></div>
      <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-500">Stations</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{summary.station_count}</p><p className="text-xs text-slate-500">Dataset 01 registry</p></div>
      <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-500">Station-hour records</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{compactNumber.format(summary.station_hour_records)}</p><p className="text-xs text-slate-500">Seed {summary.random_seed}</p></div>
      <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-500">Synthetic XGBoost evaluation</p><p className="mt-1 text-sm font-bold text-amber-800">{modelState}</p><p className="text-xs text-slate-500">{trainingStatus?.model_trained ? 'See versioned offline experiment report' : 'No synthetic model metrics reported'}</p></div>
    </div>

    {metricRows.length > 0 && trainingStatus?.metrics?.baseline && trainingStatus.metrics.xgboost ? <section className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4" aria-label="Synthetic XGBoost held-out evaluation">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-base font-bold text-slate-900">Synthetic XGBoost · held-out evaluation</h3><p className="mt-1 text-xs text-slate-600">Rolling one-hour-ahead station activity. These results measure the synthetic generator only.</p></div>
        <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-bold tracking-wide text-indigo-900">SYNTHETIC · OFFLINE</span>
      </div>
      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600"><tr><th className="px-3 py-2">Metric</th><th className="px-3 py-2 text-right">Seasonal baseline</th><th className="px-3 py-2 text-right">XGBoost</th></tr></thead>
          <tbody>{metricRows.map((metric) => {
            const baselineValue = trainingStatus.metrics?.baseline?.[metric.key];
            const xgboostValue = trainingStatus.metrics?.xgboost?.[metric.key];
            const format = (value: number | null | undefined) => value == null ? '—' : `${value.toFixed(2)}${metric.suffix}`;
            return <tr key={metric.key} className="border-t border-slate-100"><th scope="row" className="px-3 py-2 font-semibold text-slate-800">{metric.label}</th><td className="px-3 py-2 text-right tabular-nums text-slate-700">{format(baselineValue)}</td><td className="px-3 py-2 text-right tabular-nums font-semibold text-slate-900">{format(xgboostValue)}</td></tr>;
          })}</tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-600">{compactNumber.format(trainingStatus.metrics.evaluation_rows || 0)} shared test rows · {compactNumber.format(trainingStatus.metrics.zero_actual_rows_excluded_from_mape || 0)} zero-activity rows excluded from MAPE (MAE, RMSE and WAPE include them).</p>
      <p className="mt-1 text-xs text-slate-600">{describeSyntheticTrainingDatasetScope(trainingStatus.split?.total_row_count)}</p>
      <p className="mt-1 text-xs text-slate-500">Run {trainingStatus.run_id || 'recorded'} · seed {trainingStatus.random_seed ?? '—'}. Station passenger activity is not onboard occupancy and is not used for train allocation.</p>
    </section> : null}

    <div className="mt-4 grid gap-4 xl:grid-cols-5">
      <div className="rounded-xl border border-slate-200 p-4 xl:col-span-3">
        <h3 className="text-sm font-bold text-slate-900">Hourly station activity profile</h3>
        <p className="mt-1 text-xs text-slate-500">Mean simulated activity per station-hour; not a train load.</p>
        <div className="mt-3 h-56" role="img" aria-label="Bar chart of simulated mean station activity by local hour">
          {isActive && <ResponsiveContainer width="100%" height="100%"><BarChart data={hourly} margin={{ left: 0, right: 8, top: 4, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="hour" interval={2} tick={{ fontSize: 11 }} />
            <YAxis width={42} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(value) => [compactNumber.format(Number(value)), 'Simulated activity']} />
            <Bar dataKey="mean" fill="#4f46e5" radius={[3, 3, 0, 0]} />
          </BarChart></ResponsiveContainer>}
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 p-4 xl:col-span-2">
        <h3 className="text-sm font-bold text-slate-900">Station comparison</h3>
        <p className="mt-1 text-xs text-slate-500">Five highest generated means from the configured profile assumptions.</p>
        <div className="mt-3 h-56" role="img" aria-label="Bar chart comparing five highest simulated station means">
          {isActive && <ResponsiveContainer width="100%" height="100%"><BarChart data={stationLeaders} layout="vertical" margin={{ left: 0, right: 10, top: 4, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" tick={{ fontSize: 11 }} />
            <YAxis dataKey="station" type="category" width={54} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(value) => [compactNumber.format(Number(value)), 'Mean activity / station-hour']} />
            <Bar dataKey="mean" fill="#0284c7" radius={[0, 3, 3, 0]} />
          </BarChart></ResponsiveContainer>}
        </div>
      </div>
    </div>
    <div className="mt-4 grid gap-3 md:grid-cols-3">
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700"><strong>Weekday mean:</strong> {compactNumber.format(summary.summary_statistics.weekday_mean)} simulated activity / station-hour</p>
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700"><strong>Weekend mean:</strong> {compactNumber.format(summary.summary_statistics.weekend_mean)} simulated activity / station-hour</p>
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"><strong>Model use:</strong> offline station-series experiment only; not induction demand.</p>
    </div>
    <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold text-indigo-900">
      <span className="rounded-full bg-indigo-50 px-3 py-1.5">Configured morning peak: {summary.summary_statistics.morning_peak_hours[0]}:00–{summary.summary_statistics.morning_peak_hours.at(-1)}:00</span>
      <span className="rounded-full bg-indigo-50 px-3 py-1.5">Configured evening peak: {summary.summary_statistics.evening_peak_hours[0]}:00–{summary.summary_statistics.evening_peak_hours.at(-1)}:00</span>
    </div>
    <p className="mt-3 text-xs text-slate-500">{summary.simulation_version}. Station profiles and hourly patterns are simulation assumptions. This data is separate from HMRL GTFS, BMRCL and genuine observations. It does not represent onboard occupancy or actual MMTS operations.</p>
    {trainingStatus?.blocking_reasons?.length ? <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Training remains blocked: {trainingStatus.blocking_reasons[0]}</p> : null}
  </section>;
};

