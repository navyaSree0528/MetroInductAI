import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSearch, LoaderCircle, Upload } from 'lucide-react';
import { previewMmtsCsv } from '../services/mmtsRailwayDataImport';
import { validateImportedMmtsTimetable } from '../services/railwaySchedule';
import type { MmtsDatasetKind, MmtsImportPreview, MmtsRouteSection, MmtsScheduledStop, MmtsStation } from '../types/mmtsRailwayData';

interface ScheduleTimetableImportPanelProps { className?: string }

/** Local multi-file reference validation for review. It intentionally has no persistence callback. */
export const ScheduleTimetableImportPanel: React.FC<ScheduleTimetableImportPanelProps> = ({ className }) => {
  const [stationPreview, setStationPreview] = useState<MmtsImportPreview | null>(null);
  const [routePreview, setRoutePreview] = useState<MmtsImportPreview | null>(null);
  const [servicePreview, setServicePreview] = useState<MmtsImportPreview | null>(null);
  const [busy, setBusy] = useState<MmtsDatasetKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stations = recordsOf(stationPreview, 'stations');
  const routes = recordsOf(routePreview, 'routes_sections');
  const services = recordsOf(servicePreview, 'services_timetable');
  const crossValidation = useMemo(() => {
    if (!stations.length || !routes.length || !services.length) return null;
    return validateImportedMmtsTimetable(services, routes, stations);
  }, [routes, services, stations]);
  const snapshotIds = [stationPreview?.provenance.sourceSnapshotIds[0], routePreview?.provenance.sourceSnapshotIds[0], servicePreview?.provenance.sourceSnapshotIds[0]].filter(Boolean);
  const allSourcesLoaded = Boolean(stationPreview && routePreview && servicePreview);
  const snapshotsMatch = !allSourcesLoaded || (snapshotIds.length === 3 && new Set(snapshotIds).size === 1);

  const importFile = async (kind: 'stations' | 'routes_sections' | 'services_timetable', file?: File) => {
    if (!file) return;
    setError(null);
    if (!file.name.toLowerCase().endsWith('.csv')) { setError('Choose a CSV file for timetable preview.'); return; }
    if (file.size > 25 * 1024 * 1024) { setError('CSV exceeds the 25 MB preview limit.'); return; }
    if (kind === 'routes_sections' && !stationPreview) { setError('Load the station reference CSV first.'); return; }
    if (kind === 'services_timetable' && (!stationPreview || !routePreview)) { setError('Load station and route reference CSVs first.'); return; }
    setBusy(kind);
    try {
      const csvText = await file.text();
      const stationIds = new Set(stations.map((station) => station.stationId));
      const routeIds = new Set(routes.flatMap((route) => [route.routeId, route.sectionId]));
      const sourceSnapshotId = kind === 'stations' ? undefined : stationPreview?.provenance.sourceSnapshotIds[0];
      const preview = await previewMmtsCsv(csvText, {
        datasetKind: kind,
        fileName: file.name,
        references: kind === 'stations' ? undefined : {
          sourceSnapshotId,
          ...(kind === 'routes_sections' ? { stationIds } : { stationIds, routeOrSectionIds: routeIds }),
        },
      });
      if (kind === 'stations') { setStationPreview(preview); setRoutePreview(null); setServicePreview(null); }
      else if (kind === 'routes_sections') { setRoutePreview(preview); setServicePreview(null); }
      else setServicePreview(preview);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not read or validate the timetable CSV.');
    } finally { setBusy(null); }
  };

  const routeOptions = [...new Set(services.map((service) => service.routeOrSectionId))];
  const directionOptions = [...new Set(services.map((service) => service.directionId))];
  const [routeFilter, setRouteFilter] = useState('ALL');
  const [directionFilter, setDirectionFilter] = useState('ALL');
  const [serviceFilter, setServiceFilter] = useState('');
  const [trainsetFilter, setTrainsetFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const visibleStops = services.filter((stop) =>
    (routeFilter === 'ALL' || stop.routeOrSectionId === routeFilter)
    && (directionFilter === 'ALL' || stop.directionId === directionFilter)
    && stop.serviceId.toLowerCase().includes(serviceFilter.toLowerCase())
    && (stop.trainsetId ?? '').toLowerCase().includes(trainsetFilter.toLowerCase())
    && (!dateFilter || stop.serviceDate === dateFilter));
  const serviceSummaries = [...new Map(services.map((stop) => [`${stop.serviceDate}|${stop.serviceId}|${stop.directionId}`, {
    id: `${stop.serviceDate}|${stop.serviceId}|${stop.directionId}`, serviceId: stop.serviceId, route: stop.routeOrSectionId, direction: stop.directionId,
    date: stop.serviceDate, stopCount: services.filter((item) => item.serviceDate === stop.serviceDate && item.serviceId === stop.serviceId && item.directionId === stop.directionId).length,
    trainsetId: stop.trainsetId,
  }])).values()];

  return <section className={className ?? 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6'} aria-labelledby="timetable-register-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700"><FileSearch className="h-5 w-5" /></span><div>
        <h2 id="timetable-register-title" className="text-xl font-bold text-slate-900">Timetable register &amp; import review</h2>
        <p className="mt-1 text-sm text-slate-600">Load station, route and service CSVs in order to check references and stop sequences.</p>
      </div></div>
      <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900">LOCAL PREVIEW · NOT PERSISTED</span>
    </div>

    <div className="mt-4 grid gap-3 md:grid-cols-3">
      <ImportButton label="1. Station reference CSV" preview={stationPreview} busy={busy === 'stations'} onChange={(file) => void importFile('stations', file)} />
      <ImportButton label="2. Route/section CSV" preview={routePreview} disabled={!stationPreview} busy={busy === 'routes_sections'} onChange={(file) => void importFile('routes_sections', file)} />
      <ImportButton label="3. Service stop CSV" preview={servicePreview} disabled={!routePreview} busy={busy === 'services_timetable'} onChange={(file) => void importFile('services_timetable', file)} />
    </div>
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {!snapshotsMatch && <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">The station, route and timetable files declare different snapshots. Cross-file references are not treated as verified.</p>}

    <div className="mt-4 grid gap-2 sm:grid-cols-3">
      <SourceSummary label="Stations" preview={stationPreview} count={stations.length} />
      <SourceSummary label="Route sections" preview={routePreview} count={routes.length} />
      <SourceSummary label="Service stops" preview={servicePreview} count={services.length} />
    </div>
    <div className="mt-2 space-y-2">
      <PreviewValidationDetails label="Station reference CSV" preview={stationPreview} />
      <PreviewValidationDetails label="Route/section CSV" preview={routePreview} />
      <PreviewValidationDetails label="Service stop CSV" preview={servicePreview} />
    </div>

    {servicePreview && <div className="mt-4 border-t border-slate-200 pt-4" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-bold text-slate-900">Service preview</h3><p className="text-sm text-slate-600">{serviceSummaries.length} service/date groups · {services.length} validated stop rows</p></div>
      {crossValidation && <p className={`mt-3 rounded-lg px-3 py-2 text-sm ${crossValidation.status === 'INVALID' ? 'bg-rose-50 text-rose-900' : 'bg-amber-50 text-amber-900'}`} role="status">
        Route/sequence checks: {crossValidation.status}. This preview cannot be used for operational planning; source verification, fleet eligibility and timetable recurrence remain separate checks.
      </p>}
      {crossValidation && <details className="mt-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
        <summary className="cursor-pointer font-semibold text-slate-800">
          Cross-file validation details · {crossValidation.issues.filter((item) => item.severity === 'BLOCKING').length} blocking · {crossValidation.issues.filter((item) => item.severity === 'ADVISORY').length} advisory
        </summary>
        <ul className="mt-2 space-y-1 text-slate-700">
          {crossValidation.issues.map((item, index) => <li key={`${item.code}-${item.serviceId ?? 'timetable'}-${index}`} className={item.severity === 'BLOCKING' ? 'text-rose-800' : 'text-amber-900'}>
            {item.message} <span className="font-mono text-xs">({item.code})</span>
          </li>)}
        </ul>
      </details>}
      {servicePreview.invalidRows > 0 && <p className="mt-2 text-sm text-rose-800">{servicePreview.invalidRows} imported rows are invalid. They remain excluded from typed service preview.</p>}
      {servicePreview.needsReviewRows > 0 && <p className="mt-2 text-sm text-amber-800">{servicePreview.needsReviewRows} rows require review, including unverified source/reference information.</p>}
      <div className="mt-3 grid gap-2 md:grid-cols-5">
        <select aria-label="Filter route" value={routeFilter} onChange={(event) => setRouteFilter(event.currentTarget.value)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"><option value="ALL">All routes</option>{routeOptions.map((routeId) => <option key={routeId} value={routeId}>{routeId}</option>)}</select>
        <select aria-label="Filter direction" value={directionFilter} onChange={(event) => setDirectionFilter(event.currentTarget.value)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"><option value="ALL">All directions</option>{directionOptions.map((direction) => <option key={direction} value={direction}>{direction}</option>)}</select>
        <input aria-label="Filter service" value={serviceFilter} onChange={(event) => setServiceFilter(event.currentTarget.value)} placeholder="Service ID" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm" />
        <input aria-label="Filter trainset" value={trainsetFilter} onChange={(event) => setTrainsetFilter(event.currentTarget.value)} placeholder="Trainset ID" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm" />
        <input aria-label="Filter service date" type="date" value={dateFilter} onChange={(event) => setDateFilter(event.currentTarget.value)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm" />
      </div>
      <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[880px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-600"><tr><th className="px-3 py-2">Service / date</th><th className="px-3 py-2">Route · direction</th><th className="px-3 py-2">Stop</th><th className="px-3 py-2">Arrival · local</th><th className="px-3 py-2">Departure · local</th><th className="px-3 py-2">Trainset</th><th className="px-3 py-2">Source status</th></tr></thead><tbody className="divide-y divide-slate-100">
          {visibleStops.map((stop) => <tr key={`${stop.serviceDate}-${stop.serviceId}-${stop.directionId}-${stop.stopSequence}`}><td className="px-3 py-2"><span className="font-semibold text-slate-900">{stop.serviceId}</span><span className="block text-xs text-slate-500">{stop.serviceDate} · seq {stop.stopSequence}</span></td><td className="px-3 py-2">{stop.routeOrSectionId}<span className="block text-xs text-slate-500">{stop.directionId}</span></td><td className="px-3 py-2 font-mono">{stop.stationId}</td><td className="px-3 py-2 tabular-nums">{stop.plannedArrivalLocal ?? '—'}</td><td className="px-3 py-2 tabular-nums">{stop.plannedDepartureLocal ?? '—'}</td><td className="px-3 py-2">{stop.trainsetId ?? 'Unassigned'}</td><td className="px-3 py-2">UNVERIFIED</td></tr>)}
          {visibleStops.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">No service rows match these filters or no rows passed row-level validation.</td></tr>}
        </tbody></table>
      </div>
      <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">The supplied 22-10-2021 PDF is historical evidence and is not directly ingested here. This panel accepts the project MMTS CSV schema. Timetable import remains separate from the active synthetic period-level induction plan.</p>
    </div>}
  </section>;
};

const ImportButton: React.FC<{ label: string; preview: MmtsImportPreview | null; disabled?: boolean; busy: boolean; onChange: (file?: File) => void }> = ({ label, preview, disabled = false, busy, onChange }) => <label className={`flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${disabled ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}>
  <span className="inline-flex min-w-0 items-center gap-2">{busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : preview?.status === 'VALID' ? <CheckCircle2 className="h-4 w-4 text-emerald-700" /> : preview ? <AlertTriangle className="h-4 w-4 text-amber-700" /> : <Upload className="h-4 w-4" />}<span className="truncate">{busy ? 'Validating…' : label}</span></span>
  <input aria-label={label} type="file" accept=".csv,text/csv" disabled={disabled || busy} className="sr-only" onChange={(event) => { onChange(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
</label>;

const SourceSummary: React.FC<{ label: string; preview: MmtsImportPreview | null; count: number }> = ({ label, preview, count }) => <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-0.5 font-bold text-slate-900">{preview ? `${count} typed records · ${preview.status}` : 'Not loaded'}</p>{preview && <p className="mt-0.5 break-all text-[11px] text-slate-500">{preview.fileName} · snapshot {preview.provenance.sourceSnapshotIds.join(', ') || 'missing'}</p>}</div>;

const PreviewValidationDetails: React.FC<{ label: string; preview: MmtsImportPreview | null }> = ({ label, preview }) => {
  if (!preview) return null;
  const rowIssues = preview.rows.flatMap((row) => row.issues.map((item) => ({ rowNumber: row.rowNumber, ...item })));
  if (preview.status === 'VALID' && rowIssues.length === 0 && preview.unexpectedHeaders.length === 0) return null;
  return <details className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
    <summary className="cursor-pointer font-semibold text-slate-800">{label} validation details · {preview.status}</summary>
    <ul className="mt-2 space-y-1 text-slate-700">
      {preview.missingHeaders.map((header) => <li key={`missing-${header}`} className="text-rose-800">Missing required column: <code>{header}</code>.</li>)}
      {preview.unexpectedHeaders.map((header) => <li key={`unexpected-${header}`}>Unexpected column: <code>{header}</code>.</li>)}
      {rowIssues.map((item, index) => <li key={`${item.rowNumber}-${item.code}-${index}`} className={item.severity === 'ERROR' ? 'text-rose-800' : 'text-amber-900'}>
        {item.rowNumber > 0 ? `Row ${item.rowNumber}: ` : ''}{item.message} <span className="font-mono text-xs">({item.code})</span>
      </li>)}
      {rowIssues.length === 0 && preview.missingHeaders.length === 0 && preview.unexpectedHeaders.length === 0 && <li>No row-level validation messages.</li>}
    </ul>
  </details>;
};

function recordsOf<K extends 'stations' | 'routes_sections' | 'services_timetable'>(preview: MmtsImportPreview | null, kind: K): Array<K extends 'stations' ? MmtsStation : K extends 'routes_sections' ? MmtsRouteSection : MmtsScheduledStop> {
  return (preview?.validatedRecords ?? []).flatMap((record) => record.kind === kind ? [record.value] : []) as Array<K extends 'stations' ? MmtsStation : K extends 'routes_sections' ? MmtsRouteSection : MmtsScheduledStop>;
}
