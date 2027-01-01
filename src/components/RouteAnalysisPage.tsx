import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarDays,
  GitBranch,
  Map,
  Network,
  Route,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import type { GtfsValidationReport, HyderabadGtfsNetwork } from '../types/gtfs';
import type { MetroNetworkGraph } from '../types/metroNetwork';
import type { HyderabadDemandIngestionReport, HyderabadOdAggregationUnit } from '../types/hyderabadDemand';
import { buildHyderabadMetroNetworkModel } from '../services/hyderabadMetroNetworkModel';
import { aggregateHyderabadOdDemand, hyderabadLocalDateBoundaryUtc, summarizeHyderabadOdDestinations, summarizeHyderabadOdOrigins, summarizeHyderabadOdPairs, summarizeHyderabadOdQuality } from '../services/hyderabadOdDemandProcessing';
import { aggregateHyderabadCorridorDemand, aggregateHyderabadStationDemand, compareHyderabadStationEntriesAndExits } from '../services/hyderabadDemandAggregation';
import { aggregateHyderabadDirectedSegmentFlows, discoverHyderabadOdRouteCandidates, summarizeDirectionCandidates } from '../services/hyderabadDirectionSegmentAnalysis';
import { getHyderabadDemandReports, subscribeHyderabadDemandReport } from '../services/hyderabadDemandSession';
import { HYDERABAD_GTFS_SNAPSHOT_REFERENCE, loadHyderabadMetroNetwork } from '../services/hyderabadMetroGtfsSource';

const panelClass = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const unavailableClass = 'inline-flex shrink-0 items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600';

const unavailableSections: Array<{ title: string; icon: LucideIcon; description: string }> = [
  { title: 'Passenger Route Loads', icon: Route, description: 'Route-specific passenger journeys or a validated OD-to-route assignment are required.' },
];

function nextLocalDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

function OdDemandAnalysis({ report, stationNames }: { report: HyderabadDemandIngestionReport | null; stationNames: Map<string, string> }) {
  const [unit, setUnit] = useState<HyderabadOdAggregationUnit>('HOURLY');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  useEffect(() => {
    if (!report || report.metadata.measurementType !== 'OD_JOURNEYS') { setStartDate(''); setEndDate(''); return; }
    setStartDate(report.metadata.collectionStart);
    setEndDate(report.metadata.collectionEnd);
  }, [report?.metadata.datasetId, report?.metadata.measurementType, report?.metadata.collectionStart, report?.metadata.collectionEnd]);

  const summary = useMemo(() => report?.metadata.measurementType === 'OD_JOURNEYS' ? summarizeHyderabadOdQuality(report) : null, [report]);
  const matrixResult = useMemo(() => {
    if (!report || report.metadata.measurementType !== 'OD_JOURNEYS' || report.qualityStatus === 'INVALID' || !startDate || !endDate) return { matrix: null, error: null };
    try {
      const matrix = aggregateHyderabadOdDemand(report, {
        unit,
        windowStartUtc: hyderabadLocalDateBoundaryUtc(startDate),
        windowEndUtc: hyderabadLocalDateBoundaryUtc(nextLocalDate(endDate)),
      });
      return { matrix, error: null };
    } catch (error) {
      return { matrix: null, error: error instanceof Error ? error.message : 'OD aggregation is unavailable.' };
    }
  }, [report, unit, startDate, endDate]);

  const originTotals = useMemo(() => matrixResult.matrix ? summarizeHyderabadOdOrigins(matrixResult.matrix) : [], [matrixResult.matrix]);
  const destinationTotals = useMemo(() => matrixResult.matrix ? summarizeHyderabadOdDestinations(matrixResult.matrix) : [], [matrixResult.matrix]);
  const topPairs = useMemo(() => matrixResult.matrix ? summarizeHyderabadOdPairs(matrixResult.matrix).slice(0, 10) : [], [matrixResult.matrix]);

  return <section className={panelClass} aria-labelledby="od-demand-title">
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><ArrowLeftRight className="h-5 w-5 text-blue-700" /><h3 id="od-demand-title" className="text-lg font-bold text-slate-900">Origin-Destination Demand</h3></div><span className={unavailableClass}>OD journeys only</span></div>
    {!report ? <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-sm text-slate-600">No Hyderabad demand import is available in this browser session. Import an OD journey CSV in Demand Forecast; no station-entry or proxy data is substituted.</p>
      : report.metadata.measurementType !== 'OD_JOURNEYS' ? <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-sm text-slate-600">The current session import is {report.metadata.measurementType.replaceAll('_', ' ').toLowerCase()}. OD analysis requires origin and destination journey records.</p>
        : <>
          {summary && <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-600">Accepted OD rows</p><p className="mt-1 text-xl font-bold tabular-nums">{summary.validRecords.toLocaleString()}</p></div><div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-600">Rejected rows</p><p className="mt-1 text-xl font-bold tabular-nums">{summary.invalidRecords.toLocaleString()}</p></div><div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-600">Unique OD pairs</p><p className="mt-1 text-xl font-bold tabular-nums">{summary.uniqueOdPairs.toLocaleString()}</p></div><div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-600">Observed pair interval coverage</p><p className="mt-1 text-xl font-bold tabular-nums">{summary.observedCoveragePercent === null ? '—' : `${summary.observedCoveragePercent}%`}</p></div></div>}
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">{report.metadata.declaredOrigin.replaceAll('_', ' ')} · source {report.metadata.sourceVerificationStatus} · quality {report.qualityStatus.replaceAll('_', ' ')} · dataset {report.metadata.datasetName || report.metadata.sourceFilename} · GTFS {report.metadata.networkSnapshotReference ?? 'reference unavailable'}. Counts are observed OD journeys, not train occupancy or route loads.</div>
          {summary && <p className="mt-2 text-xs text-slate-600">{summary.recordsRequiringReview.toLocaleString()} accepted rows require row review · {summary.duplicateRecords.toLocaleString()} duplicate observations · {summary.unknownStationReferences.toLocaleString()} unknown station source rows · coverage is measured only between each observed pair’s first and last timestamps.</p>}
          {report.qualityStatus === 'INVALID' && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">OD matrix blocked because this dataset has invalid rows. Review the rejected-row report in Demand Forecast.</p>}
          {report.qualityStatus !== 'INVALID' && <>
            <div className="mt-4 flex flex-wrap items-end gap-3"><label className="text-xs font-semibold text-slate-700">From (Hyderabad local)<input type="date" className="mt-1 block rounded-lg border border-slate-200 px-3 py-2 text-sm" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label><label className="text-xs font-semibold text-slate-700">Through (inclusive)<input type="date" className="mt-1 block rounded-lg border border-slate-200 px-3 py-2 text-sm" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label><label className="text-xs font-semibold text-slate-700">Aggregation<select className="mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" value={unit} onChange={(event) => setUnit(event.target.value as HyderabadOdAggregationUnit)}><option value="HOURLY">Hourly OD</option><option value="DAILY">Daily OD</option></select></label></div>
            {matrixResult.error && <p role="alert" className="mt-3 text-sm text-rose-800">{matrixResult.error}</p>}
            {matrixResult.matrix && <>
              <p className="mt-3 text-xs text-slate-500">Sparse matrix · only observed pairs appear. An absent origin-destination pair means unknown/unobserved, not zero demand. Time buckets use Asia/Kolkata.</p>
              {matrixResult.matrix.cells.length === 0 ? <p className="mt-3 rounded-lg bg-slate-50 px-3 py-4 text-sm text-slate-600">No accepted OD records fall in this selected period.</p> : <>
                <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-slate-100 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2">Origin</th><th className="px-3 py-2">Destination</th><th className="px-3 py-2">Period start (UTC)</th><th className="px-3 py-2">Observed journeys</th><th className="px-3 py-2">Rows / explicit zero rows</th></tr></thead><tbody className="divide-y divide-slate-100">{matrixResult.matrix.cells.map((cell, index) => <tr key={`${cell.originStationId}-${cell.destinationStationId}-${cell.periodStartUtc}-${index}`}><td className="px-3 py-2 font-medium">{stationNames.get(cell.originStationId) ?? cell.originStationId}<span className="block font-mono text-xs text-slate-500">{cell.originStationId}</span></td><td className="px-3 py-2 font-medium">{stationNames.get(cell.destinationStationId) ?? cell.destinationStationId}<span className="block font-mono text-xs text-slate-500">{cell.destinationStationId}</span></td><td className="px-3 py-2 font-mono text-xs">{cell.periodStartUtc}</td><td className="px-3 py-2 tabular-nums">{cell.passengerJourneyCount.toLocaleString()}</td><td className="px-3 py-2 tabular-nums">{cell.sourceRecordCount} / {cell.explicitZeroObservationCount}</td></tr>)}</tbody></table></div>
                <div className="mt-4 grid gap-4 lg:grid-cols-3"><div className="rounded-xl border border-slate-200 p-4"><h4 className="text-sm font-bold text-slate-900">Top observed OD pairs</h4><ol className="mt-2 space-y-1 text-xs text-slate-700">{topPairs.map((cell) => <li key={`${cell.originStationId}-${cell.destinationStationId}`}>{stationNames.get(cell.originStationId) ?? cell.originStationId} → {stationNames.get(cell.destinationStationId) ?? cell.destinationStationId}: <b>{cell.passengerJourneyCount.toLocaleString()}</b></li>)}</ol></div><div className="rounded-xl border border-slate-200 p-4"><h4 className="text-sm font-bold text-slate-900">Origin-wise observed demand</h4><ol className="mt-2 space-y-1 text-xs text-slate-700">{originTotals.slice(0, 10).map(({ stationId, passengerJourneyCount }) => <li key={stationId}>{stationNames.get(stationId) ?? stationId}: <b>{passengerJourneyCount.toLocaleString()}</b></li>)}</ol></div><div className="rounded-xl border border-slate-200 p-4"><h4 className="text-sm font-bold text-slate-900">Destination-wise observed demand</h4><ol className="mt-2 space-y-1 text-xs text-slate-700">{destinationTotals.slice(0, 10).map(({ stationId, passengerJourneyCount }) => <li key={stationId}>{stationNames.get(stationId) ?? stationId}: <b>{passengerJourneyCount.toLocaleString()}</b></li>)}</ol></div></div>
              </>}
            </>}
          </>}
        </>}
  </section>;
}

function StationCorridorDemandAnalysis({ reports, network }: { reports: HyderabadDemandIngestionReport[]; network: MetroNetworkGraph }) {
  const latest = reports.at(-1) ?? null;
  const [selectedDatasetId, setSelectedDatasetId] = useState(latest?.metadata.datasetId ?? '');
  const [unit, setUnit] = useState<HyderabadOdAggregationUnit>('DAILY');
  const [startDate, setStartDate] = useState(latest?.metadata.collectionStart ?? '');
  const [endDate, setEndDate] = useState(latest?.metadata.collectionEnd ?? '');
  useEffect(() => {
    if (!reports.some((report) => report.metadata.datasetId === selectedDatasetId)) setSelectedDatasetId(latest?.metadata.datasetId ?? '');
  }, [reports, latest?.metadata.datasetId, selectedDatasetId]);
  const report = reports.find((candidate) => candidate.metadata.datasetId === selectedDatasetId) ?? latest;
  useEffect(() => {
    if (report) { setStartDate(report.metadata.collectionStart); setEndDate(report.metadata.collectionEnd); }
  }, [report?.metadata.datasetId]);
  const request = useMemo(() => {
    if (!startDate || !endDate) return null;
    try {
      const windowStartUtc = hyderabadLocalDateBoundaryUtc(startDate);
      const windowEndUtc = hyderabadLocalDateBoundaryUtc(nextLocalDate(endDate));
      return { unit, windowStartUtc, windowEndUtc };
    } catch { return null; }
  }, [unit, startDate, endDate]);
  const stationResult = useMemo(() => {
    if (!report || !request || report.metadata.measurementType === 'ROUTE_SEGMENT_PASSENGERS') return null;
    try { return aggregateHyderabadStationDemand(report, network, request); } catch { return null; }
  }, [report, network, request]);
  const corridorResult = useMemo(() => {
    if (!report || !request) return null;
    try { return aggregateHyderabadCorridorDemand(report, network, request); } catch { return null; }
  }, [report, network, request]);
  const entryReport = reports.find((item) => item.metadata.measurementType === 'STATION_ENTRIES');
  const exitReport = reports.find((item) => item.metadata.measurementType === 'STATION_EXITS');
  const comparison = useMemo(() => {
    if (!entryReport || !exitReport || !request) return [];
    try { return compareHyderabadStationEntriesAndExits(entryReport, exitReport, request); } catch { return []; }
  }, [entryReport, exitReport, request]);
  const stationName = (stationId: string) => network.stations.find((station) => station.stationId === stationId)?.name ?? stationId;

  return <section className={panelClass} aria-labelledby="station-corridor-demand-title">
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><Map className="h-5 w-5 text-blue-700" /><h3 id="station-corridor-demand-title" className="text-lg font-bold text-slate-900">Station and Corridor Demand</h3></div><span className={unavailableClass}>Observed measures only</span></div>
    {reports.length === 0 ? <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-sm text-slate-600">No demand import is available in this browser session. Upload validated station, OD, or route-segment observations in Demand Forecast.</p> : <>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs font-semibold text-slate-700">Dataset / measure<select className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" value={report?.metadata.datasetId ?? ''} onChange={(event) => setSelectedDatasetId(event.target.value)}>{reports.map((item) => <option key={item.metadata.datasetId} value={item.metadata.datasetId}>{item.metadata.measurementType.replaceAll('_', ' ')} · {item.metadata.datasetName || item.metadata.sourceFilename}</option>)}</select></label>
        <label className="text-xs font-semibold text-slate-700">From (local)<input type="date" className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label>
        <label className="text-xs font-semibold text-slate-700">Through (inclusive)<input type="date" className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label>
        <label className="text-xs font-semibold text-slate-700">Aggregation<select className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" value={unit} onChange={(event) => setUnit(event.target.value as HyderabadOdAggregationUnit)}><option value="HOURLY">Hourly</option><option value="DAILY">Daily</option><option value="CUSTOM_WINDOW">Whole selected window</option></select></label>
      </div>
      {report && <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">{report.metadata.measurementType.replaceAll('_', ' ')} · {report.qualityStatus.replaceAll('_', ' ')} · {report.metadata.declaredOrigin.replaceAll('_', ' ')} · UNVERIFIED · GTFS {report.metadata.networkSnapshotReference ?? 'snapshot reference unavailable'}. Counts are not onboard occupancy.</p>}
      {report && stationResult && <div className="mt-4"><h4 className="text-sm font-bold text-slate-900">Station observations</h4><p className="mt-1 text-xs text-slate-600">{stationResult.metadata.measurementTypes[0] === 'OD_JOURNEYS' ? 'OD origin and destination endpoint marginals are separate; neither is station entries.' : `${stationResult.metadata.measurementTypes[0].replaceAll('_', ' ')} only.`} Missing stations are unknown, not zero.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Stations observed <b className="block text-lg text-slate-900">{stationResult.quality.stationsWithObservations} / {network.stations.length}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Corridors observed <b className="block text-lg text-slate-900">{stationResult.quality.corridorsWithObservations} / {network.corridors.length}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Explicit zero observations <b className="block text-lg text-slate-900">{stationResult.quality.explicitZeroObservations}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Missing intervals <b className="block text-lg text-slate-900">{stationResult.quality.missingObservationIntervals}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Shared-station source rows <b className="block text-lg text-slate-900">{stationResult.quality.sharedStationRecords}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Unknown station rows <b className="block text-lg text-slate-900">{stationResult.quality.unknownStationRows}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Incompatible measure rows <b className="block text-lg text-slate-900">{stationResult.quality.incompatibleMeasurementTypeRows}</b></p></div>
        <div className="mt-3 max-h-72 overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[680px] text-left text-sm"><thead className="sticky top-0 bg-slate-100 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2">Station</th><th className="px-3 py-2">Measure / endpoint</th><th className="px-3 py-2">Corridor(s)</th><th className="px-3 py-2">Observed count</th><th className="px-3 py-2">Zero rows</th></tr></thead><tbody className="divide-y divide-slate-100">{stationResult.summaries.map((row) => <tr key={`${row.stationId}-${row.endpointRole ?? row.metadata.measurementTypes[0]}`}><td className="px-3 py-2 font-medium">{row.stationName}<span className="block font-mono text-xs text-slate-500">{row.stationId}</span></td><td className="px-3 py-2">{row.endpointRole ?? row.metadata.measurementTypes[0].replaceAll('_', ' ')}</td><td className="px-3 py-2">{row.routeIds.join(', ') || 'No corridor mapping'} {row.sharedStation && <span className="ml-1 rounded bg-indigo-50 px-1.5 py-0.5 text-xs text-indigo-800">Shared</span>}</td><td className="px-3 py-2 tabular-nums">{row.observedValue.toLocaleString()}</td><td className="px-3 py-2 tabular-nums">{row.explicitZeroObservationCount}</td></tr>)}{stationResult.summaries.length === 0 && <tr><td colSpan={5} className="px-3 py-5 text-center text-slate-500">No observations in this selected period.</td></tr>}</tbody></table></div>
        {stationResult.timeSeries.length > 0 && <details className="mt-3 rounded-lg border border-slate-200 px-3 py-2"><summary className="cursor-pointer text-xs font-semibold text-slate-700">Station time series ({stationResult.timeSeries.length})</summary><div className="mt-2 max-h-52 overflow-auto text-xs">{stationResult.timeSeries.slice(0, 200).map((row, index) => <p key={`${row.stationId}-${row.periodStartUtc}-${row.endpointRole ?? 'station'}-${index}`} className="border-b border-slate-100 py-1">{stationName(row.stationId)}{row.endpointRole && ` · ${row.endpointRole.toLowerCase()} endpoint`} · {row.periodStartUtc} · {row.observedValue.toLocaleString()} · {row.metadata.measurementTypes[0]}</p>)}</div></details>}
      </div>}
      {report?.metadata.measurementType === 'ROUTE_SEGMENT_PASSENGERS' && <p className="mt-4 rounded-lg bg-slate-50 px-3 py-4 text-sm text-slate-600">Station-level demand is unavailable for a route-segment measure; segment values are shown under Corridor demand.</p>}
      {entryReport && exitReport && <div className="mt-4"><h4 className="text-sm font-bold text-slate-900">Entries and exits comparison</h4><p className="mt-1 text-xs text-slate-600">Separate observed measures aligned by station and time. Values are not added; blank means no observation.</p>{comparison.length === 0 && <p className="mt-2 text-xs text-amber-800">No aligned observations are available for this window; the datasets may not share compatible interval, timezone, and GTFS snapshot metadata.</p>}<div className="mt-2 max-h-52 overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[500px] text-left text-sm"><thead className="sticky top-0 bg-slate-100 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2">Station</th><th className="px-3 py-2">Period (UTC)</th><th className="px-3 py-2">Entries</th><th className="px-3 py-2">Exits</th></tr></thead><tbody className="divide-y divide-slate-100">{comparison.slice(0, 100).map((row, index) => <tr key={`${row.stationId}-${row.periodStartUtc}-${index}`}><td className="px-3 py-2">{stationName(row.stationId)}</td><td className="px-3 py-2 font-mono text-xs">{row.periodStartUtc}</td><td className="px-3 py-2 tabular-nums">{row.entries?.toLocaleString() ?? 'Unknown'}</td><td className="px-3 py-2 tabular-nums">{row.exits?.toLocaleString() ?? 'Unknown'}</td></tr>)}</tbody></table></div></div>}
      {corridorResult && <div className="mt-5"><h4 className="text-sm font-bold text-slate-900">Corridor demand</h4><p className="mt-1 text-xs text-slate-600">Shared stations appear within each applicable corridor summary. Corridor totals may overlap; network-wide values deduplicate canonical observations. OD values below are endpoint marginals, not route-assigned journeys.</p>
        <div className="mt-2 grid gap-3 md:grid-cols-3">{corridorResult.summaries.map((row) => <article key={row.corridorId} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"><div className="flex items-center justify-between gap-2"><h5 className="font-bold text-slate-900">{row.corridorName}</h5><span className="text-xs text-slate-600">{row.stationsWithObservations}/{row.totalCorridorStations} stations observed</span></div>{row.measurementType === 'OD_JOURNEYS' ? <p className="mt-3 text-sm text-slate-800">Origin endpoints: <b>{row.odOriginEndpointJourneys?.toLocaleString() ?? '—'}</b><br />Destination endpoints: <b>{row.odDestinationEndpointJourneys?.toLocaleString() ?? '—'}</b></p> : <p className="mt-3 text-2xl font-bold tabular-nums text-slate-900">{row.observedValue?.toLocaleString() ?? '—'} <span className="text-xs font-medium">{row.measurementType.replaceAll('_', ' ').toLowerCase()}</span></p>}<ul className="mt-3 space-y-1 text-xs text-slate-700">{row.stationContributions.slice(0, 6).map((station) => <li key={`${station.stationId}-${station.endpointRole ?? 'station'}`}>{station.stationName}{station.sharedStation && ' · shared'}{station.endpointRole && ` · ${station.endpointRole.toLowerCase()} endpoint`}: <b>{station.observedValue.toLocaleString()}</b></li>)}</ul>{row.sharedStationIds.length > 0 && <p className="mt-2 text-xs text-indigo-800">Shared station IDs: {row.sharedStationIds.join(', ')}</p>}</article>)}</div>
        {corridorResult.timeSeries.length > 0 && <details className="mt-3 rounded-lg border border-slate-200 px-3 py-2"><summary className="cursor-pointer text-xs font-semibold text-slate-700">Corridor time series ({corridorResult.timeSeries.length})</summary><div className="mt-2 max-h-52 overflow-auto text-xs">{corridorResult.timeSeries.slice(0, 200).map((row, index) => <p key={`${row.corridorId}-${row.periodStartUtc}-${index}`} className="border-b border-slate-100 py-1">{row.corridorId} · {row.periodStartUtc} · {row.measurementType === 'OD_JOURNEYS' ? `origin ${row.odOriginEndpointJourneys?.toLocaleString() ?? 'unknown'} / destination ${row.odDestinationEndpointJourneys?.toLocaleString() ?? 'unknown'}` : row.observedValue?.toLocaleString() ?? 'unknown'}</p>)}</div></details>}
        <p className="mt-2 text-xs text-slate-600">Network-wide distinct observed station measure: {corridorResult.networkWideDistinctObservedValue?.toLocaleString() ?? 'Not summed for OD endpoint marginals, route-segment measures, or absent observations'} · dataset {report?.metadata.datasetName || report?.metadata.sourceFilename} · {report?.metadata.sourceVerificationStatus}.</p>
      </div>}
    </>}
  </section>;
}

function DirectionSegmentAnalysis({ reports, network }: { reports: HyderabadDemandIngestionReport[]; network: MetroNetworkGraph }) {
  const odReport = reports.find((report) => report.metadata.measurementType === 'OD_JOURNEYS') ?? null;
  const segmentReport = reports.find((report) => report.metadata.measurementType === 'ROUTE_SEGMENT_PASSENGERS') ?? null;
  const latest = [odReport, segmentReport].filter((report): report is HyderabadDemandIngestionReport => report !== null).at(-1) ?? null;
  const [unit, setUnit] = useState<HyderabadOdAggregationUnit>('DAILY');
  const [startDate, setStartDate] = useState(latest?.metadata.collectionStart ?? '');
  const [endDate, setEndDate] = useState(latest?.metadata.collectionEnd ?? '');
  useEffect(() => {
    if (latest) { setStartDate(latest.metadata.collectionStart); setEndDate(latest.metadata.collectionEnd); }
  }, [latest?.metadata.datasetId]);
  const request = useMemo(() => {
    if (!startDate || !endDate) return null;
    try { return { unit, windowStartUtc: hyderabadLocalDateBoundaryUtc(startDate), windowEndUtc: hyderabadLocalDateBoundaryUtc(nextLocalDate(endDate)) }; }
    catch { return null; }
  }, [unit, startDate, endDate]);
  const candidateAnalysisResult = useMemo(() => {
    if (!odReport || !request) return { analysis: null, error: null };
    try { return { analysis: discoverHyderabadOdRouteCandidates(odReport, network, { request, expectedNetworkSnapshotReference: HYDERABAD_GTFS_SNAPSHOT_REFERENCE }), error: null }; }
    catch (error) { return { analysis: null, error: error instanceof Error ? error.message : 'OD path candidate analysis failed.' }; }
  }, [odReport, network, request]);
  const candidateAnalysis = candidateAnalysisResult.analysis;
  const candidateDirections = useMemo(() => candidateAnalysis && request ? summarizeDirectionCandidates(candidateAnalysis, request) : [], [candidateAnalysis, request]);
  const segmentAnalysisResult = useMemo(() => {
    if (!segmentReport || !request) return { analysis: null, error: null };
    try { return { analysis: aggregateHyderabadDirectedSegmentFlows(segmentReport, network, request, HYDERABAD_GTFS_SNAPSHOT_REFERENCE), error: null }; }
    catch (error) { return { analysis: null, error: error instanceof Error ? error.message : 'Direct segment aggregation failed.' }; }
  }, [segmentReport, network, request]);
  const segmentAnalysis = segmentAnalysisResult.analysis;

  return <section className={panelClass} aria-labelledby="direction-segment-title">
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><GitBranch className="h-5 w-5 text-blue-700" /><h3 id="direction-segment-title" className="text-lg font-bold text-slate-900">Direction and Segment Flow</h3></div><span className={unavailableClass}>Passenger route choice unverified</span></div>
    {!odReport && !segmentReport ? <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-sm text-slate-600">No OD journey or direct route-segment data is available in this browser session. GTFS schedules alone do not establish passenger flows.</p> : <>
      <div className="mt-4 grid gap-3 sm:grid-cols-3"><label className="text-xs font-semibold text-slate-700">From (local)<input type="date" className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label><label className="text-xs font-semibold text-slate-700">Through (inclusive)<input type="date" className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label><label className="text-xs font-semibold text-slate-700">Time aggregation<select className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" value={unit} onChange={(event) => setUnit(event.target.value as HyderabadOdAggregationUnit)}><option value="HOURLY">Hourly</option><option value="DAILY">Daily</option><option value="CUSTOM_WINDOW">Selected window</option></select></label></div>
      {candidateAnalysisResult.error && <p role="alert" className="mt-3 text-sm text-rose-800">OD candidate analysis failed: {candidateAnalysisResult.error}</p>}
      {odReport && candidateAnalysis && <div className="mt-5"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-bold text-slate-900">OD path candidates · direction IDs retained as GTFS identifiers</h4><span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">{candidateAnalysis.assignmentCoveragePercent}% route-assignment coverage</span></div><p className="mt-1 text-xs text-slate-600">Candidates follow directed consecutive GTFS connections. They are not observed passenger choices, and candidate demand is not added across alternatives.</p>
        <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">{odReport.metadata.declaredOrigin.replaceAll('_', ' ')} · source {odReport.metadata.sourceVerificationStatus} · quality {odReport.qualityStatus.replaceAll('_', ' ')} · {odReport.metadata.datasetName || odReport.metadata.sourceFilename} · {odReport.metadata.networkSnapshotReference ?? 'GTFS snapshot reference missing'}.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">OD records in window <b className="block text-lg text-slate-900">{candidateAnalysis.totalOdJourneys.toLocaleString()}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Unresolved journeys <b className="block text-lg text-slate-900">{candidateAnalysis.unresolvedJourneyCount.toLocaleString()}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Ambiguous journeys <b className="block text-lg text-slate-900">{candidateAnalysis.ambiguousJourneyCount.toLocaleString()}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">No directed path <b className="block text-lg text-slate-900">{candidateAnalysis.noPathJourneyCount.toLocaleString()}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Rejected dataset rows <b className="block text-lg text-slate-900">{candidateAnalysis.invalidJourneyCount.toLocaleString()}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Unique candidate paths <b className="block text-lg text-slate-900">{candidateAnalysis.uniqueCandidatePathCount.toLocaleString()}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Candidate path coverage <b className="block text-lg text-slate-900">{candidateAnalysis.candidatePathCoveragePercent === null ? '—' : `${candidateAnalysis.candidatePathCoveragePercent}%`}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Direction candidate coverage <b className="block text-lg text-slate-900">{candidateAnalysis.directionCandidateCoveragePercent === null ? '—' : `${candidateAnalysis.directionCandidateCoveragePercent}%`}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Segment candidate coverage <b className="block text-lg text-slate-900">{candidateAnalysis.segmentCandidateCoveragePercent === null ? '—' : `${candidateAnalysis.segmentCandidateCoveragePercent}%`}</b></p><p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Dataset missing intervals <b className="block text-lg text-slate-900">{candidateAnalysis.missingIntervalCount.toLocaleString()}</b></p></div>
        {candidateAnalysis.analysisStatus !== 'AVAILABLE' && <p role="status" className="mt-2 text-sm text-amber-900">Candidate analysis: {candidateAnalysis.analysisStatus.replaceAll('_', ' ').toLowerCase()}. {candidateAnalysis.warnings.join(' ')}</p>}
        {candidateAnalysis.records.length > 0 && <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[1000px] text-left text-sm"><thead className="sticky top-0 bg-slate-100 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2">OD source row</th><th className="px-3 py-2">Time (UTC)</th><th className="px-3 py-2">Journey count</th><th className="px-3 py-2">Candidate status</th><th className="px-3 py-2">Directed path candidates</th></tr></thead><tbody className="divide-y divide-slate-100">{candidateAnalysis.records.slice(0, 200).map((record) => <tr key={record.sourceRecordId}><td className="px-3 py-2">Row {record.sourceRow}<span className="block text-xs text-slate-500">{record.sourceRecordId}</span></td><td className="px-3 py-2 font-mono text-xs">{record.timestampUtc}</td><td className="px-3 py-2 tabular-nums">{record.passengerJourneyCount.toLocaleString()}</td><td className="px-3 py-2">{record.status.replaceAll('_', ' ')}</td><td className="px-3 py-2">{record.candidates.length ? record.candidates.map((candidate) => `${candidate.routeIds.join('+')} · GTFS direction ${candidate.directionIds.map((id) => id ?? 'unspecified').join('+')} · ${candidate.orderedStationIds.map((id) => network.stations.find((station) => station.stationId === id)?.name ?? id).join(' → ')}`).join(' | ') : 'No candidate in the current directed GTFS graph'}</td></tr>)}</tbody></table></div>}
        {candidateAnalysis.records.length > 200 && <p className="mt-1 text-xs text-slate-500">Showing 200 of {candidateAnalysis.records.length.toLocaleString()} OD rows.</p>}
        {candidateDirections.length > 0 && <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[780px] text-left text-sm"><thead className="bg-slate-100 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2">Period (UTC)</th><th className="px-3 py-2">Route ID</th><th className="px-3 py-2">GTFS direction ID</th><th className="px-3 py-2">Route pattern</th><th className="px-3 py-2">Candidate records</th><th className="px-3 py-2">Candidate journey counts*</th></tr></thead><tbody className="divide-y divide-slate-100">{candidateDirections.map((row) => <tr key={`${row.periodStartUtc}-${row.routeId}-${row.directionId}-${row.routePatternId}`}><td className="px-3 py-2 font-mono text-xs">{row.periodStartUtc}</td><td className="px-3 py-2">{row.routeId}</td><td className="px-3 py-2">{row.directionId ?? 'Unspecified'}</td><td className="px-3 py-2 font-mono text-xs">{row.routePatternId}</td><td className="px-3 py-2 tabular-nums">{row.candidateJourneyCount}</td><td className="px-3 py-2 tabular-nums">{row.candidatePassengerJourneyCount.toLocaleString()}</td></tr>)}</tbody></table><p className="px-3 py-2 text-xs text-slate-500">*Candidate counts can repeat across alternative paths; they are not assigned direction demand.</p></div>}
      </div>}
      {segmentAnalysisResult.error && <p role="alert" className="mt-3 text-sm text-rose-800">Segment aggregation failed: {segmentAnalysisResult.error}</p>}
      {segmentReport && segmentAnalysis && <div className="mt-5"><h4 className="text-sm font-bold text-slate-900">Direct route-segment observations</h4><p className="mt-1 text-xs text-slate-600">Only source records explicitly measured as route segments appear as observed flow. Unobserved directed connections remain unknown, not zero. These are passenger segment measures, not onboard occupancy.</p><p className="mt-2 text-xs text-slate-700">Observed directed connections {segmentAnalysis.directedConnectionsWithObservations}/{network.connections.length} · {segmentAnalysis.explicitZeroObservations} explicit zero rows · {segmentAnalysis.invalidJourneyCount} rejected source rows · source {segmentReport.metadata.sourceVerificationStatus} · quality {segmentReport.qualityStatus}.</p><p className="mt-1 text-xs text-slate-600">Dataset {segmentReport.metadata.datasetName || segmentReport.metadata.sourceFilename} · {segmentReport.metadata.sourceReference} · GTFS snapshot {segmentReport.metadata.networkSnapshotReference ?? 'not provided'}.</p>
        {segmentAnalysis.analysisStatus !== 'AVAILABLE' && <p role="status" className="mt-2 text-sm text-amber-900">Segment analysis: {segmentAnalysis.analysisStatus.replaceAll('_', ' ').toLowerCase()}.</p>}
        {segmentAnalysis.flows.length === 0 && <p className="mt-3 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-sm text-slate-600">No accepted direct route-segment observations fall in this selected period. OD candidates are not substituted as observed segment counts.</p>}
        {segmentAnalysis.flows.length > 0 && <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[1050px] text-left text-sm"><thead className="sticky top-0 bg-slate-100 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2">From → To</th><th className="px-3 py-2">Route</th><th className="px-3 py-2">GTFS direction ID(s)</th><th className="px-3 py-2">Pattern(s)</th><th className="px-3 py-2">Period (UTC)</th><th className="px-3 py-2">Reported segment count</th><th className="px-3 py-2">Source rows</th><th className="px-3 py-2">Assignment method</th></tr></thead><tbody className="divide-y divide-slate-100">{segmentAnalysis.flows.slice(0, 300).map((flow) => <tr key={flow.segmentKey}><td className="px-3 py-2">{network.stations.find((station) => station.stationId === flow.fromStationId)?.name ?? flow.fromStationId} → {network.stations.find((station) => station.stationId === flow.toStationId)?.name ?? flow.toStationId}</td><td className="px-3 py-2">{flow.routeId}</td><td className="px-3 py-2">{flow.directionIds.map((id) => id ?? 'Unspecified').join(', ')}<span className="block text-xs text-slate-500">{flow.directionMatchStatus.replaceAll('_', ' ').toLowerCase()}</span></td><td className="px-3 py-2 font-mono text-xs">{flow.routePatternIds.join(', ')}</td><td className="px-3 py-2 font-mono text-xs">{flow.periodStartUtc}</td><td className="px-3 py-2 tabular-nums">{flow.passengerFlowCount?.toLocaleString() ?? 'Unknown'}</td><td className="px-3 py-2 tabular-nums">{flow.sourceRecordCount}</td><td className="px-3 py-2">{flow.assignmentMethod === 'DIRECT_REPORTED_ROUTE_SEGMENT_MEASUREMENT' ? 'Direct source segment measure' : 'Validated external OD route-choice evidence'}</td></tr>)}</tbody></table></div>}
        {segmentAnalysis.flows.length > 300 && <p className="mt-1 text-xs text-slate-500">Showing 300 of {segmentAnalysis.flows.length.toLocaleString()} connection-period rows.</p>}
      </div>}
    </>}
  </section>;
}

function AnalysisUnavailable({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description: string }) {
  return (
    <section className={panelClass} aria-labelledby={`${title.replaceAll(' ', '-').toLowerCase()}-title`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2"><Icon className="h-5 w-5 text-blue-700" /><h3 id={`${title.replaceAll(' ', '-').toLowerCase()}-title`} className="text-lg font-bold text-slate-900">{title}</h3></div>
        <span className={unavailableClass}>Passenger data unavailable</span>
      </div>
      <div className="mt-4 flex min-h-24 items-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-5 py-5">
        <div><p className="text-sm font-semibold text-slate-800">Validated passenger data required</p><p className="mt-1 text-sm text-slate-600">{description}</p></div>
      </div>
    </section>
  );
}

function validationTone(validation: GtfsValidationReport): string {
  return validation.status === 'INVALID'
    ? 'border-rose-200 bg-rose-50 text-rose-900'
    : validation.status === 'VALID_WITH_WARNINGS'
      ? 'border-amber-200 bg-amber-50 text-amber-950'
      : 'border-emerald-200 bg-emerald-50 text-emerald-900';
}

function modelStatusTone(model: MetroNetworkGraph): string {
  return model.status === 'INVALID'
    ? 'border-rose-200 bg-rose-50 text-rose-900'
    : model.status === 'VALID_WITH_WARNINGS'
      ? 'border-amber-200 bg-amber-50 text-amber-950'
      : 'border-emerald-200 bg-emerald-50 text-emerald-900';
}

export const RouteAnalysisPage: React.FC = () => {
  const demandReports = useSyncExternalStore(subscribeHyderabadDemandReport, getHyderabadDemandReports, getHyderabadDemandReports);
  const demandReport = demandReports.at(-1) ?? null;
  const [network, setNetwork] = useState<HyderabadGtfsNetwork | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void loadHyderabadMetroNetwork().then((result) => {
      if (!active) return;
      setNetwork(result);
      setLoading(false);
    }).catch((error: unknown) => {
      if (!active) return;
      setLoadError(error instanceof Error ? error.message : 'The Hyderabad Metro GTFS snapshot could not be loaded.');
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const model = useMemo(() => network ? buildHyderabadMetroNetworkModel(network) : null, [network]);
  const stationNames = useMemo(() => new globalThis.Map(model?.stations.map((station) => [station.stationId, station.name]) ?? []), [model]);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-blue-700">HMRL · Hyderabad Metro Rail · separate from MMTS</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Route Analysis</h1>
        <p className="mt-1 text-sm text-slate-600">Stations, corridors, scheduled directions and network connectivity from the GTFS snapshot.</p>
      </header>

      <p className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-sm text-blue-950">
        This HMRL GTFS feed describes the separate Hyderabad Metro Rail network and scheduled service. It is not MMTS route or timetable data and contains no passenger counts, OD journeys or observed train loads.
      </p>

      {loading && <section className={panelClass} role="status"><p className="text-sm font-medium text-slate-700">Loading and validating Hyderabad Metro GTFS…</p></section>}
      {loadError && <section className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900" role="alert">Network feed unavailable: {loadError}</section>}

      {network && model && <>
        <section aria-labelledby="network-overview-title">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2"><Map className="h-5 w-5 text-blue-700" /><h2 id="network-overview-title" className="text-lg font-bold text-slate-900">Network Model</h2></div>
            <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${modelStatusTone(model)}`}>Model {model.status.replaceAll('_', ' ')}</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
            {[
              { label: 'Corridors / routes', value: model.corridors.length },
              { label: 'Parent stations', value: model.stations.length },
              { label: 'Platform stops', value: network.platformStops.length },
              { label: 'GTFS directions', value: model.directions.length },
              { label: 'Route patterns', value: model.routePatterns.length },
              { label: 'Directed connections', value: model.connections.length },
            ].map((metric) => <article key={metric.label} className={panelClass}><p className="text-sm font-medium text-slate-600">{metric.label}</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{metric.value.toLocaleString()}</p></article>)}
          </div>
          <p className="mt-2 text-xs text-slate-500">Station nodes retain parent-station IDs. Platform stops remain separate source records; each directed connection retains its route, GTFS direction and pattern.</p>
        </section>

        <section className={panelClass} aria-labelledby="corridors-title">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><Route className="h-5 w-5 text-blue-700" /><h2 id="corridors-title" className="text-lg font-bold text-slate-900">Corridors</h2></div><span className={unavailableClass}>Static GTFS snapshot</span></div>
          <div className="grid gap-3 md:grid-cols-3">
            {model.corridors.map((corridor) => {
              const route = network.routes.find((item) => item.routeId === corridor.routeId);
              const color = route?.color && /^[0-9a-f]{6}$/i.test(route.color) ? `#${route.color}` : '#1d4ed8';
              return <article key={corridor.corridorId} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-start gap-3"><span className="mt-0.5 h-5 w-5 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: color }} aria-hidden="true" /><div className="min-w-0"><p className="text-base font-bold text-slate-900">{corridor.corridorName}</p><p className="mt-1 text-sm text-slate-700">{corridor.sourceRouteLongName ?? 'Route name unavailable'}</p>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm"><div><dt className="text-slate-500">Route ID</dt><dd className="font-semibold text-slate-800">{corridor.routeId}</dd></div><div><dt className="text-slate-500">Stations in patterns</dt><dd className="font-semibold tabular-nums text-slate-800">{corridor.stationCount}</dd></div><div><dt className="text-slate-500">Directions</dt><dd className="font-semibold tabular-nums text-slate-800">{corridor.directionIds.length}</dd></div><div><dt className="text-slate-500">Patterns / trips</dt><dd className="font-semibold tabular-nums text-slate-800">{corridor.routePatternIds.length} / {corridor.scheduledTripCount.toLocaleString()}</dd></div></dl>
                </div></div>
              </article>;
            })}
          </div>
        </section>

        <section className={panelClass} aria-labelledby="interchanges-title">
          <div className="mb-3 flex items-center gap-2"><ArrowLeftRight className="h-5 w-5 text-blue-700" /><h2 id="interchanges-title" className="text-lg font-bold text-slate-900">Shared Parent Stations</h2></div>
          {model.interchangeStationIds.length > 0 ? <>
            <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-slate-100 text-xs uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3">Station</th><th className="px-4 py-3">GTFS parent ID</th><th className="px-4 py-3">Routes sharing ID</th><th className="px-4 py-3">Evidence</th></tr></thead><tbody className="divide-y divide-slate-100">{model.interchangeStationIds.map((stationId) => { const station = model.stations.find((item) => item.stationId === stationId)!; return <tr key={stationId}><td className="px-4 py-3 font-semibold text-slate-900">{station.name}</td><td className="px-4 py-3 font-mono text-slate-700">{station.stationId}</td><td className="px-4 py-3">{station.routeIds.join(', ')}</td><td className="px-4 py-3 text-slate-600">Shared GTFS parent-station ID</td></tr>; })}</tbody></table></div>
            <p className="mt-2 text-xs text-slate-500">A shared parent ID is the feed evidence shown here; the snapshot does not establish transfer-path accessibility or interchange operating arrangements.</p>
          </> : <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-sm text-slate-600">No parent-station ID is associated with multiple routes in this snapshot.</p>}
        </section>

        <section className={panelClass} aria-labelledby="route-patterns-title">
          <div className="mb-4 flex items-center gap-2"><Network className="h-5 w-5 text-blue-700" /><h2 id="route-patterns-title" className="text-lg font-bold text-slate-900">Direction-Specific Route Patterns</h2></div>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[1050px] text-left text-sm">
              <thead className="bg-slate-100 text-xs uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3">Route</th><th className="px-4 py-3">GTFS direction</th><th className="px-4 py-3">Pattern</th><th className="px-4 py-3">Trips</th><th className="px-4 py-3">Terminals</th><th className="px-4 py-3">Ordered station sequence</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {model.routePatterns.map((pattern) => {
                  const route = network.routes.find((item) => item.routeId === pattern.routeId);
                  const orderedNames = pattern.orderedStationIds.map((id) => stationNames.get(id) ?? id);
                  const terminals = `${stationNames.get(pattern.originStationId) ?? pattern.originStationId} → ${stationNames.get(pattern.terminalStationId) ?? pattern.terminalStationId}`;
                  return <tr key={pattern.patternId} className="align-top hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">{route?.shortName ?? pattern.routeId}<span className="block text-xs font-normal text-slate-500">{pattern.routeId}</span></td>
                    <td className="px-4 py-3 text-slate-700">{pattern.directionId === null ? 'Unavailable' : `direction_id ${pattern.directionId}`}</td>
                    <td className="px-4 py-3"><span className="font-medium text-slate-800">{pattern.variationKind.replaceAll('_', ' ')}</span><span className="block text-xs text-slate-500">{pattern.platformStopSequenceVariants.length} platform-path variant(s)</span></td>
                    <td className="px-4 py-3 tabular-nums text-slate-800">{pattern.scheduledTripCount.toLocaleString()}</td>
                    <td className="px-4 py-3 text-slate-700">{terminals}</td>
                    <td className="max-w-[38rem] px-4 py-3 text-slate-700">{orderedNames.join(' → ')}</td>
                  </tr>;
                })}
                {model.routePatterns.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No complete route patterns passed model validation.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-500">Direction IDs are preserved from GTFS and are not relabeled geographically. Short-turn candidates are structural subsequences, not verified operating practice.</p>
        </section>

        <section className={panelClass} aria-labelledby="connections-title">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><Waypoints className="h-5 w-5 text-blue-700" /><h2 id="connections-title" className="text-lg font-bold text-slate-900">Directed Station Connections</h2></div><span className="text-sm text-slate-500">{model.connections.length.toLocaleString()} edges</span></div>
          <div className="max-h-[34rem] overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[850px] text-left text-sm"><thead className="sticky top-0 bg-slate-100 text-xs uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3">From</th><th className="px-4 py-3">To</th><th className="px-4 py-3">Route</th><th className="px-4 py-3">GTFS direction</th><th className="px-4 py-3">Pattern(s)</th><th className="px-4 py-3">Trips / pattern</th></tr></thead><tbody className="divide-y divide-slate-100">{model.connections.map((connection) => <tr key={connection.connectionId}><td className="px-4 py-3 font-medium">{stationNames.get(connection.fromStationId) ?? connection.fromStationId}<span className="block font-mono text-xs text-slate-500">{connection.fromStationId}</span></td><td className="px-4 py-3 font-medium">{stationNames.get(connection.toStationId) ?? connection.toStationId}<span className="block font-mono text-xs text-slate-500">{connection.toStationId}</span></td><td className="px-4 py-3 font-semibold">{connection.routeId}</td><td className="px-4 py-3">{connection.directionId ?? 'Unspecified'}</td><td className="px-4 py-3 font-mono text-xs">{connection.routePatternIds.join(', ')}</td><td className="px-4 py-3 tabular-nums">{Object.entries(connection.scheduledTripCountByPattern).map(([patternId, count]) => `${patternId}: ${count}`).join(' · ')}</td></tr>)}{model.connections.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No directed connections passed model validation.</td></tr>}</tbody></table></div>
          <p className="mt-2 text-xs text-slate-500">Edges are derived from consecutive parent stations in each reconstructed trip pattern. Opposite directions and separate routes remain distinct.</p>
        </section>

        <section className={panelClass} aria-labelledby="service-calendar-title">
          <div className="mb-4 flex items-center gap-2"><CalendarDays className="h-5 w-5 text-blue-700" /><h2 id="service-calendar-title" className="text-lg font-bold text-slate-900">Service Calendars</h2></div>
          <p className="mb-3 text-sm text-slate-600">Scheduled service in {network.metadata.timezone}; this is not a record of actual operations.</p>
          <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-slate-100 text-xs uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3">Service ID</th><th className="px-4 py-3">Active days</th><th className="px-4 py-3">Valid dates</th><th className="px-4 py-3">Trips in feed</th></tr></thead><tbody className="divide-y divide-slate-100">{model.serviceCalendars.map((calendar) => <tr key={calendar.serviceId}><td className="px-4 py-3 font-semibold">{calendar.serviceId}</td><td className="px-4 py-3">{Object.entries(calendar.weekdays).filter(([, active]) => active).map(([day]) => day.slice(0, 3).toUpperCase()).join(', ') || 'No recurring days'}</td><td className="px-4 py-3 tabular-nums">{calendar.startDate} – {calendar.endDate}</td><td className="px-4 py-3 tabular-nums">{calendar.scheduledTripCount.toLocaleString()}</td></tr>)}</tbody></table></div>
          <p className="mt-3 text-xs text-slate-500">No calendar_dates.txt is present; holiday and exception service overrides are not available.</p>
        </section>

        <section className={panelClass} aria-labelledby="feed-validation-title">
          <div className="mb-3 flex flex-wrap items-center gap-3"><h2 id="feed-validation-title" className="text-lg font-bold text-slate-900">Feed Provenance and Validation</h2><span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${validationTone(network.validation)}`}>{network.validation.status.replaceAll('_', ' ')}</span></div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4"><div><dt className="text-slate-500">Publisher</dt><dd className="font-semibold text-slate-900">{network.metadata.publisherName ?? 'Not specified'}</dd></div><div><dt className="text-slate-500">Agency</dt><dd className="font-semibold text-slate-900">{network.metadata.agencyName}</dd></div><div><dt className="text-slate-500">Feed date range</dt><dd className="font-semibold text-slate-900">{network.metadata.feedStartDate ?? '—'} – {network.metadata.feedEndDate ?? '—'}</dd></div><div><dt className="text-slate-500">Accepted / rejected rows</dt><dd className="font-semibold tabular-nums text-slate-900">{network.validation.acceptedRecordCount.toLocaleString()} / {network.validation.rejectedRecordCount.toLocaleString()}</dd></div></dl>
          <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3"><summary className="cursor-pointer text-sm font-semibold text-slate-800">Validation details · {network.validation.errorCount} errors · {network.validation.warningCount} warnings · {model.shapePointCount.toLocaleString()} shape points · {model.issues.length} network-model issues</summary>
            <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[520px] text-left text-xs"><thead className="text-slate-500"><tr><th className="py-2 pr-3">File</th><th className="py-2 pr-3">Rows</th><th className="py-2 pr-3">Accepted</th><th className="py-2 pr-3">Rejected</th></tr></thead><tbody className="divide-y divide-slate-200">{network.validation.files.map((file) => <tr key={file.file}><td className="py-2 pr-3 font-mono">{file.file}{!file.present && ' · absent'}</td><td className="py-2 pr-3 tabular-nums">{file.totalRows}</td><td className="py-2 pr-3 tabular-nums">{file.acceptedRows}</td><td className="py-2 pr-3 tabular-nums">{file.rejectedRows}</td></tr>)}</tbody></table></div>
            {model.issues.length > 0 && <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto border-t border-slate-200 pt-3">{model.issues.map((entry, index) => <li key={`${entry.reference}-${entry.code}-${index}`} className="text-xs text-slate-700"><span className={entry.severity === 'ERROR' ? 'font-bold text-rose-700' : 'font-bold text-amber-700'}>{entry.severity}</span> · {entry.reference} · {entry.code} — {entry.message}</li>)}</ul>}
            {network.validation.issues.length > 0 && <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto border-t border-slate-200 pt-3">{network.validation.issues.map((entry, index) => <li key={`${entry.file}-${entry.row}-${entry.code}-${index}`} className="text-xs text-slate-700"><span className={entry.severity === 'ERROR' ? 'font-bold text-rose-700' : 'font-bold text-amber-700'}>{entry.severity}</span> · {entry.file}{entry.row === null ? '' : `:${entry.row}`} · {entry.code} — {entry.message}</li>)}</ul>}
          </details>
          {network.validation.status === 'INVALID' && <p className="mt-3 flex items-start gap-2 text-sm text-rose-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />The network data shown contains only accepted records. Review validation errors before using this feed for downstream work.</p>}
        </section>
      </>}

      <section aria-labelledby="passenger-data-title"><div className="mb-3 flex items-center gap-2"><Waypoints className="h-5 w-5 text-blue-700" /><h2 id="passenger-data-title" className="text-lg font-bold text-slate-900">Passenger Demand Analysis</h2></div><div className="space-y-4"><OdDemandAnalysis report={demandReport} stationNames={stationNames} />{model ? <StationCorridorDemandAnalysis reports={demandReports} network={model} /> : <AnalysisUnavailable icon={Map} title="Station and Corridor Demand" description="A validated GTFS network is required to summarize demand by canonical station or corridor." />}{model ? <DirectionSegmentAnalysis reports={demandReports} network={model} /> : <AnalysisUnavailable icon={GitBranch} title="Direction and Segment Flow" description="A validated GTFS network is required to inspect directed path candidates and source-measured segment records." />}<div className="grid gap-4 lg:grid-cols-2">{unavailableSections.map(({ title, icon, description }) => <AnalysisUnavailable key={title} title={title} icon={icon} description={description} />)}</div></div></section>
    </div>
  );
};
