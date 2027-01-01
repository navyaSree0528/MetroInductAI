import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSearch, LoaderCircle, Upload } from 'lucide-react';
import { previewMmtsCsv } from '../services/mmtsRailwayDataImport';
import { recordMmtsImportMetadata } from '../services/mmtsImportMetadata';
import { auth } from '../firebase';
import type { MmtsDatasetKind, MmtsImportPreview } from '../types/mmtsRailwayData';

const DATASETS: Array<{ value: MmtsDatasetKind; label: string }> = [
  { value: 'stations', label: 'Stations' },
  { value: 'routes_sections', label: 'Routes and sections' },
  { value: 'depots', label: 'Depots' },
  { value: 'trainsets', label: 'Trainsets and rakes' },
  { value: 'services_timetable', label: 'Services and timetable' },
  { value: 'maintenance_events', label: 'Maintenance events' },
  { value: 'passenger_observations', label: 'Passenger observations' },
];

interface MmtsCsvImportPreviewProps { depotId: string; canWrite: boolean }

/** CSV content stays local; an authorized user can save a small unverified audit record. */
export const MmtsCsvImportPreview: React.FC<MmtsCsvImportPreviewProps> = ({ depotId, canWrite }) => {
  const [datasetKind, setDatasetKind] = useState<MmtsDatasetKind>('stations');
  const [preview, setPreview] = useState<MmtsImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metadataBusy, setMetadataBusy] = useState(false);
  const [metadataMessage, setMetadataMessage] = useState<string | null>(null);

  const handleFile = async (file?: File) => {
    if (!file) return;
    setError(null);
    setMetadataMessage(null);
    if (!file.name.toLowerCase().endsWith('.csv')) { setPreview(null); setError('Choose a CSV file.'); return; }
    if (file.size > 25 * 1024 * 1024) { setPreview(null); setError('CSV exceeds the 25 MB preview limit.'); return; }
    setBusy(true);
    try {
      const text = await file.text();
      setPreview(await previewMmtsCsv(text, { datasetKind, fileName: file.name }));
    } catch (caught) {
      setPreview(null);
      setError(caught instanceof Error ? caught.message : 'Could not read or validate this CSV.');
    } finally { setBusy(false); }
  };

  const recordMetadata = async () => {
    if (!preview || metadataBusy) return;
    setMetadataBusy(true);
    setMetadataMessage(null);
    try {
      const result = await recordMmtsImportMetadata(depotId, auth.currentUser?.uid ?? '', preview);
      setMetadataMessage(result.status === 'CREATED'
        ? 'Validation metadata saved. CSV rows remain local, unverified and unavailable to planning.'
        : 'This file hash already has an import metadata record. No CSV rows were uploaded.');
    } catch (caught) {
      setMetadataMessage(caught instanceof Error ? caught.message : 'Import metadata could not be saved.');
    } finally { setMetadataBusy(false); }
  };

  const downloadRejected = () => {
    if (!preview?.rejectedReportCsv) return;
    const url = URL.createObjectURL(new Blob([preview.rejectedReportCsv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `${preview.fileName.replace(/\.csv$/i, '')}-review-report.csv`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return <section aria-labelledby="mmts-import-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div className="flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700"><FileSearch className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <h2 id="mmts-import-heading" className="text-lg font-bold text-slate-900">MMTS data validation preview</h2>
      <p className="mt-1 text-sm text-slate-600">CSV contents are validated locally. An authorized depot user may save provenance and validation counts only.</p>
      </div>
      <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">ROWS STAY LOCAL</span>
    </div>

    <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(220px,1fr)_minmax(220px,1fr)] sm:items-end">
      <label className="block text-sm font-semibold text-slate-700">Dataset type
        <select value={datasetKind} onChange={(event) => { const selected = DATASETS.find((dataset) => dataset.value === event.currentTarget.value); if (selected) setDatasetKind(selected.value); setPreview(null); setError(null); }} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100">
          {DATASETS.map((dataset) => <option key={dataset.value} value={dataset.value}>{dataset.label}</option>)}
        </select>
      </label>
      <label className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">
        {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        {busy ? 'Validating CSV…' : 'Choose CSV for preview'}
        <input aria-label="Choose MMTS CSV" type="file" accept=".csv,text/csv" disabled={busy} className="sr-only" onChange={(event) => { void handleFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
      </label>
    </div>
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}

    {preview && <div className="mt-5 border-t border-slate-200 pt-4" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2"><StatusIcon status={preview.status} /><p className="text-sm font-bold text-slate-900">{preview.fileName} · {preview.status === 'VALID' ? 'STRUCTURALLY VALID · UNVERIFIED' : preview.status.replace('_', ' ')}</p></div>
        {preview.rejectedReportCsv && <button type="button" onClick={downloadRejected} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Download className="h-4 w-4" />Download issue report</button>}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Count label="Rows read" value={preview.totalRows} />
        <Count label="Structurally valid" value={preview.validRows} />
        <Count label="Invalid" value={preview.invalidRows} />
        <Count label="Needs review" value={preview.needsReviewRows} />
      </dl>
      <p className="mt-3 break-all text-xs text-slate-500">CSV SHA-256 · {preview.contentSha256}</p>
      <p className="mt-1 text-xs text-slate-500">Source · {preview.provenance.sourceSystem ?? 'missing / mixed'} · snapshots · {preview.provenance.sourceSnapshotIds.join(', ') || 'not recorded'} · received · {preview.provenance.receivedAt}</p>
      {(preview.missingHeaders.length > 0 || preview.unexpectedHeaders.length > 0) && <p className="mt-2 text-xs text-amber-800">{preview.missingHeaders.length > 0 && `Missing headers: ${preview.missingHeaders.join(', ')}. `}{preview.unexpectedHeaders.length > 0 && `Unrecognized headers: ${preview.unexpectedHeaders.join(', ')}.`}</p>}
      <div className="mt-3 max-h-72 overflow-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[640px] text-left text-xs"><thead className="sticky top-0 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Identifier</th><th className="px-3 py-2">Validation findings</th></tr></thead><tbody className="divide-y divide-slate-100">
          {preview.rows.slice(0, 100).map((row) => <tr key={`${row.rowNumber}-${row.status}`}><td className="px-3 py-2">{row.rowNumber || 'File'}</td><td className="px-3 py-2 font-semibold">{row.status === 'VALID' ? 'VALID · UNVERIFIED' : row.status}</td><td className="px-3 py-2">{row.raw.source_station_id ?? row.raw.route_id ?? row.raw.trainset_id ?? row.raw.depot_id ?? row.raw.service_id ?? row.raw.event_id ?? row.raw.record_id ?? '—'}</td><td className="whitespace-normal px-3 py-2">{row.issues.length ? row.issues.map((item) => item.message).join(' · ') : 'No structural validation findings.'}</td></tr>)}
          {preview.rows.length === 0 && <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-500">No data rows found.</td></tr>}
        </tbody></table>
      </div>
      {preview.rows.length > 100 && <p className="mt-2 text-xs text-slate-500">Showing first 100 rows; the downloadable issue report includes every non-valid row.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-3 text-xs text-amber-900">
        <p className="min-w-0 flex-1">Declared source and verification values are not independently authenticated. Saving metadata does not persist rows or make this dataset available to planning.</p>
        <button type="button" onClick={() => void recordMetadata()} disabled={!canWrite || metadataBusy} className="min-h-9 shrink-0 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50">
          {metadataBusy ? 'Saving metadata…' : 'Save validation metadata'}
        </button>
      </div>
      {!canWrite && <p className="mt-2 text-xs text-slate-600">A trusted Firebase depot-write claim is required. Demo mode cannot save import metadata.</p>}
      {metadataMessage && <p role="status" className="mt-2 text-sm text-slate-700">{metadataMessage}</p>}
    </div>}
  </section>;
};

const Count: React.FC<{ label: string; value: number }> = ({ label, value }) => <div className="rounded-lg bg-slate-50 px-3 py-2"><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-0.5 text-lg font-bold text-slate-900">{value}</dd></div>;
const StatusIcon: React.FC<{ status: MmtsImportPreview['status'] }> = ({ status }) => status === 'VALID' ? <CheckCircle2 className="h-4 w-4 text-emerald-700" /> : <AlertTriangle className="h-4 w-4 text-amber-700" />;
