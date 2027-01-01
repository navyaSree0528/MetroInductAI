import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileSpreadsheet, LoaderCircle, MapPin, Upload } from 'lucide-react';
import type { HyderabadGtfsNetwork } from '../types/gtfs';
import type {
  HyderabadDemandColumnMapping,
  HyderabadDemandDeclaredOrigin,
  HyderabadDemandIngestionReport,
  HyderabadDemandLicenseStatus,
  HyderabadDemandMeasurementType,
  HyderabadStationMappingEntry,
} from '../types/hyderabadDemand';
import { classifyHyderabadDeclaredOrigin, ingestHyderabadPassengerDemandCsv } from '../services/hyderabadDemandIngestion';
import { clearHyderabadDemandReport, publishHyderabadDemandReport } from '../services/hyderabadDemandSession';
import { parseCsvTable } from '../services/historicalDemandPipeline';
import { HYDERABAD_GTFS_SNAPSHOT_REFERENCE, loadHyderabadMetroNetwork } from '../services/hyderabadMetroGtfsSource';

const panel = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const selectClass = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100';
const inputClass = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100';

const mappingFields: Array<{ key: keyof HyderabadDemandColumnMapping; label: string; required: boolean }> = [
  { key: 'timestamp', label: 'Timestamp', required: false },
  { key: 'date', label: 'Date', required: false },
  { key: 'hour', label: 'Hour', required: false },
  { key: 'passengerCount', label: 'Passenger count', required: true },
  { key: 'measurementType', label: 'Measurement type (optional)', required: false },
  { key: 'recordId', label: 'Record ID', required: false },
  { key: 'stationId', label: 'Station ID', required: false },
  { key: 'originStationId', label: 'OD origin ID', required: false },
  { key: 'destinationStationId', label: 'OD destination ID', required: false },
  { key: 'routeId', label: 'Route ID', required: false },
  { key: 'fromStationId', label: 'Segment from station ID', required: false },
  { key: 'toStationId', label: 'Segment to station ID', required: false },
];

function SelectField({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-700">{label}</span><select className={selectClass} value={value} onChange={(event) => onChange(event.target.value)}><option value="">Select column</option>{options.map((option, index) => <option key={`${option}-${index}`} value={option}>{option || '(blank header)'}</option>)}</select></label>;
}

export const HyderabadDemandIngestionWorkspace: React.FC = () => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [network, setNetwork] = useState<HyderabadGtfsNetwork | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [networkLoading, setNetworkLoading] = useState(true);
  const [fileName, setFileName] = useState('');
  const [csvText, setCsvText] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<HyderabadDemandColumnMapping>({ passengerCount: '' });
  const [measurementType, setMeasurementType] = useState<HyderabadDemandMeasurementType>('STATION_ENTRIES');
  const [origin, setOrigin] = useState<HyderabadDemandDeclaredOrigin>('UNKNOWN');
  const [licenseStatus, setLicenseStatus] = useState<HyderabadDemandLicenseStatus>('NOT_PROVIDED');
  const [manualMappings, setManualMappings] = useState<Record<string, string>>({});
  const [report, setReport] = useState<HyderabadDemandIngestionReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    let active = true;
    void loadHyderabadMetroNetwork().then((result) => {
      if (!active) return;
      setNetwork(result);
      setNetworkLoading(false);
    }).catch((reason: unknown) => {
      if (!active) return;
      setNetworkError(reason instanceof Error ? reason.message : 'Hyderabad GTFS network could not be loaded.');
      setNetworkLoading(false);
    });
    return () => { active = false; };
  }, []);

  const stationColumns = useMemo(() => {
    if (measurementType === 'OD_JOURNEYS') return [mapping.originStationId, mapping.destinationStationId].filter((value): value is string => Boolean(value));
    if (measurementType === 'ROUTE_SEGMENT_PASSENGERS') return [mapping.fromStationId, mapping.toStationId].filter((value): value is string => Boolean(value));
    return [mapping.stationId].filter((value): value is string => Boolean(value));
  }, [mapping, measurementType]);

  const sourceIdentifiers = useMemo(() => {
    if (!csvText || !stationColumns.length) return [];
    try {
      const table = parseCsvTable(csvText);
      const indices = stationColumns.map((column) => table.headers.indexOf(column)).filter((index) => index >= 0);
      return [...new Set(table.rows.flatMap((row) => indices.map((index) => row[index]?.trim() ?? '').filter(Boolean)))].sort();
    } catch { return []; }
  }, [csvText, stationColumns]);

  const knownIdentifiers = useMemo(() => {
    const values = new Set<string>();
    network?.parentStations.forEach((station) => values.add(station.stationId));
    network?.platformStops.forEach((platform) => values.add(platform.stopId));
    return values;
  }, [network]);

  const mappings = useMemo<HyderabadStationMappingEntry[]>(() => Object.entries(manualMappings)
    .filter(([, stationId]) => stationId)
    .map(([sourceStationId, canonicalStationId]) => ({ sourceStationId, canonicalStationId, mappingMethod: 'USER_CONFIRMED', sourceReference: 'Selected by user in local mapping review.' })), [manualMappings]);

  const invalidateCurrentReport = () => {
    setReport(null);
    clearHyderabadDemandReport(measurementType);
  };

  const chooseFile = async (file?: File) => {
    if (!file) return;
    invalidateCurrentReport();
    setError(null);
    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
      setError('Choose a CSV file. No data has been imported.');
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      const table = parseCsvTable(text);
      if (!table.headers.length) throw new Error('The CSV does not contain a readable header row.');
      setFileName(file.name);
      setCsvText(text);
      setHeaders(table.headers);
      setMapping({ passengerCount: table.headers.find((header) => /passenger|ridership|count|entries|exits/i.test(header)) ?? '' });
      setManualMappings({});
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'CSV could not be read.');
      setFileName(''); setCsvText(''); setHeaders([]);
    } finally { setReading(false); }
  };

  const validate = (form: HTMLFormElement) => {
    if (!network) { setError('The validated Hyderabad GTFS network is unavailable.'); return; }
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const metadata = {
      datasetName: text('datasetName'),
      provider: text('provider'),
      sourceReference: text('sourceReference'),
      sourceFilename: fileName,
      collectionStart: text('collectionStart'),
      collectionEnd: text('collectionEnd'),
      measurementDefinition: text('measurementDefinition'),
      geographicCoverage: text('geographicCoverage'),
      granularityMinutes: Number(text('granularityMinutes')),
      licenseStatus,
      licenseReference: text('licenseReference'),
      declaredOrigin: origin,
    };
    try {
      const nextReport = ingestHyderabadPassengerDemandCsv({ csvText, metadata, measurementType, columnMapping: mapping, stationMappings: mappings, network, networkSnapshotReference: HYDERABAD_GTFS_SNAPSHOT_REFERENCE });
      setReport(nextReport);
      publishHyderabadDemandReport(nextReport);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Dataset validation failed.');
    }
  };

  const mappingNeedsReview = sourceIdentifiers.filter((sourceId) => !knownIdentifiers.has(sourceId) && !manualMappings[sourceId]);
  const visibleFields = mappingFields.filter(({ key }) => {
    if (['timestamp', 'date', 'hour', 'passengerCount', 'measurementType', 'recordId'].includes(key)) return true;
    if (key === 'stationId') return ['STATION_ENTRIES', 'STATION_EXITS', 'STATION_PASSENGER_COUNT'].includes(measurementType);
    if (key === 'originStationId' || key === 'destinationStationId') return measurementType === 'OD_JOURNEYS';
    if (key === 'routeId') return measurementType === 'ROUTE_SEGMENT_PASSENGERS' || ['STATION_ENTRIES', 'STATION_EXITS', 'STATION_PASSENGER_COUNT'].includes(measurementType);
    return measurementType === 'ROUTE_SEGMENT_PASSENGERS';
  });

  return <section className={panel} aria-labelledby="hyderabad-demand-title">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.13em] text-blue-700">HMRL · separate Hyderabad Metro Rail network</p><h2 id="hyderabad-demand-title" className="mt-1 text-xl font-bold text-slate-900">HMRL Reference Data Ingestion</h2><p className="mt-1 text-sm text-slate-600">Local CSV review against HMRL GTFS station and route identifiers. This workspace is not an MMTS data source.</p></div><span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900">No verified MMTS passenger dataset bundled</span></div>
    <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/70 px-4 py-3 text-sm text-blue-950">This import maps only to the HMRL GTFS network. HMRL stations are not MMTS stations; no cross-system mapping is applied. Station entries/exits, OD journeys and segment counts stay distinct and do not represent onboard occupancy. Imported claims remain unverified.</div>
    {networkLoading && <p role="status" className="mt-4 flex items-center gap-2 text-sm text-slate-600"><LoaderCircle className="h-4 w-4 animate-spin" />Loading GTFS mapping reference…</p>}
    {networkError && <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">Station mapping unavailable: {networkError}</p>}
    {!networkLoading && network && <form className="mt-5 space-y-5" onSubmit={(event) => { event.preventDefault(); validate(event.currentTarget); }}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><label className="block"><span className="mb-1 block text-xs font-semibold text-slate-700">Measurement type</span><select className={selectClass} value={measurementType} onChange={(event) => { setMeasurementType(event.target.value as HyderabadDemandMeasurementType); invalidateCurrentReport(); }}><option value="STATION_ENTRIES">Station entries / boardings</option><option value="STATION_EXITS">Station exits / alightings</option><option value="STATION_PASSENGER_COUNT">Station passenger count (definition required)</option><option value="OD_JOURNEYS">OD passenger journeys</option><option value="ROUTE_SEGMENT_PASSENGERS">Route-segment passenger measurement</option></select></label><label className="block"><span className="mb-1 block text-xs font-semibold text-slate-700">Declared source class</span><select className={selectClass} value={origin} onChange={(event) => setOrigin(event.target.value as HyderabadDemandDeclaredOrigin)}><option value="UNKNOWN">Unknown / unverified</option><option value="HYDERABAD_METRO_PROVIDER">Hyderabad Metro provider (declared)</option><option value="EXTERNAL_PROXY">External proxy dataset</option><option value="SYNTHETIC_DEMONSTRATION">Synthetic demonstration</option></select></label><label className="block"><span className="mb-1 block text-xs font-semibold text-slate-700">Reuse/license status</span><select className={selectClass} value={licenseStatus} onChange={(event) => setLicenseStatus(event.target.value as HyderabadDemandLicenseStatus)}><option value="NOT_PROVIDED">Not provided</option><option value="UNKNOWN">Unknown</option><option value="DOCUMENTED">Documentation supplied</option><option value="RESTRICTED">Restricted / permission required</option></select></label><div className="flex items-end"><button type="button" onClick={() => inputRef.current?.click()} disabled={reading} className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"><Upload className="h-4 w-4" />{reading ? 'Reading CSV…' : fileName || 'Choose CSV'}</button><input ref={inputRef} className="hidden" type="file" accept=".csv,text/csv" onChange={(event) => void chooseFile(event.target.files?.[0])} /></div></div>
      {headers.length > 0 && <>
        <div className="rounded-xl border border-slate-200 p-4"><div className="mb-3 flex items-center gap-2"><FileSpreadsheet className="h-4 w-4 text-blue-700" /><h3 className="text-sm font-bold text-slate-900">Column mapping</h3></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{visibleFields.map(({ key, label }) => <SelectField key={key} label={label} value={mapping[key] ?? ''} options={headers} onChange={(value) => { setMapping((current) => ({ ...current, [key]: value || undefined })); invalidateCurrentReport(); }} />)}</div><p className="mt-3 text-xs text-slate-500">Timezone-free timestamps and date/hour pairs are interpreted as {`Asia/Kolkata`}; timestamps with an explicit offset are normalized to UTC.</p></div>
        {sourceIdentifiers.length > 0 && <div className="rounded-xl border border-slate-200 p-4"><div className="mb-3 flex items-center gap-2"><MapPin className="h-4 w-4 text-blue-700" /><h3 className="text-sm font-bold text-slate-900">Station mapping review</h3><span className="text-xs text-slate-500">Exact IDs only; names are never used to map.</span></div><div className="max-h-64 overflow-auto rounded-lg border border-slate-100"><table className="w-full min-w-[560px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Source ID</th><th className="px-3 py-2">Mapping</th><th className="px-3 py-2">Canonical GTFS parent station</th></tr></thead><tbody className="divide-y divide-slate-100">{sourceIdentifiers.map((sourceId) => { const platform = network.platformStops.find((item) => item.stopId === sourceId); const exact = network.parentStations.find((item) => item.stationId === sourceId); const mapped = manualMappings[sourceId] ?? exact?.stationId ?? platform?.parentStationId ?? ''; return <tr key={sourceId}><td className="px-3 py-2 font-mono">{sourceId}</td><td className="px-3 py-2 text-slate-600">{manualMappings[sourceId] ? 'User selected' : exact ? 'Exact parent ID' : platform ? 'Platform parent ID' : 'Needs mapping'}</td><td className="px-3 py-2"><select aria-label={`Map ${sourceId} to station`} className={selectClass} value={mapped} onChange={(event) => { setManualMappings((current) => ({ ...current, [sourceId]: event.target.value })); invalidateCurrentReport(); }}><option value="">No mapping</option>{network.parentStations.map((station) => <option key={station.stationId} value={station.stationId}>{station.name} · {station.stationId}</option>)}</select></td></tr>; })}</tbody></table></div>{mappingNeedsReview.length > 0 && <p className="mt-2 text-xs text-amber-800">{mappingNeedsReview.length} source identifier(s) need an explicit mapping or will be rejected.</p>}</div>}
      </>}

      <div className="rounded-xl border border-slate-200 p-4"><h3 className="mb-3 text-sm font-bold text-slate-900">Dataset provenance</h3><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><label><span className="mb-1 block text-xs font-semibold text-slate-700">Dataset name</span><input name="datasetName" className={inputClass} /></label><label><span className="mb-1 block text-xs font-semibold text-slate-700">Publisher / provider</span><input name="provider" className={inputClass} /></label><label><span className="mb-1 block text-xs font-semibold text-slate-700">Original source reference</span><input name="sourceReference" className={inputClass} placeholder="URL, document ID or delivery reference" /></label><label><span className="mb-1 block text-xs font-semibold text-slate-700">Collection start</span><input name="collectionStart" type="date" className={inputClass} /></label><label><span className="mb-1 block text-xs font-semibold text-slate-700">Collection end</span><input name="collectionEnd" type="date" className={inputClass} /></label><label><span className="mb-1 block text-xs font-semibold text-slate-700">Granularity (minutes)</span><input name="granularityMinutes" type="number" min="1" max="1440" defaultValue="60" className={inputClass} /></label><label><span className="mb-1 block text-xs font-semibold text-slate-700">License / permission reference</span><input name="licenseReference" className={inputClass} /></label><label className="sm:col-span-2"><span className="mb-1 block text-xs font-semibold text-slate-700">Measurement definition</span><input name="measurementDefinition" className={inputClass} placeholder="What this passenger count measures" /></label><label className="sm:col-span-2 lg:col-span-3"><span className="mb-1 block text-xs font-semibold text-slate-700">Geographic coverage</span><input name="geographicCoverage" className={inputClass} placeholder="Coverage stated by the source" /></label></div><p className="mt-3 text-xs text-slate-500">Metadata is user supplied. The importer marks every source unverified and does not establish reuse rights or HMRL provenance.</p></div>

      {fileName && <button type="submit" disabled={!csvText || !headers.length} className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">Validate and review locally</button>}
    </form>}
    {error && <p role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
    {report && <div className="mt-5 space-y-4" aria-live="polite"><div className={`rounded-xl border px-4 py-3 ${report.qualityStatus === 'INVALID' ? 'border-rose-200 bg-rose-50 text-rose-900' : report.qualityStatus === 'NEEDS_REVIEW' ? 'border-amber-200 bg-amber-50 text-amber-950' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}><div className="flex items-center gap-2 font-bold">{report.qualityStatus === 'VALID' ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}Import quality: {report.qualityStatus.replaceAll('_', ' ')}</div><p className="mt-1 text-xs">{report.metadata.declaredOrigin.replaceAll('_', ' ')} · source verification {report.metadata.sourceVerificationStatus} · data held in this browser session only</p></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{[['Rows read', report.totalRowsRead], ['Accepted', report.acceptedRows], ['Rejected', report.rejectedRows], ['Duplicates', report.duplicateRows], ['Unknown station rows', report.unknownStationRows]].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs font-medium text-slate-600">{label}</p><p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{Number(value).toLocaleString()}</p></div>)}</div>
      <div className="rounded-xl border border-slate-200 p-4"><h3 className="text-sm font-bold text-slate-900">Ingestion report · {report.metadata.datasetName || report.metadata.sourceFilename}</h3><p className="mt-1 text-xs text-slate-600">{report.metadata.collectionStart || 'Unknown start'} – {report.metadata.collectionEnd || 'unknown end'} · {report.metadata.operatingTimezone} · {measurementType.replaceAll('_', ' ').toLowerCase()}</p><p className="mt-1 text-xs text-slate-600">{classifyHyderabadDeclaredOrigin(report.metadata.declaredOrigin)} · {report.missingIntervalCount.toLocaleString()} missing intervals between observed series endpoints; absent observations remain unknown.</p>
        <dl className="mt-3 grid gap-2 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-2 lg:grid-cols-3"><div><dt className="text-slate-500">Provider</dt><dd className="font-medium text-slate-800">{report.metadata.provider || 'Not supplied'}</dd></div><div><dt className="text-slate-500">Source reference</dt><dd className="break-all font-medium text-slate-800">{report.metadata.sourceReference || 'Not supplied'}</dd></div><div><dt className="text-slate-500">License</dt><dd className="font-medium text-slate-800">{report.metadata.licenseStatus} · {report.metadata.licenseReference || 'No reference supplied'}</dd></div><div><dt className="text-slate-500">Measurement definition</dt><dd className="font-medium text-slate-800">{report.metadata.measurementDefinition || 'Not supplied'}</dd></div><div><dt className="text-slate-500">Geographic coverage</dt><dd className="font-medium text-slate-800">{report.metadata.geographicCoverage || 'Not supplied'}</dd></div><div><dt className="text-slate-500">Imported at · dataset ID</dt><dd className="break-all font-mono text-slate-700">{report.metadata.importedAt} · {report.metadata.datasetId}</dd></div></dl>
        {report.stationMappings.length > 0 && <details className="mt-3"><summary className="cursor-pointer text-xs font-semibold text-slate-700">Auditable station mappings ({report.stationMappings.length})</summary><div className="mt-2 max-h-40 overflow-auto text-xs">{report.stationMappings.map((entry) => <p key={`${entry.sourceStationId}-${entry.canonicalStationId}`} className="border-b border-slate-100 py-1 font-mono">{entry.sourceStationId} → {entry.canonicalStationId} · {entry.mappingMethod}</p>)}</div></details>}
        {report.acceptedRecords.length > 0 && <div className="mt-3 max-h-72 overflow-auto rounded-lg border border-slate-100"><table className="w-full min-w-[700px] text-left text-xs"><thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="px-3 py-2">UTC timestamp</th><th className="px-3 py-2">Measure / station or segment</th><th className="px-3 py-2">Count</th><th className="px-3 py-2">Source row</th></tr></thead><tbody className="divide-y divide-slate-100">{report.acceptedRecords.slice(0, 100).map((record) => <tr key={`${record.recordId}-${record.sourceRow}`}><td className="px-3 py-2 font-mono">{record.timestampUtc}</td><td className="px-3 py-2">{record.measurementType === 'OD_JOURNEYS' ? `${record.originStationId} → ${record.destinationStationId}` : record.measurementType === 'ROUTE_SEGMENT_PASSENGERS' ? `${record.routeId}: ${record.fromStationId} → ${record.toStationId}` : `${record.stationId ?? '—'}${record.routeId ? ` · ${record.routeId}` : ''}`}</td><td className="px-3 py-2 tabular-nums">{record.passengerCount.toLocaleString()}</td><td className="px-3 py-2 tabular-nums">{record.sourceRow}</td></tr>)}</tbody></table>{report.acceptedRecords.length > 100 && <p className="px-3 py-2 text-xs text-slate-500">Showing 100 of {report.acceptedRecords.length.toLocaleString()} accepted records.</p>}</div>}
      </div>
      {(report.warnings.length > 0 || report.validationErrors.length > 0) && <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4"><h3 className="text-sm font-bold text-amber-950">Warnings and validation issues</h3><ul className="mt-2 space-y-1 text-xs text-amber-900">{report.validationErrors.map((message) => <li key={message}>• {message}</li>)}{report.warnings.map((message, index) => <li key={`${message}-${index}`}>• {message}</li>)}</ul>{report.rejectedRecords.length > 0 && <details className="mt-3"><summary className="cursor-pointer text-xs font-semibold text-amber-950">Rejected rows ({report.rejectedRecords.length})</summary><ul className="mt-2 max-h-48 space-y-1 overflow-auto text-xs">{report.rejectedRecords.slice(0, 100).map((row, index) => <li key={`${row.sourceRow}-${index}`}>Row {row.sourceRow} · {row.code} — {row.message}</li>)}</ul></details>}</div>}
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"><b>HMRL network reference only.</b> Imported counts are unverified user-declared data, remain in this browser session, and cannot be used as Hyderabad MMTS observations or MMTS XGBoost inputs. No validated HMRL-to-MMTS station crosswalk is configured.</div>
      </div>}
  </section>;
};

