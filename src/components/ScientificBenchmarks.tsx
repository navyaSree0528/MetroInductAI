import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FlaskConical, RefreshCw } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AblationBenchmarkResponse, AblationResultRow } from '../services/ablationBenchmarkApi';
import { getAblationBenchmarks } from '../services/ablationBenchmarkApi';
import { latestOfflinePlanningEvaluation } from '../services/offlinePlanningEvaluation';

const panel = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const metricNames = ['MAE', 'RMSE', 'WAPE', 'MAPE'] as const;
const metricKey = { MAE: 'mae', RMSE: 'rmse', WAPE: 'wape_percent', MAPE: 'mape_percent' } as const;
const experimentNames = [
  ['baseline', 'Hour-of-week baseline'],
  ['xgboost_without_lag', 'XGBoost without lag'],
  ['xgboost_without_rolling', 'XGBoost without rolling'],
  ['xgboost_without_calendar', 'XGBoost without calendar'],
  ['xgboost_full', 'Full XGBoost'],
] as const;
const ablationNames = experimentNames.filter(([name]) => name !== 'baseline');

type Metrics = Record<string, number | null> | null | undefined;

function metricValue(metrics: Metrics, name: typeof metricNames[number]): number | null {
  const value = metrics?.[metricKey[name]];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function formatMetric(metrics: Metrics, name: typeof metricNames[number]): string {
  const value = metricValue(metrics, name);
  if (value === null) return '—';
  return `${value.toFixed(2)}${name === 'WAPE' || name === 'MAPE' ? '%' : ''}`;
}

function metricCount(metrics: Metrics, key: string): number | null {
  const value = metrics?.[key];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function StatusPill({ status }: { status: string }) {
  const style = status === 'COMPLETED'
    ? 'bg-emerald-50 text-emerald-800'
    : status === 'SAVED_HISTORICAL'
      ? 'bg-slate-100 text-slate-700'
      : 'bg-amber-50 text-amber-900';
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold ${style}`}>{status.replaceAll('_', ' ')}</span>;
}

function MetricTable({ baseline, xgboost }: { baseline: Metrics; xgboost: Metrics }) {
  return <div className="overflow-x-auto rounded-xl border border-slate-200">
    <table className="w-full min-w-[560px] text-sm">
      <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3 text-left">Model</th>{metricNames.map((name) => <th key={name} className="px-4 py-3 text-right">{name}</th>)}</tr></thead>
      <tbody className="divide-y divide-slate-100">
        <tr><th className="px-4 py-3 text-left font-semibold text-slate-800">Baseline</th>{metricNames.map((name) => <td key={name} className="px-4 py-3 text-right tabular-nums text-slate-700">{formatMetric(baseline, name)}</td>)}</tr>
        <tr><th className="px-4 py-3 text-left font-semibold text-slate-800">Full XGBoost</th>{metricNames.map((name) => <td key={name} className="px-4 py-3 text-right tabular-nums text-slate-700">{formatMetric(xgboost, name)}</td>)}</tr>
      </tbody>
    </table>
  </div>;
}

function ComparisonSummary({ baseline, xgboost }: { baseline: Metrics; xgboost: Metrics }) {
  const comparisons = metricNames.map((name) => {
    const base = metricValue(baseline, name);
    const model = metricValue(xgboost, name);
    const improves = base !== null && model !== null ? model < base : null;
    return { name, base, model, improves, delta: base !== null && model !== null ? model - base : null };
  });
  if (comparisons.every((item) => item.delta === null)) return null;
  const scored = comparisons.filter((item) => item.improves !== null);
  const improves = scored.filter((item) => item.improves).map((item) => item.name);
  const worsens = scored.filter((item) => !item.improves).map((item) => item.name);
  return <div className="space-y-2">
    <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700">{scored.length === 0 ? 'Metric comparison unavailable.' : `XGBoost has lower error for ${improves.join(', ') || 'none'}${worsens.length ? `; higher error for ${worsens.join(', ')}` : ''}.`}</p>
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
    {comparisons.map(({ name, delta, improves: isImproved }) => <div key={name} className={`rounded-xl border p-3 ${isImproved === null ? 'border-slate-200 bg-slate-50' : isImproved ? 'border-emerald-200 bg-emerald-50/70' : 'border-amber-200 bg-amber-50/70'}`}>
      <div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold text-slate-700">{name}</span>{isImproved === null ? <span className="text-xs text-slate-500">Unavailable</span> : isImproved ? <CheckCircle2 className="h-4 w-4 text-emerald-700" /> : <AlertTriangle className="h-4 w-4 text-amber-700" />}</div>
      <p className="mt-1 text-sm font-bold text-slate-900">{delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(2)}${name === 'WAPE' || name === 'MAPE' ? ' pp' : ''}`}</p>
      <p className="text-[11px] font-medium text-slate-600">{isImproved === null ? 'Comparison unavailable' : isImproved ? 'Lower error · improved' : 'Higher error · worse'}</p>
    </div>)}
    </div>
  </div>;
}

function ExperimentTable({ rows }: { rows: AblationResultRow[] }) {
  return <div className="overflow-x-auto rounded-xl border border-slate-200">
    <table className="w-full min-w-[900px] text-sm">
      <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3 text-left">Experiment</th><th className="px-4 py-3 text-left">Status</th>{metricNames.map((name) => <th key={name} className="px-3 py-3 text-right">{name}</th>)}<th className="px-4 py-3 text-left">Features / status detail</th></tr></thead>
      <tbody className="divide-y divide-slate-100">{rows.map((row) => <tr key={row.name} className="align-top">
        <th className="px-4 py-3 text-left font-semibold text-slate-800">{experimentNames.find(([key]) => key === row.name)?.[1] ?? row.name}</th>
        <td className="px-4 py-3"><StatusPill status={row.status} /></td>
        {metricNames.map((name) => <td key={name} className="px-3 py-3 text-right tabular-nums text-slate-700">{formatMetric(row.metrics, name)}</td>)}
        <td className="max-w-sm px-4 py-3 text-xs leading-5 text-slate-600">{row.feature_groups.length ? row.feature_groups.join(', ') : row.name === 'baseline' ? 'Calendar-bucket reference' : '—'}{row.reason && <p className="mt-1 text-amber-800">{row.reason}</p>}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

const earlierPlanningEvaluation = [
  { metric: 'Demand coverage · compatible periods', rule: '53.87%', deterministic: '53.87%', cpSat: '53.87%', mappo: '43.52%', better: 'higher' },
  { metric: 'Mean passenger shortfall / load window', rule: '4,477.73', deterministic: '4,477.73', cpSat: '4,477.73', mappo: '4,567.73', better: 'lower' },
  { metric: 'Deployment shortage · train-periods / 24h case', rule: '132.50', deterministic: '132.50', cpSat: '132.50', mappo: '134.50', better: 'lower' },
  { metric: 'Standby shortage · train-periods / 24h case', rule: '42.00', deterministic: '42.00', cpSat: '42.00', mappo: '40.83', better: 'lower' },
  { metric: 'Mean eligible deployment candidates / period', rule: '1.96', deterministic: '1.96', cpSat: '1.96', mappo: '1.96', better: 'context' },
  { metric: 'Mean eligible standby candidates / period', rule: '1.96', deterministic: '1.96', cpSat: '1.96', mappo: '1.96', better: 'context' },
  { metric: 'Deployment utilization · eligible deployment fleet', rule: '87.50%', deterministic: '87.50%', cpSat: '87.50%', mappo: '83.33%', better: 'higher' },
  { metric: 'Standby utilization · eligible standby fleet', rule: '12.50%', deterministic: '12.50%', cpSat: '12.50%', mappo: '14.93%', better: 'higher' },
  { metric: 'Total selected fleet utilization · eligible fleet union', rule: '100.00%', deterministic: '100.00%', cpSat: '100.00%', mappo: '98.26%', better: 'higher' },
  { metric: 'Feasible period rate', rule: '0.00%', deterministic: '0.00%', cpSat: '0.00%', mappo: '8.33%', better: 'higher' },
  { metric: 'Mean shared reward · policy only', rule: '0.5823', deterministic: '0.5823', cpSat: 'n/a', mappo: '0.5302', better: 'higher' },
  { metric: 'Eligibility violations', rule: '0', deterministic: '0', cpSat: '0', mappo: '0', better: 'zero required' },
  { metric: 'CP-SAT mean solve time / period', rule: 'n/a', deterministic: 'n/a', cpSat: '0.0127 s', mappo: 'n/a', better: 'context' },
] as const;

export default function ScientificBenchmarks() {
  const [data, setData] = useState<AblationBenchmarkResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setData(await getAblationBenchmarks());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to load benchmark artifacts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const study = data?.study;
  const studyRows = study?.experiments ?? [];
  const historical = data?.historical_run;
  const rows: AblationResultRow[] = study
    ? studyRows
    : experimentNames.map(([name]) => {
      const historicalMetrics = name === 'baseline' ? historical?.baseline_metrics : name === 'xgboost_full' ? historical?.xgboost_metrics : null;
      return {
        name,
        status: historicalMetrics ? 'SAVED_HISTORICAL' : 'BLOCKED',
        feature_groups: [],
        metrics: historicalMetrics ?? null,
        reason: historicalMetrics ? undefined : name === 'baseline' || name === 'xgboost_full' ? 'No saved historical metrics are available.' : 'No ablation has been executed; source data or experiment results are unavailable.',
      };
    });
  const ablationRows = ablationNames.map(([name]) => rows.find((row) => row.name === name) ?? {
    name,
    status: 'BLOCKED' as const,
    feature_groups: [],
    metrics: null,
    reason: 'No result artifact was returned for this experiment.',
  });
  const baseline = studyRows.find((row) => row.name === 'baseline')?.metrics ?? historical?.baseline_metrics;
  const xgboost = studyRows.find((row) => row.name === 'xgboost_full')?.metrics ?? historical?.xgboost_metrics;
  const absoluteChartData = baseline && xgboost ? (['MAE', 'RMSE'] as const).map((name) => ({ metric: name, Baseline: metricValue(baseline, name), XGBoost: metricValue(xgboost, name) })) : [];
  const percentageChartData = baseline && xgboost ? (['WAPE', 'MAPE'] as const).map((name) => ({ metric: name, Baseline: metricValue(baseline, name), XGBoost: metricValue(xgboost, name) })) : [];

  return <div className="space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Evaluation workspace</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Model Evaluation</h1>
      </div>
      <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">Forecasting · planning · offline research</span>
    </header>
    <section className={panel} aria-labelledby="forecast-evaluation-title">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><div className="mb-1 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-blue-700"><FlaskConical className="h-4 w-4" />Implemented evaluation</div><h2 id="forecast-evaluation-title" className="text-xl font-bold text-slate-900">Demand Forecast Evaluation</h2></div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh artifacts</button>
      </header>

      {(study || historical) && <div className="mt-4 flex flex-wrap gap-2 text-xs">
        {study && <StatusPill status={study.study.status} />}
        {study?.study.created_at_utc && <span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-600">Study {study.study.created_at_utc}</span>}
        {study?.experiments.find((item) => item.model_version)?.model_version && <span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-600">XGBoost {study.experiments.find((item) => item.model_version)?.model_version}</span>}
        {historical && <span className="rounded-full bg-slate-100 px-3 py-1.5 font-semibold text-slate-700">SAVED HISTORICAL · {historical.run_id}</span>}
        {historical && <span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-600">{historical.source_filename} · {historical.coverage_percent.toFixed(2)}% coverage · {historical.validation_status}</span>}
        {historical?.metric_label_correction?.status === 'APPLIED' && <span className="rounded-full bg-blue-50 px-3 py-1.5 font-semibold text-blue-800">METRIC LABEL CORRECTION APPLIED</span>}
        {!historical && data && <span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-600">Source status · {data.current_source_status}</span>}
      </div>}

      {error && <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
      {!error && loading && <p role="status" className="mt-4 text-sm text-slate-500">Loading saved evaluation artifacts…</p>}
      {data?.study?.reasons.length ? <div className="mt-4 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" /><span>{data.study.reasons.join(' ')}</span></div> : data?.message && <div className="mt-4 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" /><span>{data.message}</span></div>}

      {baseline && xgboost ? <div className="mt-5 space-y-4">
        <MetricTable baseline={baseline} xgboost={xgboost} />
        {historical && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">Test rows: {historical.test_row_count.toLocaleString()} · MAPE uses {metricCount(baseline, 'mape_evaluation_row_count')?.toLocaleString() ?? '—'} non-zero targets; {metricCount(baseline, 'mape_zero_target_exclusion_count')?.toLocaleString() ?? '—'} zero-target rows excluded for both models.</p>}
        <ComparisonSummary baseline={baseline} xgboost={xgboost} />
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="h-64 rounded-xl border border-slate-100 p-3"><p className="px-2 text-xs font-semibold text-slate-700">Saved error · passenger entries per row</p><ResponsiveContainer width="100%" height="90%"><BarChart data={absoluteChartData} margin={{ top: 12, right: 8, bottom: 4, left: 0 }}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="metric" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="Baseline" fill="#94a3b8" radius={[4, 4, 0, 0]} /><Bar dataKey="XGBoost" fill="#0284c7" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
          <div className="h-64 rounded-xl border border-slate-100 p-3"><p className="px-2 text-xs font-semibold text-slate-700">Saved percentage error</p><ResponsiveContainer width="100%" height="90%"><BarChart data={percentageChartData} margin={{ top: 12, right: 8, bottom: 4, left: 0 }}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="metric" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(value) => [`${Number(value).toFixed(2)}%`, 'Error']} /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="Baseline" fill="#94a3b8" radius={[4, 4, 0, 0]} /><Bar dataKey="XGBoost" fill="#0284c7" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
        </div>
      </div> : !loading && !error && <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Saved baseline and XGBoost metric comparison is unavailable.</p>}

      <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">Station-level Bengaluru BMRCL ridership proxy — not Hyderabad demand or onboard train load.</p>
      <details className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
        <summary className="cursor-pointer font-semibold text-slate-800">Evaluation provenance and limitations</summary>
        {historical ? <div className="mt-3 grid gap-x-6 gap-y-1 text-xs text-slate-600 sm:grid-cols-2"><p>Run · {historical.run_id}</p><p>Created · {historical.created_at_utc}</p><p>Model · {historical.model_version}</p><p>Test rows · {historical.test_row_count.toLocaleString()}</p><p>Test period · {historical.test_start} – {historical.test_end}</p><p>Coverage · {historical.coverage_percent.toFixed(2)}% · {historical.validation_status}</p><p className="break-all sm:col-span-2">Source SHA-256 · {historical.source_sha256}</p><p className="sm:col-span-2">MAPE omits zero targets. Saved metrics do not establish onboard occupancy or operational readiness.</p></div> : <p className="mt-2 text-xs text-slate-600">No saved historical evaluation provenance is available.</p>}
        {study?.reasons.length ? <ul className="mt-3 list-inside list-disc text-xs text-amber-900">{study.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul> : null}
      </details>
    </section>

    <section className={panel} aria-labelledby="ablation-experiments-title">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-blue-700">Existing experiment artifacts</p><h2 id="ablation-experiments-title" className="mt-1 text-xl font-bold text-slate-900">Feature Ablation Experiments</h2></div><span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">No new runs initiated</span></div>
      {data ? <ExperimentTable rows={ablationRows} /> : <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">{error ? 'Experiment artifacts unavailable.' : 'Waiting for saved experiment artifacts.'}</div>}
    </section>

    <section className={panel} aria-labelledby="latest-planning-policy-evaluation-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs font-bold uppercase tracking-wide text-blue-700">Latest versioned offline report · synthetic simulator</p><h2 id="latest-planning-policy-evaluation-title" className="mt-1 text-xl font-bold text-slate-900">Planning Policy Evaluation</h2></div>
        <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900">MAPPO EXPERIMENTAL · NOT LIVE</span>
      </div>
      <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-950">In this latest held-out synthetic evaluation, MAPPO reported lower demand coverage and shared reward than the deterministic approaches. All approaches reported zero eligibility violations; the evaluation still had train-count shortages. These results do not describe railway operations.</p>
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3 text-left">Measure</th><th className="px-4 py-3 text-right">Rule-based</th><th className="px-4 py-3 text-right">Deterministic agents</th><th className="px-4 py-3 text-right">Trained MAPPO</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{latestOfflinePlanningEvaluation.metrics.map((row) => {
            const format = (value: number) => row.unit === '%' ? `${value.toFixed(2)}%` : row.unit === 'normalized score' ? value.toFixed(4) : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
            return <tr key={row.metric}>
              <th className="px-4 py-3 text-left font-medium text-slate-800">{row.metric}<span className="mt-0.5 block text-xs font-normal text-slate-500">{row.unit}</span></th>
              <td className="px-4 py-3 text-right tabular-nums text-slate-700">{format(row.ruleBased)}</td>
              <td className="px-4 py-3 text-right tabular-nums text-slate-700">{format(row.deterministicAgents)}</td>
              <td className={`px-4 py-3 text-right font-semibold tabular-nums ${row.direction === 'zero' ? 'text-emerald-800' : 'text-amber-900'}`}>{format(row.mappo)}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">Means cover three MAPPO policy seeds (10001, 20001, 30001), each paired with the deterministic baseline on two synthetic demand scenarios × three simulator seed IDs × 24 periods. Demand shortfall is passengers per compatible train-load window; deployment and standby shortages are train counts. CP-SAT was not included in this report. The simulator uses no random draws, so simulator seed IDs are repeatability cases, not independent stochastic environments.</p>
      <p className="mt-2 text-xs text-slate-500">Source: <span className="font-mono">{latestOfflinePlanningEvaluation.source}</span></p>
    </section>

    <section className={panel} aria-labelledby="earlier-planning-evaluation-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-slate-600">Earlier report · separate evaluation case set</p><h2 id="earlier-planning-evaluation-title" className="mt-1 text-lg font-bold text-slate-900">Earlier CP-SAT Comparison</h2></div><span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">Historical artifact</span></div>
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3 text-left">Measure</th><th className="px-4 py-3 text-right">Rule-based</th><th className="px-4 py-3 text-right">Deterministic agents</th><th className="px-4 py-3 text-right">CP-SAT</th><th className="px-4 py-3 text-right">Trained MAPPO</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{earlierPlanningEvaluation.map((row) => <tr key={row.metric}>
            <th className="px-4 py-3 text-left font-medium text-slate-800">{row.metric}</th><td className="px-4 py-3 text-right tabular-nums text-slate-700">{row.rule}</td><td className="px-4 py-3 text-right tabular-nums text-slate-700">{row.deterministic}</td><td className="px-4 py-3 text-right tabular-nums text-slate-700">{row.cpSat}</td><td className={`px-4 py-3 text-right font-semibold tabular-nums ${row.metric === 'Eligibility violations' ? 'text-emerald-800' : 'text-amber-900'}`}>{row.mappo}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">This table is preserved from a separate earlier evaluation with its own scenario set. Do not combine its CP-SAT values with the latest Task 17 results above.</p>
      <p className="mt-2 text-xs text-slate-500">Source: <span className="font-mono">ml/experiments/marl_task5_v1/evaluation_v2/report.md</span></p>
    </section>
  </div>;
}
