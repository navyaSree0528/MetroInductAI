import { useEffect, useState } from 'react';
import { AlertTriangle, FlaskConical, RefreshCw } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AblationBenchmarkResponse, AblationResultRow, getAblationBenchmarks } from '../services/ablationBenchmarkApi';

const panel = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm';
const metricNames = ['MAE', 'RMSE', 'WAPE', 'MAPE'] as const;
const metricKey = { MAE: 'mae', RMSE: 'rmse', WAPE: 'wape_percent', MAPE: 'mape_percent' } as const;
const experimentNames = [
  ['baseline', 'Hour-of-week baseline'],
  ['xgboost_without_lag', 'XGBoost without lag'],
  ['xgboost_without_rolling', 'XGBoost without rolling'],
  ['xgboost_without_calendar', 'XGBoost without calendar'],
  ['xgboost_full', 'Full XGBoost'],
] as const;

function MetricCells({ metrics }: { metrics: Record<string, number | null> | null | undefined }) {
  return <>{metricNames.map((name) => <td key={name} className="px-3 py-2 text-right tabular-nums">{metrics?.[metricKey[name]] == null ? '—' : `${Number(metrics[metricKey[name]]).toFixed(2)}${name === 'WAPE' || name === 'MAPE' ? '%' : ''}`}</td>)}</>;
}

function MetricDeltas({ metrics, reference }: { metrics: Record<string, number | null> | null | undefined; reference: Record<string, number | null> | null | undefined }) {
  return <td className="px-3 py-2 text-right text-[10px] tabular-nums text-slate-500">{metricNames.map((metric) => {
    const value = metrics?.[metricKey[metric]];
    const full = reference?.[metricKey[metric]];
    const delta = value == null || full == null ? null : Number(value) - Number(full);
    return <span className="ml-1 whitespace-nowrap" key={metric}>{metric}: {delta == null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(2)}${metric === 'WAPE' || metric === 'MAPE' ? 'pp' : ''}`}</span>;
  })}</td>;
}

export default function ScientificBenchmarks() {
  const [data, setData] = useState<AblationBenchmarkResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true); setError('');
    try { setData(await getAblationBenchmarks()); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to load benchmark artifacts.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const study = data?.study;
  const studyRows = study?.experiments ?? [];
  const historical = data?.historical_run;
  const rows: AblationResultRow[] = study ? studyRows : experimentNames.map(([name]) => {
    const historicalMetrics = name === 'baseline' ? historical?.baseline_metrics : name === 'xgboost_full' ? historical?.xgboost_metrics : null;
    return {
      name,
      status: historicalMetrics ? 'SAVED_HISTORICAL' as const : 'BLOCKED' as const,
      feature_groups: [],
      metrics: historicalMetrics ?? null,
      reason: historicalMetrics ? undefined : name === 'baseline' || name === 'xgboost_full' ? 'No saved historical metrics are available.' : 'No ablation has been executed; source CSV is unavailable.',
    };
  });
  const absoluteChartData = historical ? (['MAE', 'RMSE'] as const).map((metric) => ({ metric, Baseline: historical.baseline_metrics[metricKey[metric]], XGBoost: historical.xgboost_metrics[metricKey[metric]] })) : [];
  const percentageChartData = historical ? (['WAPE', 'MAPE'] as const).map((metric) => ({ metric, Baseline: historical.baseline_metrics[metricKey[metric]], XGBoost: historical.xgboost_metrics[metricKey[metric]] })) : [];
  const fullMetrics = studyRows.find((row) => row.name === 'xgboost_full')?.metrics ?? historical?.xgboost_metrics;
  const baselineMetrics = studyRows.find((row) => row.name === 'baseline')?.metrics ?? historical?.baseline_metrics;

  return <section className={`${panel} space-y-4`}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><div className="mb-1 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-sky-700"><FlaskConical className="h-3.5 w-3.5" />Scientific evaluation</div><h2 className="text-lg font-bold text-slate-900">Ablation & benchmarks</h2></div>
      <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />Refresh artifacts</button>
    </header>
    {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{error}</div>}
    {!error && loading && <p className="text-xs text-slate-500">Loading saved experiment artifacts…</p>}
    {data && <>
      <div className="flex flex-wrap gap-2 text-[10px]">
        <span className={`rounded-full px-2.5 py-1 font-bold ${study?.study.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{study?.study.status ?? data.current_source_status}</span>
        {study?.study.created_at_utc && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">Study {study.study.created_at_utc}</span>}
        {study?.experiments.find((item) => item.model_version)?.model_version && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">XGBoost {study.experiments.find((item) => item.model_version)?.model_version}</span>}
        {historical && <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">SAVED HISTORICAL · {historical.run_id}</span>}
        {historical && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">{historical.source_filename} · {historical.coverage_percent.toFixed(2)}% coverage · {historical.validation_status}</span>}
      </div>
      {study?.reasons?.length ? <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" /><span>{study.reasons.join(' ')}</span></div> : data.message && <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" /><span>{data.message}</span></div>}
      <div className="overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[1150px] text-xs"><thead className="bg-slate-50 text-[10px] uppercase text-slate-500"><tr><th className="px-3 py-2 text-left">Experiment</th><th className="px-3 py-2 text-left">Status</th>{metricNames.map((name) => <th key={name} className="px-3 py-2 text-right">{name}</th>)}<th className="px-3 py-2 text-right">Δ vs full XGBoost</th><th className="px-3 py-2 text-right">Train / inference s</th><th className="px-3 py-2 text-left">Feature groups</th></tr></thead><tbody className="divide-y divide-slate-100">{rows.map((row) => <tr key={row.name}><td className="px-3 py-2 font-semibold text-slate-800">{experimentNames.find(([key]) => key === row.name)?.[1] ?? row.name}</td><td className="px-3 py-2"><span className={`rounded px-1.5 py-1 text-[9px] font-bold ${row.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-800' : row.status === 'SAVED_HISTORICAL' ? 'bg-slate-100 text-slate-700' : 'bg-amber-50 text-amber-800'}`}>{row.status}</span></td><MetricCells metrics={row.metrics} /><MetricDeltas metrics={row.metrics} reference={fullMetrics} /><td className="px-3 py-2 text-right tabular-nums text-slate-500">{row.training_duration_seconds == null || row.inference_duration_seconds == null ? '—' : `${row.training_duration_seconds.toFixed(3)} / ${row.inference_duration_seconds.toFixed(3)}`}</td><td className="px-3 py-2 text-slate-500">{row.feature_groups.join(', ') || (row.name === 'baseline' ? 'calendar bucket reference' : '—')}{row.reason && <span className="block text-[9px]">{row.reason}</span>}</td></tr>)}</tbody></table></div>
      {fullMetrics && baselineMetrics && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-[10px] text-slate-600"><span className="font-bold text-slate-800">XGBoost − baseline</span>{metricNames.map((metric) => { const delta = fullMetrics[metricKey[metric]] == null || baselineMetrics[metricKey[metric]] == null ? null : Number(fullMetrics[metricKey[metric]]) - Number(baselineMetrics[metricKey[metric]]); return <span key={metric}>{metric}: {delta == null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(2)}${metric === 'WAPE' || metric === 'MAPE' ? ' pp' : ''}`}</span>; })}</div>}
      {historical && <div className="grid gap-3 lg:grid-cols-[1fr_280px]"><div className="grid gap-3 md:grid-cols-2"><div className="h-56 rounded-lg border border-slate-100 p-2"><p className="px-2 text-[10px] font-semibold text-slate-600">Saved test error · passenger entries / row</p><ResponsiveContainer width="100%" height="90%"><BarChart data={absoluteChartData}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="metric" tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 9 }} /><Tooltip /><Legend wrapperStyle={{ fontSize: 10 }} /><Bar dataKey="Baseline" fill="#94a3b8" radius={[3, 3, 0, 0]} /><Bar dataKey="XGBoost" fill="#0284c7" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div><div className="h-56 rounded-lg border border-slate-100 p-2"><p className="px-2 text-[10px] font-semibold text-slate-600">Saved test error · percent</p><ResponsiveContainer width="100%" height="90%"><BarChart data={percentageChartData}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="metric" tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 9 }} /><Tooltip formatter={(value) => [`${Number(value).toFixed(2)}%`, 'Error']} /><Legend wrapperStyle={{ fontSize: 10 }} /><Bar dataKey="Baseline" fill="#94a3b8" radius={[3, 3, 0, 0]} /><Bar dataKey="XGBoost" fill="#0284c7" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div></div><div className="rounded-lg bg-slate-50 p-3 text-[10px] text-slate-600"><p className="font-bold text-slate-800">Evaluation provenance</p><p className="mt-2">Run {historical.run_id}</p><p>Created {historical.created_at_utc}</p><p>Model {historical.model_version}</p><p>Test rows {historical.test_row_count.toLocaleString()}</p><p>{historical.test_start} – {historical.test_end}</p><p className="mt-2 break-all">SHA-256 {historical.source_sha256}</p><p className="mt-2">MAPE excludes zero targets. Saved metrics are not a new ablation study.</p></div></div>}
      <p className="text-[10px] text-slate-500">Station-level Bengaluru BMRCL ridership proxy · not Hyderabad demand or onboard train load. Lower errors are better; MAPE can be higher even when other metrics improve.</p>
    </>}
  </section>;
}
