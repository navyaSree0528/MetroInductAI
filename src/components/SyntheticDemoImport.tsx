import React, { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, ShieldCheck } from 'lucide-react';
import type { DepotConfig, TrainSet } from '../types';
import type { DepotMaintenanceEventRecord } from '../types/depotManagement';
import {
  previewSyntheticDemoImport,
  type SyntheticDemoImportPreview,
  type SyntheticDemoImportResult,
} from '../services/syntheticDemoImport';

interface SyntheticDemoImportProps {
  depot: DepotConfig;
  fleet: readonly TrainSet[];
  maintenanceEvents: readonly DepotMaintenanceEventRecord[];
  firebaseSignedIn: boolean;
  canPersistToFirestore: boolean;
  onApply: (preview: SyntheticDemoImportPreview, mode: 'LOCAL_DEMO' | 'FIRESTORE') => Promise<SyntheticDemoImportResult>;
}

export const SyntheticDemoImport: React.FC<SyntheticDemoImportProps> = ({ depot, fleet, maintenanceEvents, firebaseSignedIn, canPersistToFirestore, onApply }) => {
  const fleetInput = useRef<HTMLInputElement>(null);
  const maintenanceInput = useRef<HTMLInputElement>(null);
  const [fleetFile, setFleetFile] = useState<File | null>(null);
  const [maintenanceFile, setMaintenanceFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<SyntheticDemoImportPreview | null>(null);
  const [mode, setMode] = useState<'LOCAL_DEMO' | 'FIRESTORE'>('LOCAL_DEMO');
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<SyntheticDemoImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const makePreview = async () => {
    if (!fleetFile || !maintenanceFile) return;
    setError(null); setResult(null);
    try {
      const [fleetCsvText, maintenanceCsvText] = await Promise.all([fleetFile.text(), maintenanceFile.text()]);
      setPreview(previewSyntheticDemoImport({
        fleetCsvText, maintenanceCsvText, fleetFileName: fleetFile.name, maintenanceFileName: maintenanceFile.name,
        depot, currentFleet: fleet, existingMaintenanceEvents: maintenanceEvents,
      }));
    } catch (readError) {
      setPreview(null);
      setError(readError instanceof Error ? readError.message : 'The selected files could not be read.');
    }
  };

  const apply = async () => {
    if (!preview || pending || (mode === 'FIRESTORE' && !canPersistToFirestore) || (mode === 'LOCAL_DEMO' && firebaseSignedIn)) return;
    setPending(true); setConfirming(false); setError(null);
    try {
      setResult(await onApply(preview, mode));
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : 'Synthetic demo import failed.');
    } finally { setPending(false); }
  };

  const summary = preview?.summary;
  return <section className="rounded-2xl border border-violet-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="synthetic-demo-import-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-violet-700">Explicit simulation-only workflow</p><h2 id="synthetic-demo-import-title" className="mt-1 text-xl font-bold text-slate-900">Synthetic Demo Fleet &amp; Maintenance Import</h2><p className="mt-1 max-w-3xl text-sm text-slate-600">Imports the paired synthetic CSVs after review. Source depots are mapped only for this demo to the configured app depot. Maintenance history is stored separately and does not itself change eligibility.</p></div>
      <span className="inline-flex items-center gap-2 rounded-full bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-900"><ShieldCheck className="h-4 w-4" />SYNTHETIC · UNVERIFIED</span>
    </div>

    <div className="mt-4 grid gap-3 md:grid-cols-2">
      <label className="rounded-xl border border-slate-200 p-3 text-sm"><span className="mb-2 block font-semibold text-slate-800">Fleet CSV</span><input ref={fleetInput} type="file" accept=".csv,text/csv" className="block w-full text-xs" onChange={(event) => { setFleetFile(event.currentTarget.files?.[0] ?? null); setPreview(null); setResult(null); }} /><span className="mt-2 block text-xs text-slate-500">Expected: railsync_synthetic_fleet_12_trainsets.csv</span></label>
      <label className="rounded-xl border border-slate-200 p-3 text-sm"><span className="mb-2 block font-semibold text-slate-800">Maintenance history CSV</span><input ref={maintenanceInput} type="file" accept=".csv,text/csv" className="block w-full text-xs" onChange={(event) => { setMaintenanceFile(event.currentTarget.files?.[0] ?? null); setPreview(null); setResult(null); }} /><span className="mt-2 block text-xs text-slate-500">Expected: railsync_synthetic_maintenance_events.csv</span></label>
    </div>
    <div className="mt-3 rounded-lg bg-violet-50 p-3 text-xs text-violet-950"><strong>Demo depot mapping:</strong> SIM-DEPOT-A → {depot.name} ({depot.id}); SIM-DEPOT-B → {depot.name} ({depot.id}). Original depot IDs are retained on imported records. This mapping does not assert a real railway depot relationship.</div>

    <fieldset className="mt-4 rounded-xl border border-slate-200 p-3">
      <legend className="px-1 text-sm font-semibold text-slate-800">Persistence mode</legend>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className={`flex items-start gap-2 ${firebaseSignedIn ? 'text-slate-400' : 'text-slate-800'}`}><input type="radio" name="synthetic-import-mode" checked={mode === 'LOCAL_DEMO'} disabled={firebaseSignedIn} onChange={() => setMode('LOCAL_DEMO')} /><span><strong>Local demo</strong><span className="block text-xs text-slate-500">Saved in this browser only; available after refresh.</span></span></label>
        <label className={`flex items-start gap-2 ${canPersistToFirestore ? 'text-slate-800' : 'text-slate-400'}`}><input type="radio" name="synthetic-import-mode" checked={mode === 'FIRESTORE'} disabled={!canPersistToFirestore} onChange={() => setMode('FIRESTORE')} /><span><strong>Firestore</strong><span className="block text-xs text-slate-500">Requires Firebase sign-in and trusted depot-write claim.</span></span></label>
      </div>
      {firebaseSignedIn && !canPersistToFirestore && <p className="mt-2 text-xs text-amber-800">This signed-in session has no trusted depot-write access; local mode is disabled while Firebase is active.</p>}
    </fieldset>

    <div className="mt-4 flex flex-wrap items-center gap-3"><button type="button" disabled={!fleetFile || !maintenanceFile || pending} onClick={() => void makePreview()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-violet-300 bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-900 disabled:opacity-50"><FileUp className="h-4 w-4" />Validate paired files</button><span className="text-xs text-slate-500">No records are written during file selection or preview.</span></div>
    {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}

    {preview && summary && <div className="mt-5 space-y-4" aria-label="Synthetic demo import preview">
      {preview.errors.length > 0 && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{preview.errors.join(' ')}</div>}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Fleet · ready to update" value={summary.fleetReady} /><Metric label="Fleet · unchanged" value={summary.fleetUnchanged} /><Metric label="Fleet · conflict / invalid" value={summary.fleetConflicts + summary.fleetInvalid} /><Metric label="Maintenance · ready / duplicate / invalid" value={`${summary.maintenanceReady} / ${summary.maintenanceDuplicates} / ${summary.maintenanceInvalid}`} /></div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[520px] text-left text-xs"><thead className="bg-slate-50 text-slate-600"><tr><th className="p-2">Row</th><th className="p-2">Train</th><th className="p-2">Source depot</th><th className="p-2">Status</th><th className="p-2">Mapped changes</th></tr></thead><tbody className="divide-y divide-slate-100">{preview.fleetRows.map((row) => <tr key={`${row.rowNumber}-${row.trainId}`}><td className="p-2">{row.rowNumber}</td><td className="p-2 font-mono">{row.trainId}</td><td className="p-2">{row.sourceDepotId}</td><td className="p-2 font-semibold">{row.status}</td><td className="p-2">{row.changedFields.join(', ') || 'None'}{row.errors.length > 0 && <span className="mt-1 block text-rose-800">{row.errors.join(' ')}</span>}</td></tr>)}</tbody></table></div>
        <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[520px] text-left text-xs"><thead className="bg-slate-50 text-slate-600"><tr><th className="p-2">Row</th><th className="p-2">Event</th><th className="p-2">Train</th><th className="p-2">Source depot</th><th className="p-2">Mapped type / result</th><th className="p-2">Status / issues</th></tr></thead><tbody className="divide-y divide-slate-100">{preview.maintenanceRows.map((row) => <tr key={`${row.rowNumber}-${row.eventId}`}><td className="p-2">{row.rowNumber}</td><td className="p-2 font-mono">{row.eventId}</td><td className="p-2">{row.sourceFields.trainset_id}</td><td className="p-2">{row.sourceFields.depot_id}</td><td className="p-2">{row.event ? `${row.event.maintenanceType} / ${row.event.inspectionResult}` : '—'}<span className="block text-slate-500">Source: {row.sourceFields.maintenance_type} / {row.sourceFields.inspection_result}</span></td><td className="p-2 font-semibold">{row.status}{row.errors.length > 0 && <span className="mt-1 block font-normal text-rose-800">{row.errors.join(' ')}</span>}</td></tr>)}</tbody></table></div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Imported fleet fields update only after confirmation. Maintenance events stay unverified and separate from eligibility.</p><button type="button" disabled={pending || summary.fleetConflicts + summary.fleetInvalid > 0 || summary.maintenanceInvalid > 0 || summary.fleetReady + summary.maintenanceReady === 0 || (mode === 'FIRESTORE' && !canPersistToFirestore) || (mode === 'LOCAL_DEMO' && firebaseSignedIn)} onClick={() => setConfirming(true)} className="min-h-10 rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300">{pending ? 'Importing…' : 'Review and Import Synthetic Demo'}</button></div>
    </div>}

    {result && <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4" aria-live="polite"><h3 className="font-semibold text-slate-900"><CheckCircle2 className="mr-2 inline h-4 w-4 text-violet-700" />Import results · {result.results.filter((item) => item.status === 'SUCCESS').length} saved · {result.results.filter((item) => item.status === 'UNCHANGED').length} unchanged · {result.results.filter((item) => item.status === 'DUPLICATE').length} duplicate · {result.results.filter((item) => item.status === 'FAILED' || item.status === 'SKIPPED_CONFLICT' || item.status === 'SKIPPED_INVALID').length} failed/skipped</h3><ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">{result.results.map((item, index) => <li key={`${item.category}-${item.recordId}-${index}`}><span className="font-semibold">{item.category} {item.recordId}</span> · {item.status}{item.error ? ` · ${item.error}` : ''}</li>)}</ul></div>}

    {confirming && preview && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="presentation"><section role="dialog" aria-modal="true" aria-labelledby="synthetic-import-confirm-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"><div className="flex items-start gap-3"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" /><div><h3 id="synthetic-import-confirm-title" className="text-lg font-bold text-slate-900">Confirm synthetic demo import</h3><p className="mt-2 text-sm text-slate-600">Apply {preview.summary.fleetReady} changed fleet record(s) and append {preview.summary.maintenanceReady} separate maintenance event(s) using {mode === 'LOCAL_DEMO' ? 'browser-local demo persistence' : 'trusted Firestore persistence'}.</p><p className="mt-2 text-xs text-slate-500">Source fields and original depot IDs are retained. Repeated imports leave already imported fleet unchanged and skip existing event IDs.</p><div className="mt-5 flex justify-end gap-2"><button type="button" disabled={pending} onClick={() => setConfirming(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Cancel</button><button type="button" disabled={pending} onClick={() => void apply()} className="rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Confirm import</button></div></div></div></section></div>}
  </section>;
};

const Metric: React.FC<{ label: string; value: number | string }> = ({ label, value }) => <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{value}</p></div>;
