import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Download, FileSpreadsheet,
  Info, RotateCcw, ShieldCheck, Upload,
} from 'lucide-react';
import type {
  DemandCleaningDecision,
  DemandColumnMapping,
  DemandFeatureRecord,
  DemandIngestionReport,
  DemandQualityReport,
  HistoricalDemandRecord,
  HourlyDemandCycle,
} from '../types';
import type { DemandDatasetAnalysis as DemandDatasetAnalysisResult } from '../services/demandDatasetAnalysis';
import {
  applyDemandCleaningDecisions,
  createDemandQualityReport,
  exportTrainingReadyCsv,
  exportValidatedHistoricalCsv,
  prepareDemandFeatures,
  readDemandCsvHeaders,
  DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES,
} from '../services/historicalDemandPipeline';
import { validateHistoricalDemandInWorker } from '../services/historicalDemandWorker';
import { validateDemandDatasetWithBackend, type BackendDatasetValidationResult } from '../services/demandDatasetValidationApi';
import { filterDemandRecords, inferDemandColumnMapping, isCsvFile, type DemandReviewView } from '../services/historicalDemandUi';
import { DemandDatasetAnalysis } from './DemandDatasetAnalysis';
import { HyderabadDemandIngestionWorkspace } from './HyderabadDemandIngestionWorkspace';
import { SyntheticMmtsDemandOverview } from './SyntheticMmtsDemandOverview';
import { DemandChart } from './DemandChart';

const PAGE_SIZE = 25;
type MappingField = keyof DemandColumnMapping;

const MAPPING_FIELDS: Array<{ key: MappingField; label: string; required: boolean }> = [
  { key: 'timestamp', label: 'Timestamp', required: true },
  { key: 'date', label: 'Date', required: false },
  { key: 'hour', label: 'Hour', required: false },
  { key: 'passengerCount', label: 'Passenger count', required: true },
  { key: 'recordId', label: 'Record ID', required: false },
  { key: 'stationId', label: 'Station', required: false },
  { key: 'routeId', label: 'Route', required: false },
  { key: 'isHoliday', label: 'Holiday indicator', required: false },
  { key: 'specialEvent', label: 'Special-event indicator', required: false },
  { key: 'dataSource', label: 'Data source', required: false },
];

const REVIEW_TABS: Array<{ key: DemandReviewView; label: string }> = [
  { key: 'ACCEPTED', label: 'Accepted' }, { key: 'REJECTED', label: 'Rejected' },
  { key: 'DUPLICATES', label: 'Duplicates' }, { key: 'SUSPICIOUS', label: 'Suspicious' }, { key: 'PREVIEW', label: 'Feature preview' },
];

const panelClass = 'rounded-2xl border border-sky-100 bg-white/95 p-5 shadow-sm shadow-sky-100/40';
const selectClass = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100';

function mapUiToPipeline(mapping: Partial<DemandColumnMapping>): Partial<DemandColumnMapping> {
  const optional = (value?: string) => value || undefined;
  return {
    timestamp: optional(mapping.timestamp),
    date: optional(mapping.date),
    hour: optional(mapping.hour),
    passengerCount: mapping.passengerCount ?? '',
    recordId: optional(mapping.recordId), stationId: optional(mapping.stationId), routeId: optional(mapping.routeId),
    isHoliday: optional(mapping.isHoliday), specialEvent: optional(mapping.specialEvent), dataSource: optional(mapping.dataSource),
  };
}

function downloadText(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDay(day: number): string { return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day] ?? '—'; }

function MetricCard({ label, value, hint, tone = 'sky' }: { label: string; value: string | number; hint?: string; tone?: 'sky' | 'emerald' | 'rose' | 'amber' }) {
  const tones = { sky: 'border-sky-100 bg-sky-50/70 text-sky-800', emerald: 'border-emerald-100 bg-emerald-50/70 text-emerald-800', rose: 'border-rose-100 bg-rose-50/70 text-rose-800', amber: 'border-amber-100 bg-amber-50/70 text-amber-800' };
  return <div className={`rounded-xl border p-4 ${tones[tone]}`}><p className="text-[10px] font-bold uppercase tracking-wider opacity-75">{label}</p><p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>{hint && <p className="mt-1 text-[10px] opacity-75">{hint}</p>}</div>;
}

export const HistoricalDemandDataPage: React.FC<{
  isActive?: boolean;
  demandCycles: HourlyDemandCycle[];
  selectedHour: number;
  onSelectHour: (hour: number) => void;
  onOpenFleetAllocation: () => void;
}> = ({ isActive = true, demandCycles, selectedHour, onSelectHour, onOpenFleetAllocation }) => {
  const peakCycle = demandCycles.reduce((peak, cycle) => cycle.predictedDemand > peak.predictedDemand ? cycle : peak, demandCycles[0]);
  const averageCycleDemand = demandCycles.length
    ? Math.round(demandCycles.reduce((sum, cycle) => sum + cycle.predictedDemand, 0) / demandCycles.length)
    : 0;
  const inputRef = useRef<HTMLInputElement>(null);
  const readTokenRef = useRef(0);
  const validationTokenRef = useRef(0);
  const [file, setFile] = useState<File | null>(null);
  const [csvText, setCsvText] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Partial<DemandColumnMapping>>({});
  const [report, setReport] = useState<DemandIngestionReport | null>(null);
  const [workerQuality, setWorkerQuality] = useState<DemandQualityReport | null>(null);
  const [initialAnalysis, setInitialAnalysis] = useState<DemandDatasetAnalysisResult | null>(null);
  const [review, setReview] = useState<DemandReviewView>('ACCEPTED');
  const [page, setPage] = useState(0);
  const [decisions, setDecisions] = useState<Record<string, DemandCleaningDecision>>({});
  const [correctionValues, setCorrectionValues] = useState<Record<string, string>>({});
  const [readError, setReadError] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [backendValidation, setBackendValidation] = useState<BackendDatasetValidationResult | null>(null);
  const [backendValidationError, setBackendValidationError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hasValidated, setHasValidated] = useState(false);

  const mappingReady = Boolean(mapping.passengerCount && (mapping.timestamp || (mapping.date && mapping.hour)));

  const cleaned = useMemo(() => {
    if (!report) return { records: [] as HistoricalDemandRecord[], excludedRecords: [] as HistoricalDemandRecord[] };
    if (Object.keys(decisions).length === 0) return { records: report.acceptedRecords, excludedRecords: [] as HistoricalDemandRecord[] };
    return applyDemandCleaningDecisions(report.acceptedRecords, Object.values(decisions));
  }, [report, decisions]);

  const rawQuality = report ? workerQuality : null;

  const quality: DemandQualityReport | null = useMemo(() => {
    if (!report) return null;
    if (Object.keys(decisions).length === 0) return rawQuality;
    return createDemandQualityReport(cleaned.records, report);
  }, [report, cleaned.records, decisions, rawQuality]);

  const features: DemandFeatureRecord[] = useMemo(() => review === 'PREVIEW' && cleaned.records.length ? prepareDemandFeatures(cleaned.records) : [], [cleaned.records, review]);
  const suspiciousIds = useMemo(() => new Set([
    ...(rawQuality?.outlierRecordIds ?? []), ...(rawQuality?.suspiciousRecordIds ?? []),
    ...(quality?.outlierRecordIds ?? []), ...(quality?.suspiciousRecordIds ?? []),
  ]), [quality, rawQuality]);
  const visibleRecords = useMemo(() => filterDemandRecords(
    review === 'PREVIEW' ? cleaned.records : report?.acceptedRecords ?? [],
    review === 'PREVIEW' ? 'PREVIEW' : review === 'SUSPICIOUS' ? 'SUSPICIOUS' : 'ACCEPTED',
    suspiciousIds
  ), [review, cleaned.records, report, suspiciousIds]);

  const duplicateRecordIds = useMemo(() => {
    const ids = new Set<string>();
    const duplicates = new Set<string>();
    for (const record of report?.acceptedRecords ?? []) {
      if (ids.has(record.recordId)) duplicates.add(record.recordId);
      ids.add(record.recordId);
    }
    return duplicates;
  }, [report]);

  const timestampVerification = useMemo(() => {
    const dateColumn = mapping.date;
    const hourColumn = mapping.hour;
    if (!report || !dateColumn || !hourColumn) return [];
    return report.acceptedRecords.slice(0, 3).map((record) => {
      const local = new Date(Date.parse(record.timestamp) + DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES * 60_000);
      return {
        sourceRow: record.sourceRow,
        rawDate: record.rawValues[dateColumn] ?? '',
        rawHour: record.rawValues[hourColumn] ?? '',
        localDate: local.toISOString().slice(0, 10),
        localHour: String(local.getUTCHours()).padStart(2, '0'),
        normalizedTimestamp: record.timestamp,
      };
    });
  }, [report, mapping.date, mapping.hour]);

  const reset = () => {
    readTokenRef.current += 1;
    validationTokenRef.current += 1;
    setFile(null); setCsvText(''); setHeaders([]); setMapping({}); setReport(null); setWorkerQuality(null); setInitialAnalysis(null); setDecisions({});
    setCorrectionValues({}); setReadError(null); setReview('ACCEPTED'); setPage(0); setIsReading(false); setIsValidating(false); setHasValidated(false);
    setBackendValidation(null); setBackendValidationError(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleFile = async (selected?: File) => {
    if (!selected) return;
    if (!isCsvFile(selected.name, selected.type)) {
      setReadError('Choose a .csv file. Other file types are not supported by this import.');
      return;
    }
    const readToken = readTokenRef.current + 1;
    readTokenRef.current = readToken;
    validationTokenRef.current += 1;
    setFile(selected); setCsvText(''); setHeaders([]); setMapping({}); setReport(null); setWorkerQuality(null); setInitialAnalysis(null); setDecisions({}); setCorrectionValues({}); setReview('ACCEPTED'); setPage(0); setIsValidating(false); setHasValidated(false); setReadError(null); setIsReading(true);
    setBackendValidation(null); setBackendValidationError(null);
    try {
      const text = await selected.text();
      if (readToken !== readTokenRef.current) return;
      if (!text.trim()) {
        setCsvText(text); setHeaders([]); setMapping({});
        setReadError('This CSV file is empty. Select a file that contains a header row and data.');
        return;
      }
      const detectedHeaders = readDemandCsvHeaders(text);
      if (!detectedHeaders.length) {
        setReadError('No CSV headers were found in this file.');
        return;
      }
      setCsvText(text); setHeaders(detectedHeaders); setMapping(inferDemandColumnMapping(detectedHeaders));
    } catch (error) {
      if (readToken !== readTokenRef.current) return;
      setReadError(error instanceof Error ? error.message : 'The file could not be read as CSV.');
    } finally { if (readToken === readTokenRef.current) setIsReading(false); }
  };

  const validate = async (nextMapping = mapping) => {
    if (!csvText || !mappingReadyFor(nextMapping)) {
      setReadError('Map a timestamp (or both date and hour) and passenger count before validating.');
      return;
    }
    const validationToken = validationTokenRef.current + 1;
    validationTokenRef.current = validationToken;
    setBackendValidation(null); setBackendValidationError(null);
    setIsValidating(true);
    setReadError(null);
    try {
      const result = await validateHistoricalDemandInWorker(csvText, {
        columnMapping: mapUiToPipeline(nextMapping),
        sourceTimeZoneOffsetMinutes: DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES,
        sourceName: file?.name ?? 'Local CSV import',
      });
      if (validationToken !== validationTokenRef.current) return;
      setReport(result.report); setWorkerQuality(result.quality); setInitialAnalysis(result.analysis); setDecisions({}); setHasValidated(true); setReadError(null); setReview('ACCEPTED'); setPage(0);
      if (file) {
        try {
          const backendResult = await validateDemandDatasetWithBackend(
            file,
            nextMapping,
            DEFAULT_LOCAL_SOURCE_TIMEZONE_OFFSET_MINUTES,
          );
          if (validationToken === validationTokenRef.current) setBackendValidation(backendResult);
        } catch (error) {
          if (validationToken === validationTokenRef.current) {
            setBackendValidationError(error instanceof Error ? error.message : 'Backend validation failed.');
          }
        }
      }
    } catch (error) {
      if (validationToken === validationTokenRef.current) setReadError(error instanceof Error ? error.message : 'Validation failed. Review the mappings and try again.');
    } finally {
      if (validationToken === validationTokenRef.current) setIsValidating(false);
    }
  };

  const mappingReadyFor = (candidate: Partial<DemandColumnMapping>) => Boolean(candidate.passengerCount && (candidate.timestamp || (candidate.date && candidate.hour)));

  const changeMapping = (field: MappingField, value: string) => {
    const next = { ...mapping, [field]: value || undefined };
    setMapping(next);
    if (hasValidated) {
      if (mappingReadyFor(next)) validate(next);
      else { setReport(null); setDecisions({}); setReadError('Map a timestamp or date and hour, plus passenger count, before validation.'); }
    }
  };

  const setDecision = (record: HistoricalDemandRecord, decision?: DemandCleaningDecision) => {
    if (duplicateRecordIds.has(record.recordId)) {
      setReadError(`Record ID "${record.recordId}" appears more than once. Resolve the source IDs before making a cleaning decision so the right row is changed.`);
      return;
    }
    setDecisions((previous) => {
      const next = { ...previous };
      if (decision) next[record.recordId] = decision;
      else delete next[record.recordId];
      return next;
    });
    setReadError(null);
  };

  const handleDownload = (kind: 'validated' | 'training' | 'quality') => {
    if (!quality || !file) return;
    try {
      const stem = file.name.replace(/\.csv$/i, '').replace(/[^a-z0-9_-]+/gi, '_') || 'historical_demand';
      if (kind === 'validated') downloadText(exportValidatedHistoricalCsv(cleaned.records), `${stem}_validated.csv`, 'text/csv;charset=utf-8');
      else if (kind === 'training') downloadText(exportTrainingReadyCsv(prepareDemandFeatures(cleaned.records)), `${stem}_training_ready.csv`, 'text/csv;charset=utf-8');
      else downloadText(JSON.stringify({ ...quality, ingestion: { totalRowsRead: report?.totalRowsRead, validRecords: report?.validRecords, invalidRecords: report?.invalidRecords, duplicateRecords: report?.duplicateRecords, validationErrors: report?.validationErrors } }, null, 2), `${stem}_quality_report.json`, 'application/json;charset=utf-8');
      setReadError(null);
    } catch (error) {
      setReadError(error instanceof Error ? `Download could not be prepared: ${error.message}` : 'Download could not be prepared.');
    }
  };

  const reviewItems = useMemo((): unknown[] => {
    if (!report) return [];
    if (review === 'REJECTED') return report.rejectedRecords;
    if (review === 'DUPLICATES') return report.duplicateDetails;
    if (review === 'PREVIEW') return features;
    if (review === 'SUSPICIOUS') return visibleRecords;
    return report.acceptedRecords;
  }, [report, review, features, visibleRecords]);

  const pageCount = Math.max(1, Math.ceil(reviewItems.length / PAGE_SIZE));
  const pageItems = reviewItems.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const pageRows = useMemo(() => {
    if (!report) return [] as Array<{ key: string; content: React.ReactNode }>;
    const cell = (content: React.ReactNode) => <td className="px-3 py-2.5 align-top">{content}</td>;
    const timestampHeader = mapping.timestamp || mapping.date || '';
    const countHeader = mapping.passengerCount || '';
    if (review === 'REJECTED') return (pageItems as DemandIngestionReport['rejectedRecords']).map((item) => ({ key: `rejected-${item.row}`, content: <>{cell(<span className="font-mono">Row {item.row}</span>)}{cell(item.values[timestampHeader] ?? '—')}{cell(item.values[countHeader] ?? '—')}{cell(<span className="text-rose-700">{item.issues.map((issue) => issue.message).join(' ')}</span>)}{cell('Rejected')}</> }));
    if (review === 'DUPLICATES') return (pageItems as DemandIngestionReport['duplicateDetails']).map((item) => ({ key: `duplicate-${item.row}`, content: <>{cell(<span className="font-mono">Row {item.row}</span>)}{cell(item.values[timestampHeader] ?? '—')}{cell(item.values[countHeader] ?? '—')}{cell(<span className="text-amber-700">Duplicate of row {item.duplicateOfRow}</span>)}{cell('Duplicate')}</> }));
    if (review === 'PREVIEW') return (pageItems as DemandFeatureRecord[]).map((record) => ({ key: `feature-${record.recordId}-${record.sourceRow}`, content: <>{cell(<span className="font-mono">{record.timestamp}<small className="block text-slate-400">source row {record.sourceRow}</small></span>)}{cell(<span className="font-bold text-slate-900">{record.passengerCount.toLocaleString()} observed</span>)}{cell(record.stationId ?? record.routeId ?? '—')}{cell(<>hr {record.hour} · {formatDay(record.dayOfWeek)} · {record.isWeekend ? 'weekend' : 'weekday'} · day {record.dayOfMonth} · month {record.month} · {record.isPeakPeriod ? 'peak' : 'off-peak'}</>)}{cell(<span className="text-slate-500">lag1 {record.lag1Demand ?? '—'} · lag24 {record.lag24Demand ?? '—'} · lag168 {record.lag168Demand ?? '—'} · mean3h {record.rollingMean3h?.toFixed(1) ?? '—'} · mean24h {record.rollingMean24h?.toFixed(1) ?? '—'} · holiday {record.isHoliday === null ? 'unknown' : record.isHoliday ? 'yes' : 'no'} · event {record.specialEvent === null ? 'unknown' : record.specialEvent ? 'yes' : 'no'}</span>)}</> }));
    const records = pageItems as HistoricalDemandRecord[];
    return records.map((record) => {
      const outlier = suspiciousIds.has(record.recordId);
      const decision = decisions[record.recordId];
      const status = decision?.action === 'EXCLUDE' ? 'Excluded by review' : decision?.action === 'CORRECT' ? 'Corrected' : outlier ? 'Suspicious · retained' : 'Accepted';
      return { key: `accepted-${record.recordId}-${record.sourceRow}`, content: <>{cell(<span className="font-mono">{record.timestamp}<small className="block text-slate-400">source row {record.sourceRow}</small></span>)}{cell(<span className="font-bold text-slate-900">{record.passengerCount.toLocaleString()}</span>)}{cell(<>{record.stationId ?? '—'}{record.routeId ? ` / ${record.routeId}` : ''}</>)}{cell(<span className={outlier ? 'text-amber-700' : 'text-emerald-700'}>{status}</span>)}{cell(<span className="text-slate-500">{record.dataSource}</span>)}</> };
    });
  }, [report, review, pageItems, suspiciousIds, decisions, mapping]);
  const qualityReport = quality;
  const suspiciousRecords = useMemo(() => (report?.acceptedRecords ?? []).filter((record) => suspiciousIds.has(record.recordId)), [report, suspiciousIds]);
  const fallbackReviewError = report?.warnings.join(' ');

  return (
    <div className="demand-forecast-page space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-sky-100 bg-sky-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-sky-800"><FileSpreadsheet className="h-3.5 w-3.5" />Local data workspace</div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900">Demand Forecast</h1>
            <p className="mt-1 text-sm text-slate-600">Passenger demand analysis and forecasting.</p>
            <p className="mt-3 inline-flex rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Local CSV review · source system unverified · not MMTS model input</p>
          </div>
          {file && <button onClick={reset} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"><RotateCcw className="h-3.5 w-3.5" />Reset import</button>}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {['1 · Upload CSV', '2 · Map columns', '3 · Validate', '4 · Review', '5 · Export'].map((step, index) => <div key={step} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${index === 0 && !file || index === 1 && file && !report || index === 2 && file && !report || index === 3 && report || index === 4 && report ? 'border-sky-200 bg-sky-50 text-sky-800' : 'border-slate-100 bg-white text-slate-400'}`}>{step}</div>)}
        </div>
      </section>

      <SyntheticMmtsDemandOverview isActive={isActive} />
      <HyderabadDemandIngestionWorkspace />

      <section className={panelClass}>
        <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Forecast Overview</p><h2 className="mt-1 text-xl font-bold text-slate-900">24-hour demand outlook</h2></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">SCENARIO FORECAST</span></div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3"><MetricCard label="Forecast horizon" value="24 hours" hint="Shared hourly planning cycle"/><MetricCard label="Peak period" value={peakCycle?.timeLabel ?? '—'} hint="Synthetic planning scenario" tone="amber"/><MetricCard label="Peak / average load-window demand" value={`${(peakCycle?.predictedDemand ?? 0).toLocaleString()} / ${averageCycleDemand.toLocaleString()}`} hint="Synthetic passengers per train load window"/></div>
      </section>

      <section className={panelClass}>
        <p className="mb-3 text-sm text-slate-600">This is the same synthetic load-window forecast used by Fleet &amp; Allocation and Schedule Planning for the selected operating period. Dataset 03 XGBoost station-hour activity is not converted into train demand.</p>
        {isActive && demandCycles.length > 0
          ? <DemandChart data={demandCycles} selectedHour={selectedHour} onSelectHour={onSelectHour} />
          : <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">No planning forecast is available for this period.</p>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">Peak load-window demand: {peakCycle?.predictedDemand.toLocaleString() ?? '—'} passengers at {peakCycle?.timeLabel ?? '—'}.</p>
          <button type="button" onClick={onOpenFleetAllocation} className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800">Review allocation</button>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className={panelClass}><h2 className="text-lg font-bold text-slate-900">Actual vs Predicted</h2><p className="mt-2 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Historical comparison is pending. No comparable actual and predicted observations are available in this view.</p></div>
        <div className={panelClass}><h2 className="text-lg font-bold text-slate-900">Model Evaluation</h2><p className="mt-1 text-xs text-slate-600">Saved historical evaluation · BMRCL station-entry proxy, not operational validation</p><div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-slate-500"><th className="py-2">Metric</th><th>Baseline</th><th>XGBoost</th></tr></thead><tbody>{[['MAE','43.84','36.98'],['RMSE','93.17','74.02'],['WAPE','12.64%','10.66%'],['MAPE','18.53%','21.07%']].map(([metric, baseline, xgb])=><tr key={metric} className="border-b border-slate-100"><td className="py-2 font-medium">{metric}</td><td>{baseline}</td><td className={metric === 'MAPE' ? 'text-amber-800' : 'text-emerald-800'}>{xgb}</td></tr>)}</tbody></table></div><p className="mt-3 text-sm text-slate-700">XGBoost improves MAE, RMSE and WAPE; MAPE is higher.</p><p className="mt-2 text-xs text-slate-500">Validation against actual operational passenger demand is pending.</p></div>
      </section>
      <details className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><summary className="cursor-pointer text-xl font-bold text-slate-900">Historical Data Management <span className="ml-2 text-sm font-medium text-slate-500">Import · Validate · Review · Export</span></summary><div className="mt-5 space-y-5">

      <section className={panelClass}>
        <div className="mb-4 flex items-center gap-2"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700"><Upload className="h-4 w-4" /></div><div><h2 className="text-sm font-bold text-slate-900">1. Choose a CSV file</h2><p className="text-[10px] text-slate-500">CSV only · kept in memory for this browser session</p></div></div>
        <input ref={inputRef} className="hidden" type="file" accept=".csv,text/csv" onChange={(event) => void handleFile(event.target.files?.[0])} />
        <div role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); inputRef.current?.click(); } }} onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }} onDragLeave={() => setIsDragging(false)} onDrop={(event) => { event.preventDefault(); setIsDragging(false); void handleFile(event.dataTransfer.files[0]); }} onClick={() => inputRef.current?.click()} className={`cursor-pointer rounded-xl border-2 border-dashed px-5 py-7 text-center transition ${isDragging ? 'border-sky-400 bg-sky-50' : 'border-slate-200 bg-slate-50/70 hover:border-sky-300 hover:bg-sky-50/40'}`}>
          <Upload className="mx-auto h-6 w-6 text-sky-500" /><p className="mt-2 text-xs font-bold text-slate-800">Drop your CSV here or <span className="text-sky-700 underline">browse files</span></p><p className="mt-1 text-[10px] text-slate-500">The file is read locally; no upload takes place.</p>
        </div>
        {isReading && <p className="mt-3 text-xs font-medium text-sky-700">Reading CSV headers…</p>}
        {file && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-100 bg-white px-3 py-2"><span className="flex items-center gap-2 text-xs font-semibold text-slate-700"><FileSpreadsheet className="h-4 w-4 text-emerald-600" />{file.name}</span><span className="text-[10px] text-slate-500">{formatBytes(file.size)}</span></div>}
        {readError && <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-rose-100 bg-rose-50 px-3 py-2.5 text-xs text-rose-800"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{readError}</span></div>}
      </section>

      {headers.length > 0 && <section className={panelClass}>
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-sm font-bold text-slate-900">2. Map source columns</h2><p className="mt-1 text-[10px] text-slate-500">Detected {headers.length} headers. Review automatic suggestions and choose a source header for each field.</p></div><span className="rounded-md bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-700">Required: Timestamp or Date + Hour, and Passenger count</span></div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {MAPPING_FIELDS.map((field) => <label key={field.key} className="rounded-lg border border-slate-100 bg-slate-50/50 p-3"><span className="mb-1.5 flex items-center justify-between text-[10px] font-bold text-slate-700">{field.label}<span className={field.required ? 'text-rose-600' : 'text-slate-400'}>{field.key === 'timestamp' ? 'Timestamp OR Date + Hour' : field.key === 'date' || field.key === 'hour' ? 'Pair alternative' : field.required ? 'Required' : 'Optional'}</span></span><select disabled={isValidating} className={selectClass} value={mapping[field.key] ?? ''} onChange={(event) => changeMapping(field.key, event.target.value)}><option value="">Not mapped</option>{headers.map((header, index) => <option key={`${header}-${index}`} value={header}>{header}</option>)}</select></label>)}
        </div>
        {!mappingReady && <p className="mt-3 text-xs text-amber-700">Select a timestamp or both a date and hour, and select passenger count to enable validation.</p>}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4"><p className="text-[10px] text-slate-500">Date + Hour or timezone-free timestamps use the configured Asia/Kolkata offset (UTC+05:30); this does not establish the source city or railway system. Explicitly zoned timestamps keep their supplied timezone. This local import is not eligible Hyderabad MMTS evidence.</p><button disabled={!mappingReady || isReading || isValidating} onClick={() => void validate()} className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-40">{isValidating ? 'Validating data…' : report ? 'Revalidate data' : 'Validate data'}</button></div>
      </section>}

      {!report && <section className={`${panelClass} border-dashed`}><div className="flex items-start gap-3"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><FileSpreadsheet className="h-4 w-4" /></div><div><h2 className="text-sm font-bold text-slate-800">Dataset analysis</h2><p className="mt-1 text-xs text-slate-500">No validated CSV dataset yet. Choose a file, confirm its column mapping, and validate it to see data coverage, temporal patterns, outliers, forecasting suitability, and a chronological baseline evaluation here.</p></div></div></section>}

        {report && qualityReport && <>
        <section className={panelClass}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-bold text-slate-900">3. Validation and data quality</h2><p className="mt-1 text-[10px] text-slate-500">Row validation counts and dataset quality findings are separate. Validation alone does not establish forecasting or operational readiness.</p><p className="mt-1 text-[10px] text-slate-700"><b>Row validation:</b> {report.invalidRecords === 0 && report.duplicateRecords === 0 ? 'No rejected or duplicate rows' : `${report.invalidRecords} rejected and ${report.duplicateRecords} duplicate rows recorded`}. See the quality gate below for coverage and unresolved review findings.</p></div><span className="inline-flex items-center gap-1 rounded-full border border-sky-100 bg-sky-50 px-2.5 py-1 text-[10px] font-bold text-sky-800"><ShieldCheck className="h-3.5 w-3.5" />Local review</span></div>
            {isValidating && <p role="status" className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-[10px] text-sky-800">Checking the original CSV with the local FastAPI validator…</p>}
            {backendValidation && <p role="status" className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[10px] text-slate-700">Backend validation: <b>{backendValidation.dataset_status}</b> · quality <b>{backendValidation.quality_gate.status}</b> · {backendValidation.report.accepted_rows.toLocaleString()} accepted / {backendValidation.report.rejected_rows.toLocaleString()} rejected · {backendValidation.report.observed_hourly_coverage_percent.toFixed(1)}% coverage · Exploratory {backendValidation.quality_gate.exploratory_analysis_eligible ? 'eligible' : 'blocked'} · Baseline {backendValidation.quality_gate.baseline_forecast_eligible ? 'eligible' : 'blocked'} · Prototype training {backendValidation.quality_gate.prototype_training_eligible ? 'eligible' : 'blocked'} · Operational use not eligible</p>}
            {backendValidationError && <p role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] text-amber-900">Backend validation unavailable: {backendValidationError}</p>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
            <MetricCard label="Rows read" value={report.totalRowsRead} />
            <MetricCard label="Accepted" value={report.validRecords} hint={`${cleaned.records.length} retained in output`} tone="emerald" />
            <MetricCard label="Invalid" value={report.invalidRecords} tone={report.invalidRecords ? 'rose' : 'sky'} />
            <MetricCard label="Duplicates" value={report.duplicateRecords} tone={report.duplicateRecords ? 'amber' : 'sky'} />
            <MetricCard label="Missing hours" value={qualityReport.warnings.some((warning) => warning.includes('5000+')) ? '5,000+' : qualityReport.missingTimePeriods.length} />
            <MetricCard label="Accepted rows flagged" value={suspiciousRecords.length} hint="IQR fences (±1.5×IQR), global MAD score (>3.5 when MAD >0), or imported suspicious flags; sudden-change flags are listed separately." tone={suspiciousRecords.length ? 'amber' : 'sky'} />
            <MetricCard label="Record completeness" value={`${qualityReport.completenessPercent}%`} hint="Accepted rows ÷ rows read; this is not time coverage." />
          </div>
          <div className="mt-3 grid gap-3 rounded-xl bg-slate-50 p-3 text-[10px] text-slate-600 sm:grid-cols-3"><p><b className="text-slate-800">UTC timestamp span:</b> {qualityReport.dateCoverage.start ? `${qualityReport.dateCoverage.start} to ${qualityReport.dateCoverage.end}` : 'No valid records'}</p><p><b className="text-slate-800">Demand:</b> min {qualityReport.demandStatistics.minimum ?? '—'} · mean {qualityReport.demandStatistics.mean?.toFixed(1) ?? '—'} · median {qualityReport.demandStatistics.median ?? '—'} · max {qualityReport.demandStatistics.maximum ?? '—'}</p><p><b className="text-slate-800">Missing required values:</b> {report.missingRequiredValues}{Object.entries(report.missingRequiredValuesByField).length ? ` (${Object.entries(report.missingRequiredValuesByField).map(([key, value]) => `${key}: ${value}`).join(', ')})` : ''}</p></div>
          {mapping.date && mapping.hour && <div className="mt-3 rounded-xl border border-sky-100 bg-sky-50/50 p-3"><p className="text-[10px] font-bold text-slate-800">Timezone verification · source local time UTC+05:30</p><p className="mt-1 text-[9px] text-slate-500">Showing up to three accepted rows only. Compare the raw Date + Hour with the interpreted local time and normalized UTC timestamp.</p>{timestampVerification.length ? <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[620px] text-left text-[9px]"><thead className="text-slate-500"><tr><th className="px-2 py-1">Source row</th><th className="px-2 py-1">Raw Date</th><th className="px-2 py-1">Raw Hour</th><th className="px-2 py-1">Interpreted local time</th><th className="px-2 py-1">Normalized UTC</th></tr></thead><tbody>{timestampVerification.map((item) => <tr key={item.sourceRow} className="border-t border-sky-100 text-slate-700"><td className="px-2 py-1.5">{item.sourceRow}</td><td className="px-2 py-1.5 font-mono">{item.rawDate}</td><td className="px-2 py-1.5 font-mono">{item.rawHour}</td><td className="px-2 py-1.5 font-mono">{item.localDate} {item.localHour}:00</td><td className="px-2 py-1.5 font-mono">{item.normalizedTimestamp}</td></tr>)}</tbody></table></div> : <p className="mt-2 text-[9px] text-amber-800">No accepted Date + Hour rows are available to verify. Check rejected rows and validation errors.</p>}</div>}
          {(qualityReport.warnings.length > 0 || fallbackReviewError) && <div className="mt-3 space-y-1 rounded-lg border border-amber-100 bg-amber-50/60 px-3 py-2 text-[10px] text-amber-800">{qualityReport.warnings.map((warning) => <p key={warning}>• {warning}</p>)}{fallbackReviewError && <p>• {fallbackReviewError}</p>}</div>}
        </section>

        <section className={panelClass}>
          <DemandDatasetAnalysis records={cleaned.records} ingestion={report} initialAnalysis={Object.keys(decisions).length === 0 ? initialAnalysis ?? undefined : undefined} isActive={isActive} />
        </section>

        <section className={panelClass}>
          <div className="flex items-center justify-between gap-4"><div><h2 className="text-2xl font-bold text-slate-900">Hyderabad MMTS XGBoost Forecast</h2><p className="mt-1 text-sm text-slate-600">Genuine-data inference status</p></div><span className="rounded-full bg-amber-100 px-3 py-1.5 text-sm font-semibold text-amber-900">Unavailable</span></div>
          <p role="status" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">No genuine, verified Hyderabad MMTS passenger-observation dataset or MMTS-trained XGBoost artifact is available. The historical Bengaluru BMRCL experiment and synthetic Dataset 03 model are isolated and are not used here. The local CSV workflow can validate and export user-provided records, but does not establish their city, railway system, source validity, MMTS training eligibility, or train-allocation compatibility.</p>
        </section>

        <section className={panelClass}>
          <div className="mb-4"><h2 className="text-sm font-bold text-slate-900">4. Review records</h2><p className="mt-1 text-[10px] text-slate-500">Tables are paginated to 25 rows. IQR/MAD and imported suspicious flags are review prompts; sudden-change flags appear in dataset analysis. All accepted observations remain included until you explicitly exclude them.</p></div>
          <div className="mb-3 flex gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">{REVIEW_TABS.map((tab) => <button key={tab.key} onClick={() => { setReview(tab.key); setPage(0); }} className={`shrink-0 rounded-md px-3 py-2 text-[10px] font-bold transition ${review === tab.key ? 'bg-white text-sky-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{tab.label}{tab.key === 'ACCEPTED' ? ` (${report.acceptedRecords.length})` : tab.key === 'REJECTED' ? ` (${report.rejectedRecords.length})` : tab.key === 'DUPLICATES' ? ` (${report.duplicateRecords})` : tab.key === 'SUSPICIOUS' ? ` (${suspiciousRecords.length})` : ''}</button>)}</div>
          {review === 'SUSPICIOUS' && suspiciousRecords.length > 0 && <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-100 bg-amber-50/60 p-3 text-[10px] text-amber-900"><Info className="h-4 w-4 shrink-0" /><p>Statistical outliers are only review flags. They are not proof of bad data. Retain is the default; exclusions and corrections apply only after you choose an action. {duplicateRecordIds.size > 0 && <b>Cleaning actions are disabled for repeated record IDs because the pipeline uses record ID to identify decisions.</b>}</p></div>}
          <div className="overflow-x-auto rounded-xl border border-slate-100"><table className="w-full min-w-[760px] text-left text-[10px]"><thead className="bg-slate-50 text-[9px] uppercase tracking-wider text-slate-500"><tr>{(review === 'PREVIEW' ? ['Timestamp', 'Observed target', 'Station/route', 'Derived calendar features', 'Prior-only features'] : ['Source row / timestamp', 'Passenger count', 'Station / route', 'Validation status / issue', 'Source']).map((heading) => <th key={heading} className="px-3 py-2.5 font-bold">{heading}</th>)}{review === 'SUSPICIOUS' && <th className="px-3 py-2.5 font-bold">Review action</th>}</tr></thead><tbody className="divide-y divide-slate-100">{pageRows.map((row, index) => <tr key={row.key} className="align-top hover:bg-sky-50/30">{row.content}{review === 'SUSPICIOUS' && (() => { const record = visibleRecords[(page * PAGE_SIZE) + index]; const decision = record ? decisions[record.recordId] : undefined; const correction = record ? correctionValues[record.recordId] : undefined; return <td className="px-3 py-2.5">{record && <div className="flex min-w-40 flex-col gap-1.5">{decision?.action === 'EXCLUDE' ? <button onClick={() => setDecision(record)} className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[9px] font-bold text-slate-600">Undo exclusion</button> : <button disabled={duplicateRecordIds.has(record.recordId)} onClick={() => setDecision(record, { recordId: record.recordId, action: 'EXCLUDE', reason: 'Explicitly excluded during data-quality review.' })} className="rounded-md border border-rose-100 bg-rose-50 px-2 py-1 text-[9px] font-bold text-rose-700 disabled:opacity-40">Exclude record</button>}{decision?.action === 'CORRECT' ? <button onClick={() => setDecision(record)} className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[9px] font-bold text-slate-600">Undo correction</button> : <div className="flex gap-1"><input aria-label={`Correct passenger count for source row ${record.sourceRow}`} type="number" min="0" value={correction ?? ''} onChange={(event) => setCorrectionValues((previous) => ({ ...previous, [record.recordId]: event.target.value }))} placeholder="Correct count" className="w-24 rounded border border-slate-200 px-2 py-1 text-[9px]" /><button disabled={!correction || Number(correction) < 0 || duplicateRecordIds.has(record.recordId)} onClick={() => setDecision(record, { recordId: record.recordId, action: 'CORRECT', correctedPassengerCount: Number(correction), reason: 'Explicit correction during data-quality review.' })} className="rounded-md border border-sky-100 bg-sky-50 px-2 py-1 text-[9px] font-bold text-sky-800 disabled:opacity-40">Correct</button></div>}{decision && <span className="text-[9px] text-slate-500">Original: {record.passengerCount.toLocaleString()}{decision.action === 'CORRECT' ? ` · corrected: ${decision.correctedPassengerCount?.toLocaleString()}` : ''}</span>}</div>}</td>; })()}</tr>)}</tbody></table>
            {pageRows.length === 0 && <div className="px-4 py-10 text-center"><CheckCircle2 className="mx-auto h-6 w-6 text-emerald-500" /><p className="mt-2 text-xs font-semibold text-slate-700">{review === 'SUSPICIOUS' ? 'No suspicious records need review.' : review === 'PREVIEW' ? 'No validated records are available for preview.' : `No ${review.toLowerCase()} records.`}</p></div>}
          </div>
          {reviewItems.length > PAGE_SIZE && <div className="mt-3 flex items-center justify-between text-[10px] text-slate-500"><span>Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, reviewItems.length)} of {reviewItems.length}</span><div className="flex gap-1"><button disabled={page === 0} onClick={() => setPage((value) => Math.max(0, value - 1))} className="rounded border border-slate-200 p-1.5 disabled:opacity-30"><ChevronLeft className="h-3.5 w-3.5" /></button><span className="px-2 py-1">Page {page + 1} / {pageCount}</span><button disabled={page + 1 >= pageCount} onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))} className="rounded border border-slate-200 p-1.5 disabled:opacity-30"><ChevronRight className="h-3.5 w-3.5" /></button></div></div>}
        </section>

        <section className={panelClass}>
          <div className="mb-3 flex items-center justify-between gap-3"><div><h2 className="text-sm font-bold text-slate-900">5. Export reviewed data</h2><p className="mt-1 text-[10px] text-slate-500">Exports use only accepted imported records and your explicit cleaning decisions.</p></div><Download className="h-4 w-4 text-sky-600" /></div>
          <div className="flex flex-wrap gap-2"><button disabled={!cleaned.records.length} onClick={() => handleDownload('validated')} className="rounded-lg bg-sky-600 px-3.5 py-2 text-[10px] font-bold text-white hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-40">Download validated CSV</button><button disabled={!cleaned.records.length} onClick={() => handleDownload('training')} className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-[10px] font-bold text-sky-800 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-40">Download training-ready CSV</button><button onClick={() => handleDownload('quality')} className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40" disabled={!quality}>Download quality report (JSON)</button></div>
          <p className="mt-3 text-[9px] text-slate-400">Training-ready export includes observed passenger counts and derived prior-only features; it does not train or evaluate a model.</p>
        </section>
      </>}
      </div></details>
    </div>
  );
};
