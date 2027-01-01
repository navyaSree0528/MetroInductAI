import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Building2, CalendarClock, FileText, Search, ShieldCheck, TrainFront, Wrench } from 'lucide-react';
import type { DepotConfig, InductionDecisionPlan, TrainEligibilityResult, TrainSet } from '../types';
import type { PlanningSummary } from '../services/planningSummary';
import type { FleetMaintenanceMetrics } from '../services/fleetMaintenanceMetrics';
import { FLEET_MAINTENANCE_THRESHOLDS } from '../services/fleetMaintenanceMetrics';
import { buildDepotManagementSnapshot, buildDepotRegisterRows, createDepotManagementRecord, filterDepotRegister } from '../services/depotManagement';
import { MmtsCsvImportPreview } from './MmtsCsvImportPreview';
import type { DepotMaintenanceEventRecord, DepotOperationalStatus } from '../types/depotManagement';

interface DepotManagementWorkspaceProps {
  depot: DepotConfig;
  fleet: TrainSet[];
  decision: InductionDecisionPlan;
  planningSummary: PlanningSummary;
  maintenanceMetrics: FleetMaintenanceMetrics;
  eligibilityResults: TrainEligibilityResult[];
  canUpdateFleet: boolean;
  maintenanceHistory: DepotMaintenanceEventRecord[];
  onOpenDocumentScanner: () => void;
  onOpenSchedulePlanning: () => void;
  onOpenReports: () => void;
}

const panel = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const statusChoices: Array<'ALL' | DepotOperationalStatus> = ['ALL', 'ACTIVE', 'INACTIVE', 'UNKNOWN'];

export const DepotManagementWorkspace: React.FC<DepotManagementWorkspaceProps> = ({
  depot, fleet, decision, planningSummary, maintenanceMetrics, eligibilityResults, canUpdateFleet,
  maintenanceHistory,
  onOpenDocumentScanner, onOpenSchedulePlanning, onOpenReports,
}) => {
  const [search, setSearch] = useState('');
  const [operationalStatus, setOperationalStatus] = useState<'ALL' | DepotOperationalStatus>('ALL');
  const [selectedDepotId, setSelectedDepotId] = useState(depot.id);
  const [assessmentAt] = useState(() => new Date().toISOString());

  // DepotConfig is initialized from the app's demo configuration and is not read from Firestore.
  // Fleet membership comes from the current depot-scoped snapshot; physical occupancy stays unknown.
  const records = useMemo(() => {
    const record = createDepotManagementRecord(depot, fleet, { provenance: 'SYNTHETIC_DEMO' });
    return [{ ...record, maintenanceEvents: [...maintenanceHistory] }];
  }, [depot, fleet, maintenanceHistory]);
  const snapshot = useMemo(() => buildDepotManagementSnapshot({ depots: records, fleet, eligibilityResults, assessmentAt, upcomingWindowDays: 30 }), [records, fleet, eligibilityResults, assessmentAt]);
  const registerRows = useMemo(() => filterDepotRegister(buildDepotRegisterRows(snapshot.records, fleet), search, operationalStatus), [snapshot.records, fleet, search, operationalStatus]);
  const selected = snapshot.records.find((record) => record.depot.id === selectedDepotId) ?? snapshot.records[0];
  const selectedTrains = fleet.filter((train) => train.depotId === selected?.depot.id);
  const attentionTrains = selectedTrains.filter((train) => train.maintenanceStatus !== 'OK'
    || train.cleaningStatus !== 'CLEAN' || train.operationalReadiness === false
    || (Number.isFinite(train.mileage) && train.mileage >= FLEET_MAINTENANCE_THRESHOLDS.approachingMileageStartKm));
  const recordedCounts = useMemo(() => selectedTrains.reduce<Record<TrainSet['currentStatus'], number>>((counts, train) => {
    counts[train.currentStatus] += 1;
    return counts;
  }, { DEPLOYED: 0, STANDBY: 0, MAINTENANCE: 0, DEPOT_STATIONARY: 0 }), [selectedTrains]);

  return <section aria-label="Depot management" className="space-y-6">
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Depot operations · registered data</p><h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Depot Management</h1><p className="mt-1 text-sm text-slate-600">Depot register, recorded fleet membership, maintenance and validation.</p></div>
      <span className={`inline-flex w-fit items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${canUpdateFleet ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}><ShieldCheck className="h-4 w-4" />{canUpdateFleet ? 'Trusted depot write claim' : 'Read only · trusted claim required'}</span>
    </header>

    <section aria-label="Depot management overview" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
      <Kpi label="Loaded depots" value={snapshot.kpis.totalDepots} />
      <Kpi label="Recorded trainsets" value={snapshot.kpis.totalRecordedTrainsets} />
      <Kpi label="Eligible this period" value={snapshot.kpis.eligibleTrainsetsForSelectedPeriod ?? 'Unavailable'} />
      <Kpi label="Depot-register assignments" value={snapshot.kpis.trainsetsAssignedToDepotRegisters} />
      <Kpi label="Maintenance status not OK" value={snapshot.kpis.maintenanceTrainsets} />
      <Kpi label="Upcoming maintenance · 30d" value={snapshot.kpis.upcomingMaintenance} />
      <Kpi label="Overdue inspections" value={snapshot.kpis.overdueInspections || snapshot.records.some((record) => record.inspections.length > 0) ? snapshot.kpis.overdueInspections : 'Unavailable'} />
      <Kpi label="Capacity warnings" value={snapshot.kpis.capacityWarnings} warning={snapshot.kpis.capacityWarnings > 0} />
    </section>
    <p className="-mt-3 text-xs text-slate-500">“Eligible” uses the selected-period evaluator. Depot-register assignment is sourced from each trainset’s recorded depotId; neither indicates a simulated dispatch or physical stabling occupancy.</p>

    <section aria-label="Current simulated planning snapshot" className={`${panel} grid gap-4 sm:grid-cols-[1fr_1.4fr] sm:items-center`}>
      <div><div className="flex items-center gap-2"><TrainFront className="h-5 w-5 text-blue-700" /><h2 className="text-lg font-bold text-slate-900">Planning snapshot</h2></div><p className="mt-1 text-sm text-slate-600">{decision.timePeriod} · simulated · {planningSummary.hasConsistentSnapshot ? 'matches loaded fleet snapshot' : 'summary unavailable or snapshot mismatch'}</p></div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><Detail label="Eligible" value={planningSummary.eligibleTrainCount ?? '—'} /><Detail label="Allocated" value={planningSummary.deployedTrainCount ?? '—'} /><Detail label="Standby" value={planningSummary.standbyTrainCount ?? '—'} /><Detail label="Maintenance holding" value={planningSummary.maintenanceHoldingTrainCount ?? '—'} /></div>
    </section>

    {snapshot.warnings.length > 0 && <section aria-label="Data and capacity warnings" className="rounded-xl border border-amber-200 bg-amber-50 p-4">
      <div className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-800" /><h2 className="text-sm font-bold text-amber-950">Data and capacity warnings · {snapshot.warnings.length}</h2></div>
      <ul className="mt-2 grid gap-2 md:grid-cols-2">{snapshot.warnings.slice(0, 12).map((warning, index) => <li key={`${warning.code}-${warning.trainsetId ?? warning.recordId ?? warning.depotId}-${index}`} className="text-xs leading-relaxed text-amber-950"><span className="font-semibold">{warning.code.replaceAll('_', ' ')}</span> · {warning.message}</li>)}</ul>
      {snapshot.warnings.length > 12 && <p className="mt-2 text-xs text-amber-900">Showing 12 of {snapshot.warnings.length} warnings.</p>}
    </section>}

    <section className={panel} aria-labelledby="depot-register-heading">
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end"><div><h2 id="depot-register-heading" className="text-xl font-bold text-slate-900">Depot register</h2><p className="mt-1 text-sm text-slate-600">Search loaded depot records. Status and physical occupancy are shown only when recorded.</p></div>
        <div className="grid gap-2 sm:grid-cols-[minmax(220px,1fr)_160px]">
          <label className="relative"><span className="sr-only">Search depots</span><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="Search depot, ID, location" className="min-h-10 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" /></label>
          <label><span className="sr-only">Filter operational status</span><select value={operationalStatus} onChange={(event) => { const value = statusChoices.find((item) => item === event.currentTarget.value); if (value) setOperationalStatus(value); }} className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100">{statusChoices.map((status) => <option key={status} value={status}>{status === 'ALL' ? 'All statuses' : status}</option>)}</select></label>
        </div>
      </div>
      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[920px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Depot</th><th className="px-4 py-3">Location / operator</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Stabling capacity</th><th className="px-4 py-3">Recorded occupancy</th><th className="px-4 py-3">Available capacity</th><th className="px-4 py-3">Register trainsets</th><th className="px-4 py-3">Verification</th></tr></thead><tbody className="divide-y divide-slate-100">
          {registerRows.map((row) => <tr key={row.depot.depot.id} className={selected?.depot.id === row.depot.depot.id ? 'bg-blue-50/40' : ''}>
            <td className="px-4 py-3"><button type="button" onClick={() => setSelectedDepotId(row.depot.depot.id)} className="text-left"><span className="block font-semibold text-slate-900">{row.depot.depot.name}</span><span className="text-xs text-slate-500">{row.depot.depot.id} · {row.depot.depot.code}</span></button></td>
            <td className="px-4 py-3">{row.depot.depot.location}<span className="block text-xs text-slate-500">{row.depot.operatorOrRailway ?? 'Operator not recorded'}</span></td>
            <td className="px-4 py-3"><StatusBadge status={row.depot.operationalStatus} /></td>
            <td className="px-4 py-3">{row.depot.depot.totalCapacity}<span className="block text-xs text-slate-500">configured slots</span></td>
            <td className="px-4 py-3">{row.depot.recordedOccupancy ?? 'Not recorded'}<span className="block text-xs text-slate-500">physical count</span></td>
            <td className="px-4 py-3">{row.availableCapacity ?? 'Unavailable'}</td>
            <td className="px-4 py-3">{row.assignedTrainsets.length}</td>
            <td className="px-4 py-3"><ProvenanceBadge provenance={row.depot.provenance} verified={row.depot.verificationStatus === 'VERIFIED'} /></td>
          </tr>)}
          {registerRows.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">No depot records match this search and status filter.</td></tr>}
        </tbody></table>
      </div>
      <p className="mt-3 text-xs text-slate-500">Available capacity is calculated only from verified recorded physical occupancy. Register membership is not treated as physical occupancy.</p>
    </section>

    {selected && <section className="grid gap-4 xl:grid-cols-[1.1fr_1fr]" aria-label="Selected depot details">
      <div className={panel}>
        <div className="flex items-start justify-between gap-3"><div className="flex items-start gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><Building2 className="h-5 w-5" /></span><div><h2 className="text-lg font-bold text-slate-900">{selected.depot.name}</h2><p className="text-sm text-slate-600">{selected.depot.code} · {selected.depot.id} · {selected.depot.location}</p><p className="mt-1 text-xs text-slate-500">{selected.operatorOrRailway ?? 'Railway/operator association not recorded'} · {selected.maintenanceCapabilities.length ? selected.maintenanceCapabilities.join(', ') : 'Maintenance capabilities not recorded'}</p></div></div><StatusBadge status={selected.operationalStatus} /></div>
        <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4"><Detail label="Configured stabling capacity" value={selected.depot.totalCapacity} /><Detail label="Recorded physical occupancy" value={selected.recordedOccupancy ?? 'Unavailable'} /><Detail label="Available capacity" value={buildDepotRegisterRows([selected], fleet)[0]?.availableCapacity ?? 'Unavailable'} /><Detail label="Assigned trainsets" value={selectedTrains.length} /></dl>
        <div className="mt-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><h3 className="font-semibold text-slate-900">Trainsets in depot register</h3><p className="text-xs text-slate-500">Membership comes from the loaded train records’ depotId.</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">Recorded status: Deployed {recordedCounts.DEPLOYED} · Standby {recordedCounts.STANDBY} · Maintenance {recordedCounts.MAINTENANCE} · Stationary {recordedCounts.DEPOT_STATIONARY}</span></div>
        <div className="mt-3 max-h-72 overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[650px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Trainset</th><th className="px-3 py-2">Recorded status</th><th className="px-3 py-2">Eligibility</th><th className="px-3 py-2">Maintenance</th><th className="px-3 py-2">Source</th></tr></thead><tbody className="divide-y divide-slate-100">
          {selectedTrains.map((train) => { const eligible = snapshot.selectedPeriodEligibilityByTrainId[train.trainId]; return <tr key={train.id}><td className="px-3 py-2 font-semibold text-slate-900">{train.trainId}</td><td className="px-3 py-2">{train.currentStatus}</td><td className="px-3 py-2">{eligible === undefined ? 'Unavailable' : eligible ? 'Eligible this period' : 'Ineligible this period'}</td><td className="px-3 py-2">{train.maintenanceStatus}{train.maintenanceDueDate ? ` · due ${formatDate(train.maintenanceDueDate)}` : ''}</td><td className="px-3 py-2 text-xs text-slate-500">{train.dataProvenance ?? 'UNKNOWN'} · {train.verificationStatus ?? 'UNVERIFIED'}</td></tr>; })}
          {selectedTrains.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">No trainset documents are associated with this depot.</td></tr>}
        </tbody></table></div>
        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3"><p className="text-sm font-semibold text-slate-800">Trainset assignment changes</p><p className="mt-1 text-xs leading-relaxed text-slate-600">Displayed depotId values are recorded membership. Editing them is unavailable: the current application has no assignment transaction, cross-depot snapshot or tested capacity write contract. No assignment is changed from this screen.</p></div>
      </div>

      <div className="space-y-4">
        <section className={panel} aria-labelledby="depot-maintenance-heading">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><div className="flex items-center gap-2"><Wrench className="h-5 w-5 text-amber-700" /><h2 id="depot-maintenance-heading" className="text-lg font-bold text-slate-900">Maintenance and preparation</h2></div><p className="mt-1 text-xs text-slate-500">Fleet fields and reviewed documents; not a depot work-order history.</p></div><button type="button" onClick={onOpenDocumentScanner} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Review maintenance import <ArrowRight className="h-4 w-4" /></button></div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3"><Metric label="Marked due" value={maintenanceMetrics.maintenanceMarkedDueCount} /><Metric label="Marked overdue" value={maintenanceMetrics.maintenanceMarkedOverdueCount} /><Metric label="Mileage threshold reached" value={maintenanceMetrics.mileageThresholdReachedCount} /><Metric label="Approaching mileage threshold" value={maintenanceMetrics.mileageApproachingThresholdCount} /><Metric label="Maintenance eligibility blocks" value={maintenanceMetrics.maintenanceEligibilityBlockedCount} /><Metric label="Current maintenance holding" value={maintenanceMetrics.maintenanceHoldingCount} /></div>
          <p className="mt-3 text-[11px] text-slate-500">The 50,000 km threshold is an illustrative project setting, not a railway standard.</p>
          <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[660px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2">Trainset</th><th className="px-3 py-2">Mileage</th><th className="px-3 py-2">Maintenance</th><th className="px-3 py-2">Cleaning</th><th className="px-3 py-2">Recorded due date</th></tr></thead><tbody className="divide-y divide-slate-100">{attentionTrains.map((train) => <tr key={train.id}><td className="px-3 py-2 font-semibold">{train.trainId}</td><td className="px-3 py-2">{Number.isFinite(train.mileage) ? `${train.mileage.toLocaleString()} km` : 'Unknown'}</td><td className="px-3 py-2">{train.maintenanceStatus}</td><td className="px-3 py-2">{train.cleaningStatus}</td><td className="px-3 py-2">{formatDate(train.maintenanceDueDate)}</td></tr>)}{attentionTrains.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">No fleet maintenance attention is recorded.</td></tr>}</tbody></table></div>
        </section>
        <section className={panel} aria-label="Depot inspections"><div className="flex items-center gap-2"><CalendarClock className="h-5 w-5 text-blue-700" /><h2 className="text-lg font-bold text-slate-900">Inspections and maintenance events</h2></div>
          {selected.inspections.length === 0 && selected.maintenanceEvents.length === 0 ? <p className="mt-3 rounded-lg bg-slate-50 px-3 py-3 text-sm text-slate-600">No depot inspection or work-order records are available in the current data model.</p> : <div className="mt-3 space-y-2">{selected.inspections.map((item) => <RecordSummary key={item.inspectionId} id={item.inspectionId} kind="Inspection" status={item.status} when={item.scheduledAt} completedAt={item.completedAt} verified={item.verificationStatus === 'VERIFIED'} />)}{selected.maintenanceEvents.map((item) => <RecordSummary key={item.eventId} id={item.eventId} kind={item.category} status={item.status} when={item.scheduledAt} completedAt={item.completedAt} verified={item.verificationStatus === 'VERIFIED'} />)}</div>}
          <p className="mt-3 text-xs text-slate-500">New inspection and work-order persistence requires an approved schema and role-scoped Firestore contract. Existing maintenance review remains available and unchanged.</p>
        </section>
      </div>
    </section>}

    <section className={`${panel} grid gap-4 md:grid-cols-3`} aria-label="Depot workflows">
      <Workflow icon={<CalendarClock className="h-5 w-5" />} title="Schedule review" detail="Open the current simulated plan and its persisted review state." onClick={onOpenSchedulePlanning} />
      <Workflow icon={<FileText className="h-5 w-5" />} title="Depot report" detail="Review the current simulated fleet and induction report." onClick={onOpenReports} />
      <div className="rounded-xl border border-dashed border-slate-300 p-4"><p className="text-sm font-semibold text-slate-800">Persistence boundary</p><p className="mt-1 text-xs leading-relaxed text-slate-600">Current Firebase access is scoped to a single trusted depot. Multi-depot register reads, depot edits, assignment transactions, inspections, and work orders are not implemented by the existing schema.</p></div>
    </section>

    <MmtsCsvImportPreview depotId={depot.id} canWrite={canUpdateFleet} />
  </section>;
};

const Kpi: React.FC<{ label: string; value: number | string; warning?: boolean }> = ({ label, value, warning = false }) => <div className={`rounded-xl border p-3 ${warning ? 'border-amber-200 bg-amber-50' : 'border-slate-100 bg-white'}`}><p className="text-xs leading-snug text-slate-600">{label}</p><p className="mt-1 text-xl font-bold text-slate-900">{value}</p></div>;
const Metric: React.FC<{ label: string; value: number }> = ({ label, value }) => <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs leading-snug text-slate-600">{label}</p><p className="mt-1 text-2xl font-bold text-slate-900">{value}</p></div>;
const Detail: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 text-lg font-bold text-slate-900">{value}</dd></div>;
const StatusBadge: React.FC<{ status: DepotOperationalStatus }> = ({ status }) => <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-800' : status === 'INACTIVE' ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-700'}`}>{status}</span>;
const ProvenanceBadge: React.FC<{ provenance: string; verified: boolean }> = ({ provenance, verified }) => <span className={`inline-flex max-w-36 rounded-full px-2.5 py-1 text-[11px] font-semibold ${verified ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>{provenance.replaceAll('_', ' ')} · {verified ? 'VERIFIED' : 'UNVERIFIED'}</span>;

function formatDate(value: string | null | undefined): string {
  if (!value) return 'Not recorded';
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleDateString() : 'Invalid recorded date';
}
const RecordSummary: React.FC<{ id: string; kind: string; status: string; when: string | null; completedAt: string | null; verified: boolean }> = ({ id, kind, status, when, completedAt, verified }) => <div className="rounded-lg border border-slate-200 p-3"><p className="text-sm font-semibold text-slate-900">{kind} · {id}</p><p className="mt-1 text-xs text-slate-600">{status} · scheduled {formatDate(when)} · completed {formatDate(completedAt)}</p><p className="mt-1 text-xs text-slate-500">{verified ? 'Verified record' : 'Unverified record'}</p></div>;
const Workflow: React.FC<{ icon: React.ReactNode; title: string; detail: string; onClick: () => void }> = ({ icon, title, detail, onClick }) => <button type="button" onClick={onClick} className="flex min-h-24 items-start gap-3 rounded-xl border border-slate-200 p-4 text-left transition hover:border-blue-300 hover:bg-blue-50/50"><span className="text-blue-700">{icon}</span><span><span className="block text-sm font-semibold text-slate-900">{title}</span><span className="mt-1 block text-xs leading-relaxed text-slate-600">{detail}</span></span><ArrowRight className="ml-auto h-4 w-4 shrink-0 text-slate-400" /></button>;
