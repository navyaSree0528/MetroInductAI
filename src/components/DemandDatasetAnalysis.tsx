import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, BarChart3, CalendarDays, CheckCircle2, Info, TrendingUp } from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import type { DemandIngestionReport, HistoricalDemandRecord } from '../types';
import { DEFAULT_DATASET_SUITABILITY_CRITERIA, type DatasetSuitabilityCriteria, type DemandDatasetAnalysis as DemandDatasetAnalysisResult } from '../services/demandDatasetAnalysis';
import { analyzeHistoricalDemandInWorker } from '../services/historicalDemandWorker';
import { DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES } from '../services/historicalDemandPipeline';

interface DemandDatasetAnalysisProps {
  records: HistoricalDemandRecord[];
  ingestion: DemandIngestionReport;
  initialAnalysis?: DemandDatasetAnalysisResult;
  isActive?: boolean;
}

const card = 'rounded-2xl border border-sky-100 bg-white/95 p-5 shadow-sm shadow-sky-100/40';
const labelClass = 'text-[9px] font-bold uppercase tracking-wider text-slate-500';
function formatUtcOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const absolute = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}
function formatAnalysisLocal(timestamp: string | null, offsetMinutes: number): string {
  if (!timestamp) return '—';
  const local = new Date(Date.parse(timestamp) + offsetMinutes * 60_000);
  return `${local.toISOString().slice(0, 16).replace('T', ' ')} (local)`;
}
const numericCriteria: Array<{ key: Exclude<keyof DatasetSuitabilityCriteria, 'configuredPeakHours'>; label: string; min: number; max: number; step?: number; unit?: string }> = [
  { key: 'expectedIntervalMinutes', label: 'Expected interval', min: 1, max: 1440, unit: 'minutes' },
  { key: 'assumedOperatingHoursPerDay', label: 'Assumed service hours/day', min: 1, max: 24, unit: 'hours' },
  { key: 'timeZoneOffsetMinutes', label: 'Analysis local UTC offset', min: -840, max: 840, unit: 'minutes' },
  { key: 'minimumPeriodSlotCompletenessPercent', label: 'Complete-period slots', min: 0, max: 100, unit: '%' },
  { key: 'minimumRecordsForBaseline', label: 'Baseline minimum records', min: 1, max: 10000000 },
  { key: 'minimumCompleteWeeksForBaseline', label: 'Baseline complete weeks', min: 1, max: 520 },
  { key: 'minimumCoveragePercentForBaseline', label: 'Baseline coverage', min: 0, max: 100, unit: '%' },
  { key: 'minimumRecordsForPrototype', label: 'Prototype minimum records', min: 1, max: 10000000 },
  { key: 'minimumCompleteWeeksForPrototype', label: 'Prototype complete weeks', min: 1, max: 520 },
  { key: 'minimumCoveragePercentForPrototype', label: 'Prototype coverage', min: 0, max: 100, unit: '%' },
  { key: 'maximumInvalidRatePercentForPrototype', label: 'Maximum invalid rate', min: 0, max: 100, unit: '%' },
  { key: 'minimumCompleteMonthsForLongTerm', label: 'Long-term complete months', min: 1, max: 120 },
  { key: 'minimumCoveragePercentForLongTerm', label: 'Long-term coverage', min: 0, max: 100, unit: '%' },
];

function ValueCard({ title, value, note }: { title: string; value: string | number; note?: string }) {
  return <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3"><p className={labelClass}>{title}</p><p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{value}</p>{note && <p className="mt-1 text-[9px] text-slate-500">{note}</p>}</div>;
}

function ChartFrame({ title, note, children, isActive = true }: { title: string; note?: string; children: React.ReactNode; isActive?: boolean }) {
  return <div className="rounded-xl border border-slate-100 bg-white p-3"><h3 className="text-[11px] font-bold text-slate-800">{title}</h3>{note && <p className="mt-0.5 text-[9px] text-slate-400">{note}</p>}<div className="mt-3 h-52">{isActive ? children : null}</div></div>;
}

export const DemandDatasetAnalysis: React.FC<DemandDatasetAnalysisProps> = ({ records, ingestion, initialAnalysis, isActive = true }) => {
  const [criteria, setCriteria] = useState<DatasetSuitabilityCriteria>({ ...DEFAULT_DATASET_SUITABILITY_CRITERIA, configuredPeakHours: [...DEFAULT_DATASET_SUITABILITY_CRITERIA.configuredPeakHours] });
  const [analysis, setAnalysis] = useState<DemandDatasetAnalysisResult | null>(initialAnalysis ?? null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(!initialAnalysis);
  useEffect(() => {
    let active = true;
    const usesDefaultCriteria = JSON.stringify(criteria) === JSON.stringify(DEFAULT_DATASET_SUITABILITY_CRITERIA);
    if (initialAnalysis && usesDefaultCriteria) {
      setAnalysis(initialAnalysis);
      setAnalysisError(null);
      setIsAnalyzing(false);
      return () => { active = false; };
    }
    setIsAnalyzing(true);
    analyzeHistoricalDemandInWorker(records, ingestion, criteria).then((result) => {
      if (active) { setAnalysis(result); setAnalysisError(null); }
    }).catch((error: unknown) => {
      if (active) setAnalysisError(error instanceof Error ? error.message : 'Analysis could not be calculated.');
    }).finally(() => { if (active) setIsAnalyzing(false); });
    return () => { active = false; };
  }, [records, ingestion, criteria, initialAnalysis]);
  const statusClass = analysis?.qualityGate.status === 'BLOCKED'
    ? 'border-rose-200 bg-rose-50 text-rose-900'
    : analysis?.qualityGate.status === 'NEEDS_REVIEW'
      ? 'border-amber-200 bg-amber-50 text-amber-900'
      : analysis?.suitability.status === 'PROTOTYPE_ML_TRAINING'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
        : 'border-sky-200 bg-sky-50 text-sky-900';

  const updateCriteria = (key: Exclude<keyof DatasetSuitabilityCriteria, 'configuredPeakHours'>, raw: string) => {
    setCriteria((current) => ({ ...current, [key]: raw === '' ? 0 : Number(raw) }));
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div><div className="mb-1 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-sky-700"><BarChart3 className="h-3.5 w-3.5" />Dataset analysis</div><h2 className="text-base font-bold text-slate-900">Historical data profile & forecasting readiness</h2><p className="mt-1 text-[10px] text-slate-500">Calculated from the currently included imported observations. Derived charts do not include the synthetic demo forecast.</p></div>
        {analysis && <span className="inline-flex w-fit items-center gap-1 rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-1 text-[9px] font-bold text-indigo-800">{analysis.profile.provenance.join(', ') || 'No provenance'} · {analysis.profile.sources.join(', ') || 'source not provided'}</span>}
      </div>

      <details className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <summary className="cursor-pointer text-xs font-bold text-slate-700">Assessment assumptions & thresholds <span className="font-normal text-slate-400">(editable project criteria)</span></summary>
        <p className="mt-2 text-[10px] leading-relaxed text-slate-500">These are project readiness assumptions, not railway standards. A week/month counts as complete only when the selected share of expected hourly slots is present in every station/route series. Service hours and timezone must match the source dataset. Change these values to see the assessment update.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {numericCriteria.map((item) => <label key={item.key} className="rounded-lg bg-slate-50 p-2"><span className="block text-[9px] font-semibold text-slate-600">{item.label}{item.unit ? ` (${item.unit})` : ''}</span><input type="number" min={item.min} max={item.max} step={item.step ?? 1} value={criteria[item.key]} onChange={(event) => updateCriteria(item.key, event.target.value)} className="mt-1 w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-[10px] text-slate-800" /></label>)}
        </div>
        <p className="mt-2 text-[9px] text-slate-500">Source date/hour imports use {formatUtcOffset(DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES)}. Analysis currently uses {formatUtcOffset(criteria.timeZoneOffsetMinutes)} to derive local dates, weekdays, and hour features from normalized UTC timestamps.</p>
        <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-2 text-[9px] text-slate-600"><b>Configured peak hours:</b> {criteria.configuredPeakHours.map((hour) => `${String(hour).padStart(2, '0')}:00`).join(', ')} <span className="text-slate-400">(project assumption; not inferred official service rules)</span></div>
      </details>

      {isAnalyzing && <p role="status" className="rounded-lg bg-sky-50 px-3 py-2 text-[10px] text-sky-800">Analyzing dataset in the background…</p>}
      {analysisError && <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-100 bg-rose-50 p-3 text-[10px] text-rose-800"><AlertCircle className="h-4 w-4 shrink-0" />{analysisError}</div>}

      {analysis && <>
        {analysis.profile.includedRecords === 0 && <div className="flex items-start gap-2 rounded-lg border border-amber-100 bg-amber-50 p-3 text-[10px] text-amber-800"><AlertCircle className="h-4 w-4 shrink-0" /><span>No accepted records are currently included in the analysis. Review rejected rows or undo explicit exclusions to populate the profile and charts.</span></div>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-8">
          <ValueCard title="Rows read" value={analysis.profile.totalRowsRead.toLocaleString()} />
          <ValueCard title="Accepted / included" value={`${analysis.profile.acceptedRecords.toLocaleString()} / ${analysis.profile.includedRecords.toLocaleString()}`} note="accepted before / included after review" />
          <ValueCard title="Rejected / duplicate" value={`${analysis.profile.rejectedRecords.toLocaleString()} / ${analysis.profile.duplicateRecords.toLocaleString()}`} />
          <ValueCard title="Stations / routes" value={`${analysis.profile.stationCount} / ${analysis.profile.routeCount}`} />
          <ValueCard title="Date coverage" value={analysis.profile.uniqueDates.toLocaleString()} note={`${analysis.profile.dateStart ?? '—'} to ${analysis.profile.dateEnd ?? '—'}`} />
          <ValueCard title="Time periods" value={analysis.profile.uniqueTimePeriods.toLocaleString()} />
          <ValueCard title="Time-slot coverage" value={`${analysis.completeness.overallPercent.toFixed(1)}%`} note="observed / expected slots within series spans; separate from import record completeness" />
          <ValueCard title="Recorded total" value={analysis.profile.demand.sumOfRecordedObservations?.toLocaleString() ?? '—'} note="sum of observations, not unique riders" />
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
          <ValueCard title="Demand range" value={`${analysis.profile.demand.minimum?.toLocaleString() ?? '—'} – ${analysis.profile.demand.maximum?.toLocaleString() ?? '—'}`} />
          <ValueCard title="Mean / median" value={`${analysis.profile.demand.mean?.toFixed(1) ?? '—'} / ${analysis.profile.demand.median?.toFixed(1) ?? '—'}`} />
          <ValueCard title="Std. deviation" value={analysis.profile.demand.standardDeviation?.toFixed(1) ?? '—'} note="population standard deviation" />
          <ValueCard title="Missing / duplicate" value={`${analysis.completeness.missingHours.toLocaleString()} / ${analysis.profile.duplicateRecords.toLocaleString()}`} note="hours within observed span / repeated station-period rows" />
          <ValueCard title="Missing days / flagged IDs" value={`${analysis.completeness.missingDays.toLocaleString()} / ${analysis.outliers.total.toLocaleString()}`} note={`Statistical (IQR fences ±1.5×IQR or global MAD score >3.5 when MAD >0): ${analysis.outliers.statisticalCount.toLocaleString()} · sudden change (per-series delta MAD >3.5; any non-center delta if MAD=0): ${analysis.outliers.suddenChangeCount.toLocaleString()} · overlap counted once`} />
          <ValueCard title="Missing timestamp / count" value={`${analysis.completeness.missingTimestampRecords} / ${analysis.completeness.missingPassengerCountRecords}`} />
          <ValueCard title="Irregular intervals" value={analysis.completeness.irregularIntervalCount.toLocaleString()} />
          <ValueCard title="Interval cadence" value={`${analysis.profile.medianIntervalMinutes ?? '—'} min`} note={`${analysis.profile.consistentIntervalPercent?.toFixed(1) ?? '—'}% align to ${analysis.profile.configuredIntervalMinutes}-minute cadence`} />
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-100 bg-white"><div className="border-b border-slate-100 px-3 py-2"><h3 className="text-[11px] font-bold text-slate-800">Observation completeness by station / route</h3><p className="mt-0.5 text-[9px] text-slate-400">Expected periods are measured only between the first and last accepted observation in each series.</p></div><table className="w-full min-w-[650px] text-left text-[10px]"><thead className="bg-slate-50 text-[9px] uppercase text-slate-500"><tr><th className="px-3 py-2">Station / route</th><th className="px-3 py-2">Observations</th><th className="px-3 py-2">Unique periods</th><th className="px-3 py-2">Expected in span</th><th className="px-3 py-2">Missing hours</th><th className="px-3 py-2">Missing days</th><th className="px-3 py-2">Coverage</th></tr></thead><tbody className="divide-y divide-slate-100">{analysis.completeness.series.map((item, index) => <tr key={`${item.stationId}-${item.routeId}-${index}`}><td className="px-3 py-2">{item.stationId ?? 'Station unspecified'}{item.routeId ? ` / ${item.routeId}` : ''}</td><td className="px-3 py-2">{item.recordCount.toLocaleString()}</td><td className="px-3 py-2">{item.uniqueTimePeriods.toLocaleString()}</td><td className="px-3 py-2">{item.expectedPeriodsWithinObservedSpan.toLocaleString()}</td><td className="px-3 py-2">{item.missingHours.toLocaleString()}</td><td className="px-3 py-2">{item.missingDays.toLocaleString()}</td><td className="px-3 py-2">{item.coveragePercent.toFixed(1)}%</td></tr>)}{analysis.completeness.series.length === 0 && <tr><td colSpan={7} className="px-3 py-5 text-center text-slate-400">No accepted station or route series to summarize.</td></tr>}</tbody></table></div>

        <div className="grid gap-3 lg:grid-cols-2">
          <ChartFrame isActive={isActive} title="Average recorded demand by local hour" note="Observed top hours are data-derived. Means pool available station-hour rows; coverage can vary by hour."><ResponsiveContainer width="100%" height="100%"><BarChart data={analysis.temporal.hourlyAverage}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="hour" tickFormatter={(hour) => `${String(hour).padStart(2, '0')}:00`} tick={{ fontSize: 9 }} /><YAxis tick={{ fontSize: 9 }} /><Tooltip formatter={(value) => [Number(value).toFixed(1), 'Mean passengers per row']} labelFormatter={(hour) => { const bucket = analysis.temporal.hourlyAverage.find((item) => item.hour === Number(hour)); return `Local hour ${String(hour).padStart(2, '0')}:00 · ${bucket?.observations ?? 0} rows · ${bucket?.stationCount ?? 0} stations`; }} /><Bar dataKey="averageDemand" fill="#38bdf8" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></ChartFrame>
          <ChartFrame isActive={isActive} title="Average demand by weekday" note="Day names follow the configured local timezone offset."><ResponsiveContainer width="100%" height="100%"><BarChart data={analysis.temporal.weekdayAverage}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="dayName" tick={{ fontSize: 9 }} /><YAxis tick={{ fontSize: 9 }} /><Tooltip formatter={(value) => [Number(value).toFixed(1), 'Average passengers']} /><Bar dataKey="averageDemand" fill="#818cf8" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></ChartFrame>
          <ChartFrame isActive={isActive} title="Recorded daily passenger totals" note="Totals sum observations for a date; they are not necessarily unique passengers."><ResponsiveContainer width="100%" height="100%"><LineChart data={analysis.temporal.dailyTotal}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="date" tick={{ fontSize: 8 }} minTickGap={20} /><YAxis tick={{ fontSize: 9 }} /><Tooltip /><Line type="monotone" dataKey="recordedPassengerTotal" name="Recorded total" stroke="#0ea5e9" dot={false} strokeWidth={2} /></LineChart></ResponsiveContainer></ChartFrame>
          <ChartFrame isActive={isActive} title="Average demand by station" note="Station-level mean of imported observations; stations with no identifier are not included here."><ResponsiveContainer width="100%" height="100%"><BarChart data={analysis.temporal.stationAverage} layout="vertical" margin={{ left: 10, right: 14 }}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis type="number" tick={{ fontSize: 9 }} /><YAxis type="category" dataKey="stationId" width={75} tick={{ fontSize: 9 }} /><Tooltip formatter={(value) => [Number(value).toFixed(1), 'Average passengers']} /><Bar dataKey="averageDemand" fill="#34d399" radius={[0, 3, 3, 0]} /></BarChart></ResponsiveContainer></ChartFrame>
          <div className="rounded-xl border border-slate-100 bg-white p-4"><h3 className="text-[11px] font-bold text-slate-800">Peak, weekend and feature availability</h3><div className="mt-3 space-y-2 text-[10px]"><p><b className="text-slate-700">Observed top hours:</b> {analysis.temporal.observedPeakHours.map((hour) => `${String(hour).padStart(2, '0')}:00`).join(', ') || 'Not available'}</p><p><b className="text-slate-700">Project-configured peak hours:</b> {analysis.temporal.configuredPeakHours.map((hour) => `${String(hour).padStart(2, '0')}:00`).join(', ')}</p><p><b className="text-slate-700">Configured peak / off-peak mean:</b> {analysis.temporal.configuredPeakAverage?.toFixed(1) ?? '—'} (n={analysis.temporal.configuredPeakObservationCount.toLocaleString()}) / {analysis.temporal.configuredOffPeakAverage?.toFixed(1) ?? '—'} (n={analysis.temporal.configuredOffPeakObservationCount.toLocaleString()}) passengers</p><p><b className="text-slate-700">Weekday / weekend mean:</b> {analysis.temporal.weekdayVsWeekend.weekdayAverage?.toFixed(1) ?? '—'} / {analysis.temporal.weekdayVsWeekend.weekendAverage?.toFixed(1) ?? '—'} passengers</p><p className="text-slate-500">Observed means are from available station-hour rows in the configured local timezone; row and station coverage can differ by hour. Configured hour bands are project assumptions, not data-inferred peak periods. Statistical and sudden-change counts above are unique record IDs; an ID with both reasons is counted once.</p></div><div className="mt-3 grid grid-cols-2 gap-1.5">{Object.entries(analysis.featureAvailability).map(([name, feature]) => <div key={name} className="flex justify-between gap-2 rounded bg-slate-50 px-2 py-1"><span className="capitalize text-slate-600">{name}</span><b className="text-slate-800">{feature.available}/{feature.total} ({feature.percent.toFixed(0)}%)</b></div>)}</div></div>
        </div>

        {analysis.temporal.monthlyPatternsAvailable ? <ChartFrame isActive={isActive} title="Average observed demand by month" note="Descriptive comparison only; annual seasonality needs a longer history."><ResponsiveContainer width="100%" height="100%"><BarChart data={analysis.temporal.monthlyAverage}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="month" tick={{ fontSize: 9 }} /><YAxis tick={{ fontSize: 9 }} /><Tooltip /><Bar dataKey="averageDemand" fill="#f59e0b" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></ChartFrame> : <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-[10px] text-slate-500">Monthly comparison is unavailable until at least two distinct months are present.</div>}

        <div className={`rounded-2xl border p-5 ${statusClass}`}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><p className="text-[9px] font-bold uppercase tracking-widest opacity-70">Dataset quality gate · distinct from validation and model evaluation</p><h3 className="mt-1 text-lg font-bold">{analysis.suitability.statusLabel}</h3><p className="mt-1 text-[10px]">Quality gate: {analysis.qualityGate.status}. Threshold-only assessment: {analysis.suitability.thresholdStatusLabel}. Neither measures forecast accuracy nor establishes operational readiness.</p><p className="mt-1 text-[10px]">This project’s reference dataset is Bengaluru BMRCL station-level passenger ridership (a proxy, not Hyderabad Metro). Station entries are not onboard train occupancy; the importer does not verify source identity.</p></div><div className="rounded-lg border border-current/15 bg-white/60 px-3 py-2 text-[10px] font-semibold">Coverage: {analysis.qualityGate.coveragePercent?.toFixed(1) ?? 'unknown'}% / {analysis.qualityGate.minimumCoveragePercent}% minimum<br />Weeks complete: {analysis.completeness.completeWeeks} · Months complete: {analysis.completeness.completeMonths}<br />Long-term seasonal threshold: {analysis.suitability.longTermForecastingSupported ? 'met' : 'not met'}</div></div>
          <div className="mt-4 grid gap-4 md:grid-cols-3"><div><p className="text-[10px] font-bold uppercase">Why</p><ul className="mt-1 space-y-1 text-[10px]">{analysis.suitability.reasons.map((reason) => <li key={reason}>• {reason}</li>)}</ul></div><div><p className="text-[10px] font-bold uppercase">Strengths</p><ul className="mt-1 space-y-1 text-[10px]">{(analysis.suitability.strengths.length ? analysis.suitability.strengths : ['No qualifying strengths identified yet.']).map((strength) => <li key={strength}>• {strength}</li>)}</ul></div><div><p className="text-[10px] font-bold uppercase">Limitations & next steps</p><ul className="mt-1 space-y-1 text-[10px]">{analysis.suitability.limitations.slice(0, 4).map((limitation) => <li key={limitation}>• {limitation}</li>)}{analysis.suitability.recommendations.slice(0, 3).map((recommendation) => <li key={recommendation} className="font-semibold">→ {recommendation}</li>)}</ul></div></div>
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-white/80 bg-white/60 p-2 text-[9px]"><Info className="h-3.5 w-3.5 shrink-0" /><span>Criteria: baseline {criteria.minimumRecordsForBaseline} records, {criteria.minimumCompleteWeeksForBaseline} complete weeks, {criteria.minimumCoveragePercentForBaseline}% coverage; prototype {criteria.minimumRecordsForPrototype} records, {criteria.minimumCompleteWeeksForPrototype} complete weeks, {criteria.minimumCoveragePercentForPrototype}% coverage, invalid rate ≤ {criteria.maximumInvalidRatePercentForPrototype}%; long-term {criteria.minimumCompleteMonthsForLongTerm} complete months and {criteria.minimumCoveragePercentForLongTerm}% coverage.</span></div>
        </div>

        <div className={card}>
          <div className="flex items-start justify-between gap-3"><div><div className="flex items-center gap-2"><TrendingUp className="h-4 w-4 text-sky-600" /><h3 className="text-sm font-bold text-slate-900">Diagnostic chronological baseline evaluation</h3></div><p className="mt-1 text-[10px] text-slate-500">Hour-of-week averages are specific to each station/route series; rows from different stations are not pooled. Training and validation periods fit the mean, and the later test period evaluates it. This is a simple diagnostic, not ML or XGBoost performance.</p></div><CalendarDays className="h-4 w-4 text-slate-400" /></div>
          {analysis.baselineEvaluation.status === 'EVALUATED' ? <><div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5"><ValueCard title="Method / scope" value="Hour-of-week" note="Station/route-specific mean" /><ValueCard title="Evaluated / test rows" value={`${analysis.baselineEvaluation.evaluatedRecordCount.toLocaleString()} / ${analysis.baselineEvaluation.testRecordCount.toLocaleString()}`} note={`${analysis.baselineEvaluation.skippedTestRecordCount.toLocaleString()} lacked matching prior history`} /><ValueCard title="MAE" value={analysis.baselineEvaluation.mae?.toFixed(2) ?? '—'} note="passengers per row" /><ValueCard title="RMSE" value={analysis.baselineEvaluation.rmse?.toFixed(2) ?? '—'} note="passengers per row" /><ValueCard title="WAPE / MAPE" value={`${analysis.baselineEvaluation.wapePercent?.toFixed(1) ?? '—'}% / ${analysis.baselineEvaluation.mapePercent?.toFixed(1) ?? '—'}%`} note={`${analysis.baselineEvaluation.mapeZeroDemandExcluded.toLocaleString()} zero-demand rows excluded from MAPE`} /></div><p className="mt-2 text-[9px] text-slate-500">Train: {formatAnalysisLocal(analysis.baselineEvaluation.trainStart, criteria.timeZoneOffsetMinutes)} to {formatAnalysisLocal(analysis.baselineEvaluation.trainEnd, criteria.timeZoneOffsetMinutes)} ({analysis.baselineEvaluation.trainRecordCount.toLocaleString()} rows). Validation: {formatAnalysisLocal(analysis.baselineEvaluation.validationStart, criteria.timeZoneOffsetMinutes)} to {formatAnalysisLocal(analysis.baselineEvaluation.validationEnd, criteria.timeZoneOffsetMinutes)} ({analysis.baselineEvaluation.validationRecordCount.toLocaleString()} rows). Test: {formatAnalysisLocal(analysis.baselineEvaluation.testStart, criteria.timeZoneOffsetMinutes)} to {formatAnalysisLocal(analysis.baselineEvaluation.testEnd, criteria.timeZoneOffsetMinutes)} ({analysis.baselineEvaluation.testUniqueTimestampCount.toLocaleString()} timestamps; {analysis.baselineEvaluation.testStationCount.toLocaleString()} stations; {analysis.baselineEvaluation.testSeriesCount.toLocaleString()} series; {analysis.baselineEvaluation.testRecordCount.toLocaleString()} rows). Analysis offset: {formatUtcOffset(criteria.timeZoneOffsetMinutes)}.</p></> : <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-100 bg-amber-50 p-3 text-[10px] text-amber-800"><AlertCircle className="h-4 w-4 shrink-0" /><span>{analysis.baselineEvaluation.status === 'NO_MATCHING_HISTORY' ? 'No test records had an earlier matching station/route and hour-of-week pattern, so no baseline metrics were calculated.' : 'Not enough unique chronological timestamps are available for a train/validation/test baseline evaluation.'}</span></div>}
          {(analysis.qualityGate.status !== 'QUALITY_CHECKS_PASSED' || !['BASELINE_FORECASTING', 'PROTOTYPE_ML_TRAINING'].includes(analysis.suitability.status)) && <p className="mt-2 rounded bg-amber-50 p-2 text-[9px] text-amber-800">These baseline metrics are diagnostic only. Dataset quality status is {analysis.qualityGate.status}; metrics do not override unresolved quality findings or unmet data thresholds. Incomplete coverage can limit how representative this evaluation is.</p>}
          <p className="mt-2 text-[9px] text-slate-400">MAE = mean absolute error; RMSE = root mean squared error; WAPE = total absolute error / total absolute observed demand (undefined when its denominator is zero). MAPE excludes zero-demand targets. All metrics use the same evaluated rows except MAPE's zero-target exclusion. No matching history is reported as skipped, not imputed. Test targets are never used to fit the baseline. Lag features use earlier timestamps only.</p>
        </div>

        {analysis.outliers.total > 0 && <div className={card}><div className="flex items-center gap-2"><AlertCircle className="h-4 w-4 text-amber-600" /><h3 className="text-sm font-bold text-slate-900">Potential outliers and sudden changes ({analysis.outliers.total})</h3></div><p className="mt-1 text-[10px] text-slate-500">Flags describe unusual values or changes only. They do not establish a data-entry error, event, or cause; observations are retained.</p><div className="mt-3 overflow-x-auto rounded-lg border border-slate-100"><table className="w-full min-w-[650px] text-left text-[10px]"><thead className="bg-slate-50 text-[9px] uppercase text-slate-500"><tr><th className="px-3 py-2">Timestamp / source row</th><th className="px-3 py-2">Station / route</th><th className="px-3 py-2">Observed count</th><th className="px-3 py-2">Review reason</th></tr></thead><tbody className="divide-y divide-slate-100">{analysis.outliers.findings.slice(0, 20).map((finding) => <tr key={`${finding.recordId}-${finding.sourceRow}`}><td className="px-3 py-2 font-mono">{finding.timestamp}<small className="block text-slate-400">row {finding.sourceRow}</small></td><td className="px-3 py-2">{finding.stationId ?? '—'}{finding.routeId ? ` / ${finding.routeId}` : ''}</td><td className="px-3 py-2 font-bold">{finding.passengerCount.toLocaleString()}</td><td className="px-3 py-2 text-amber-800">{finding.reasons.join(' ')}</td></tr>)}</tbody></table></div>{analysis.outliers.total > 20 && <p className="mt-2 text-[9px] text-slate-500">Showing first 20 flags. Use the Suspicious review tab for the full imported record set.</p>}</div>}

        <div className="flex items-start gap-2 rounded-lg border border-sky-100 bg-sky-50/70 p-3 text-[9px] leading-relaxed text-sky-900"><CheckCircle2 className="h-4 w-4 shrink-0" /><span>{analysis.warnings.join(' ')}</span></div>
      </>}
    </section>
  );
};
