import React, { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, ShieldCheck } from 'lucide-react';
import type { DepotMaintenanceEventRecord } from '../types/depotManagement';
import {
  previewMaintenanceHistoryCsv,
  type MaintenanceHistoryEvent,
  type MaintenanceHistoryPersistResult,
  type MaintenanceHistoryPreview,
} from '../services/maintenanceHistoryImport';

interface MaintenanceHistoryImportProps {
  depotId: string;
  trainsets: readonly { trainId: string; depotId: string }[];
  existingEvents: readonly DepotMaintenanceEventRecord[];
  canImport: boolean;
  onImport: (events: MaintenanceHistoryEvent[]) => Promise<MaintenanceHistoryPersistResult[]>;
}

export const MaintenanceHistoryImport: React.FC<MaintenanceHistoryImportProps> = ({ depotId, trainsets, existingEvents, canImport, onImport }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<MaintenanceHistoryPreview | null>(null);
  const [results, setResults] = useState<MaintenanceHistoryPersistResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  const readFile = async (file: File) => {
    setError(null);
    setResults(null);
    try {
      const csvText = await file.text();
      setPreview(previewMaintenanceHistoryCsv({
        csvText,
        fileName: file.name,
        depotId,
        trainsets,
        existingEventIds: new Set(existingEvents.map((event) => event.eventId)),
      }));
    } catch (readError) {
      setPreview(null);
      setError(readError instanceof Error ? readError.message : 'The selected CSV could not be read.');
    }
  };

  const apply = async () => {
    if (pendingRef.current || !canImport || !preview) return;
    const events = preview.rows.flatMap((row) => row.status === 'VALID' && row.event ? [row.event] : []);
    if (!events.length) return;
    pendingRef.current = true;
    setPending(true);
    setConfirming(false);
    setError(null);
    try {
      const persisted = await onImport(events);
      setResults(persisted);
      if (persisted.some((result) => result.status === 'FAILED')) setError('Some records could not be saved. Review each result; successful records remain saved and can be retried only after resolving the reported issue.');
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'Maintenance history import failed.');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const eligibleCount = preview?.validRecords ?? 0;
  const resultCounts = results ? {
    succeeded: results.filter((item) => item.status === 'SUCCESS').length,
    failed: results.filter((item) => item.status === 'FAILED').length,
    skipped: results.filter((item) => item.status === 'DUPLICATE' || item.status === 'SKIPPED_INVALID').length,
  } : null;

  return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="maintenance-history-import-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Append-only event records</p><h2 id="maintenance-history-import-title" className="mt-1 text-xl font-bold text-slate-900">Maintenance History Import</h2><p className="mt-1 max-w-3xl text-sm text-slate-600">Import inspection and maintenance events as history. This workflow does not change current train mileage, maintenance status, readiness, or eligibility.</p></div>
      <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${canImport ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}><ShieldCheck className="h-4 w-4" />{canImport ? 'Trusted depot write access' : 'Read only · trusted depot claim required'}</span>
    </div>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <input ref={inputRef} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Choose maintenance history CSV" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void readFile(file); }} />
      <button type="button" onClick={() => inputRef.current?.click()} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"><FileUp className="h-4 w-4" />Choose maintenance history CSV</button>
      <span className="text-xs text-slate-500">Expected 15-column schema · depot {depotId}</span>
    </div>
    {!canImport && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Sign in with a trusted Firebase depot-write claim to persist imported records. Local demo mode can preview files only.</p>}
    {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
    <div className="mt-4 rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-slate-900">Persisted maintenance history</h3><span className="text-xs text-slate-500">{existingEvents.length} event(s) · unverified records</span></div>
      {existingEvents.length === 0 ? <p className="mt-2 text-sm text-slate-600">No persisted maintenance history events are available for this depot.</p> : <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-slate-100"><table className="w-full min-w-[760px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2">Event</th><th className="px-3 py-2">Trainset</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Inspection date</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Source</th><th className="px-3 py-2">Provenance</th></tr></thead><tbody className="divide-y divide-slate-100">{existingEvents.map((event) => <tr key={event.eventId}><td className="px-3 py-2 font-mono">{event.eventId}</td><td className="px-3 py-2">{event.trainsetId}</td><td className="px-3 py-2">{event.maintenanceType ?? event.category}</td><td className="px-3 py-2">{event.inspectionDate ?? 'Not recorded'}</td><td className="px-3 py-2">{event.inspectionResult ?? event.status}</td><td className="px-3 py-2">{event.sourceReference ?? 'Not recorded'}</td><td className="px-3 py-2">{event.declaredDataProvenance ?? event.provenance} · {event.verificationStatus}</td></tr>)}</tbody></table></div>}
      <p className="mt-2 text-xs text-slate-500">History is a separate append-only record set; no event automatically changes the associated trainset.</p>
    </div>

    {preview && <div className="mt-5 space-y-4" aria-label="Maintenance history preview">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <Summary label="Total records" value={preview.totalRecords} />
        <Summary label="Valid records" value={preview.validRecords} tone="green" />
        <Summary label="Invalid records" value={preview.invalidRecords} tone={preview.invalidRecords ? 'amber' : 'normal'} />
        <Summary label="Matched trainsets" value={preview.matchedTrainsets} />
        <Summary label="Duplicate events" value={preview.duplicateEvents} tone={preview.duplicateEvents ? 'amber' : 'normal'} />
      </div>
      {preview.unknownTrainsetIds.length > 0 && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Unknown trainsets: {preview.unknownTrainsetIds.join(', ')}</p>}
      {preview.missingColumns.length > 0 && <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-950">Required columns missing: {preview.missingColumns.join(', ')}</p>}
      {preview.duplicateColumns.length > 0 && <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-950">Duplicate columns: {preview.duplicateColumns.join(', ')}</p>}
      {preview.unexpectedColumns.length > 0 && <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-950">Unsupported columns: {preview.unexpectedColumns.join(', ')}</p>}
      <div className="max-h-[28rem] overflow-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[1120px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-600"><tr><th className="px-3 py-2">CSV row</th><th className="px-3 py-2">Event</th><th className="px-3 py-2">Trainset</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Inspection date</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Odometer km</th><th className="px-3 py-2">Validation</th><th className="px-3 py-2">Row issues</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{preview.rows.map((row) => <tr key={`${row.rowNumber}-${row.event?.eventId ?? 'invalid'}`} className={row.status === 'VALID' ? '' : 'bg-amber-50/40'}><td className="px-3 py-2 tabular-nums">{row.rowNumber}</td><td className="px-3 py-2 font-mono">{row.event?.eventId ?? '—'}</td><td className="px-3 py-2">{row.event?.trainsetId ?? '—'}</td><td className="px-3 py-2">{row.event?.maintenanceType ?? '—'}</td><td className="px-3 py-2">{row.event?.inspectionDate ?? '—'}</td><td className="px-3 py-2">{row.event?.inspectionResult ?? '—'}</td><td className="px-3 py-2 text-right tabular-nums">{row.event?.odometerKm ?? '—'}</td><td className="px-3 py-2"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${row.status === 'VALID' ? 'bg-emerald-50 text-emerald-800' : row.status === 'DUPLICATE' ? 'bg-amber-100 text-amber-900' : 'bg-rose-50 text-rose-800'}`}>{row.status}</span></td><td className="max-w-[360px] px-3 py-2 text-xs text-rose-800">{row.errors.join(' ') || '—'}</td></tr>)}</tbody>
        </table>
      </div>
      {results && resultCounts && <div className="rounded-xl border border-slate-200 bg-slate-50 p-4" aria-live="polite"><h3 className="flex items-center gap-2 font-semibold text-slate-900"><CheckCircle2 className="h-4 w-4 text-blue-700" />Import results · {resultCounts.succeeded} saved · {resultCounts.failed} failed · {resultCounts.skipped} skipped</h3><ul className="mt-2 space-y-1 text-sm">{results.map((result) => <li key={`${result.eventId}-${result.status}`} className="text-slate-700"><span className="font-mono font-semibold">{result.eventId}</span> · {result.status}{result.error ? ` · ${result.error}` : ''}</li>)}</ul></div>}
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Records remain unverified and do not participate in eligibility or allocation.</p><button type="button" disabled={!canImport || eligibleCount === 0 || pending} onClick={() => setConfirming(true)} className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300">{pending ? 'Importing…' : 'Review and Import Valid Records'}</button></div>
    </div>}

    {confirming && preview && <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/50 p-4" role="presentation"><section role="dialog" aria-modal="true" aria-labelledby="maintenance-history-confirm-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"><div className="flex items-start gap-3"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" /><div><h3 id="maintenance-history-confirm-title" className="text-lg font-bold text-slate-900">Confirm maintenance history import</h3><p className="mt-2 text-sm leading-relaxed text-slate-600">Import {eligibleCount} valid event record(s) from <strong>{preview.fileName}</strong> to depot {depotId}. Invalid and duplicate rows are excluded. Events are append-only, marked unverified, and will not update fleet status or eligibility.</p><p className="mt-2 text-sm text-slate-600">Each event is written independently. A partial result will be reported per event.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Cancel</button><button type="button" disabled={pending} onClick={() => void apply()} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-300">Confirm Import</button></div></div></div></section></div>}
  </section>;
};

const Summary: React.FC<{ label: string; value: number; tone?: 'green' | 'amber' | 'normal' }> = ({ label, value, tone = 'normal' }) => <div className="rounded-lg border border-slate-200 bg-white p-3"><p className="text-xs text-slate-500">{label}</p><p className={`mt-1 text-2xl font-bold tabular-nums ${tone === 'green' ? 'text-emerald-800' : tone === 'amber' ? 'text-amber-800' : 'text-slate-900'}`}>{value}</p></div>;
