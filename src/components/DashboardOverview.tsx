import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Gauge,
  ShieldCheck,
  Users,
  Wrench,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DepotConfig, HourlyDemandCycle, InductionDecisionPlan, InductionScheduleRecord, TrainSet } from '../types';
import { calculateDashboardMetrics } from '../services/dashboardMetrics';
import { getFleetDataStatus, getFleetDataStatusLabel } from '../services/fleetDataStatus';
import type { FleetMaintenanceMetrics } from '../services/fleetMaintenanceMetrics';
import { demandMeasureUnitLabel, type PlanningSummary } from '../services/planningSummary';
import { HighMileageModule } from './HighMileageModule';

interface DashboardOverviewProps {
  fleet: TrainSet[];
  demandCycles: HourlyDemandCycle[];
  decision: InductionDecisionPlan;
  schedule: InductionScheduleRecord | null;
  maintenanceMetrics: FleetMaintenanceMetrics;
  planningSummary: PlanningSummary;
  depot: DepotConfig;
  selectedHour: number;
  onSelectHour: (hour: number) => void;
  onOpenFleet: () => void;
  onOpenDemandForecast: () => void;
  onOpenSchedulePlanning: () => void;
  onOpenRouteAnalysis: () => void;
  onOpenModelEvaluation: () => void;
  canUpdateFleet: boolean;
  onUpdateTrainState: (train: TrainSet) => Promise<void>;
  onOpenChatbotWithQuery: (query: string) => void;
}

const cardClass = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const actionClass = 'inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-blue-800 transition hover:bg-blue-50';

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  fleet,
  demandCycles,
  decision,
  schedule,
  maintenanceMetrics,
  planningSummary,
  depot,
  selectedHour,
  onSelectHour,
  onOpenFleet,
  onOpenDemandForecast,
  onOpenSchedulePlanning,
  onOpenRouteAnalysis,
  onOpenModelEvaluation,
  canUpdateFleet,
  onUpdateTrainState,
  onOpenChatbotWithQuery,
}) => {
  const metrics = calculateDashboardMetrics(fleet, demandCycles, decision, depot, selectedHour);
  const fleetDataStatus = getFleetDataStatus(fleet);
  const peakCycle = demandCycles.reduce<HourlyDemandCycle | null>((peak, cycle) =>
    !peak || cycle.predictedDemand > peak.predictedDemand ? cycle : peak, null);
  const capacityBelowTarget = [planningSummary.eligiblePeakDemandCoveragePercent, metrics.projectedNextHourSatisfaction]
    .some((value) => value !== null && value < 90);
  const planShortage = planningSummary.deploymentShortfall !== null && planningSummary.standbyShortfall !== null
    && (planningSummary.deploymentShortfall > 0 || planningSummary.standbyShortfall > 0);
  const capacityStatusUnavailable = planningSummary.eligiblePeakDemandCoveragePercent === null
    && metrics.projectedNextHourSatisfaction === null
    && !decision.allocationShortage;
  const fleetTrainIds = new Set(fleet.map((train) => train.trainId));
  const eligibilityAttention = (decision.eligibilityResults ?? [])
    .filter((result) => fleetTrainIds.has(result.trainId) && !result.eligibleForDeployment)
    .filter((result, index, results) => results.findIndex((candidate) => candidate.trainId === result.trainId) === index)
    .slice(0, 4);

  const selectChartHour = (state: { activeLabel?: string | number }) => {
    const cycle = demandCycles.find((item) => item.timeLabel === state.activeLabel);
    if (cycle && Number.isInteger(cycle.hour)) onSelectHour(cycle.hour);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Operations overview</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Dashboard</h1>
        </div>
        <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800">SIMULATED · {decision.timePeriod}</span>
      </header>
      <section className={cardClass} aria-labelledby="operational-alerts-title">
        <div className="mb-3 flex items-center gap-2">
          {capacityBelowTarget || planShortage
            ? <AlertTriangle className="h-5 w-5 text-amber-600" />
            : capacityStatusUnavailable ? <Gauge className="h-5 w-5 text-slate-500" /> : <CheckCircle2 className="h-5 w-5 text-emerald-600" />}
          <h2 id="operational-alerts-title" className="text-lg font-bold text-slate-900">Operational Alerts</h2>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">SIMULATED</span>
        </div>
        {capacityBelowTarget || planShortage ? (
          <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1 text-sm text-amber-950">
              {capacityBelowTarget && <p className="font-semibold">Projected available capacity is below the 90% project target.</p>}
              {planShortage && <p className="font-semibold">Current period allocation has a shortfall: {planningSummary.deploymentShortfall} deployment and {planningSummary.standbyShortfall} standby trainsets.</p>}
              {!capacityBelowTarget && planShortage && <p className="text-xs text-amber-800">Shortage reflects the current simulated period.</p>}
            </div>
            <button onClick={onOpenSchedulePlanning} className={`${actionClass} shrink-0`}>
              Review allocation <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        ) : capacityStatusUnavailable ? (
          <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">Capacity status is unavailable for this planning snapshot.</p>
        ) : (
          <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> No capacity alert in the current simulated plan.
          </p>
        )}
      </section>

      <section className={cardClass} aria-labelledby="dashboard-readiness-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 id="dashboard-readiness-title" className="text-lg font-bold text-slate-900">Planning &amp; Data Readiness</h2><p className="mt-1 text-sm text-slate-500">Current snapshot and source status</p></div>
          <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800">SIMULATED PLANNING</span>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl bg-slate-50 p-4">
            <h3 className="text-sm font-semibold text-slate-800">Planning method</h3>
            <p className="mt-2 text-sm font-bold text-slate-900">Deterministic rule-based allocator</p>
            <p className="mt-1 text-xs text-slate-600">Configured depot capacity: {depot.totalCapacity} trainsets. CP-SAT is an optional comparison; MAPPO remains offline and experimental.</p>
            <button type="button" onClick={onOpenModelEvaluation} className={`${actionClass} mt-2 px-0`}>Review evaluation <ArrowRight className="h-4 w-4" /></button>
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <h3 className="text-sm font-semibold text-slate-800">Schedule record</h3>
            <p className="mt-2 text-sm font-bold text-slate-900">{schedule ? `${schedule.currentStatus.replaceAll('_', ' ')} · v${schedule.currentVersionNumber}` : 'No saved schedule'}</p>
            <p className="mt-1 text-xs text-slate-600">{schedule ? 'Simulated lifecycle record; not a dispatch authorization.' : 'The current allocation remains a planning snapshot.'}</p>
            <button type="button" onClick={onOpenSchedulePlanning} className={`${actionClass} mt-2 px-0`}>Open schedule planning <ArrowRight className="h-4 w-4" /></button>
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <h3 className="text-sm font-semibold text-slate-800">Demand input</h3>
            <p className="mt-2 text-sm font-bold text-slate-900">{planningSummary.demandProvenance.replaceAll('_', ' ')}</p>
            <p className="mt-1 text-xs text-slate-600">{planningSummary.demandMeasure.replaceAll('_', ' ')} · {planningSummary.demandMethod.replaceAll('_', ' ')}</p>
            <button type="button" onClick={onOpenDemandForecast} className={`${actionClass} mt-2 px-0`}>Review demand sources <ArrowRight className="h-4 w-4" /></button>
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <h3 className="text-sm font-semibold text-slate-800">Data readiness</h3>
            <p className="mt-2 text-sm font-bold text-slate-900">Fleet · {getFleetDataStatusLabel(fleetDataStatus)}</p>
            <p className="mt-1 text-xs text-slate-600">Verified MMTS passenger observations: not loaded. HMRL GTFS is a separate metro network; BMRCL is a separate station-entry proxy.</p>
            <button type="button" onClick={onOpenRouteAnalysis} className={`${actionClass} mt-2 px-0`}>Open route analysis <ArrowRight className="h-4 w-4" /></button>
          </div>
        </div>
      </section>

      <section aria-labelledby="dashboard-kpis-title">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="dashboard-kpis-title" className="text-lg font-bold text-slate-900">Key Operational Indicators</h2>
          <span className="text-xs text-slate-500">Current simulated period</span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <article className={cardClass}>
            <div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-600">Eligible Fleet</p><ShieldCheck className="h-5 w-5 text-blue-700" /></div>
            <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">{planningSummary.eligibleTrainCount ?? '—'}<span className="ml-1 text-base font-medium text-slate-500">/ {planningSummary.totalFleetCount}</span></p>
            <p className="mt-1 text-sm text-slate-500">Trainsets eligible for this period</p>
          </article>
          <article className={cardClass}>
            <div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-600">Deployment &amp; Standby</p><Gauge className="h-5 w-5 text-blue-700" /></div>
            <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">{planningSummary.deployedTrainCount ?? '—'}<span className="mx-1 text-base font-medium text-slate-400">/</span>{planningSummary.standbyTrainCount ?? '—'}</p>
            <p className="mt-1 text-sm text-slate-500">Deployed / standby trainsets · simulated allocation</p>
          </article>
          <article className={cardClass}>
            <div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-600">Peak Passenger Demand</p><Users className="h-5 w-5 text-blue-700" /></div>
            <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">{planningSummary.peakPassengerDemand?.toLocaleString() ?? '—'}<span className="ml-1 text-base font-medium text-slate-500">{demandMeasureUnitLabel(planningSummary.demandMeasure)}</span></p>
            <p className="mt-1 text-sm text-slate-500">{planningSummary.demandProvenance} scenario peak{peakCycle ? ` · ${peakCycle.timeLabel}` : ''}</p>
          </article>
          <article className={cardClass}>
            <div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-600">Maintenance Due</p><Wrench className="h-5 w-5 text-amber-700" /></div>
            <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">{fleet.length > 0 ? maintenanceMetrics.maintenanceMarkedDueCount : '—'}</p>
            <p className="mt-1 text-sm text-slate-500">Marked DUE · {maintenanceMetrics.maintenanceMarkedOverdueCount} marked OVERDUE</p>
          </article>
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="fleet-readiness-title">
        <div>
          <div><h2 id="fleet-readiness-title" className="text-lg font-bold text-slate-900">Fleet Readiness</h2><p className="mt-1 text-sm text-slate-500">Maintenance summary · project threshold only</p></div>
        </div>
        <HighMileageModule fleet={fleet} depot={depot} maintenanceMetrics={maintenanceMetrics} canUpdateFleet={canUpdateFleet} onUpdateTrainState={onUpdateTrainState} onOpenChatbotWithQuery={onOpenChatbotWithQuery} compact onViewFleet={onOpenFleet} />
      </section>

      <section className={cardClass} aria-labelledby="demand-capacity-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 id="demand-capacity-title" className="text-lg font-bold text-slate-900">Passenger Demand &amp; Capacity</h2><p className="mt-1 text-sm text-slate-500">Synthetic scenario profile · passenger demand is not train occupancy</p></div>
          <button onClick={onOpenDemandForecast} className={actionClass}>Demand Forecast <ArrowRight className="h-4 w-4" /></button>
        </div>
        <div className="mt-4 h-64 w-full sm:h-72" role="img" aria-label="Synthetic passenger demand and train capacity across the 24-hour operating cycle">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={demandCycles} onClick={selectChartHour} margin={{ top: 12, right: 14, left: 0, bottom: 2 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="timeLabel" tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} />
              <YAxis yAxisId="demand" tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} width={44} tickFormatter={(value: number) => `${Math.round(value / 1000)}k`} />
              <Tooltip formatter={(value, name) => [Number(value).toLocaleString(), name]} labelFormatter={(label) => `Period ${label}`} />
              <Legend wrapperStyle={{ paddingTop: 8, fontSize: 12 }} />
              <Area yAxisId="demand" type="monotone" dataKey="predictedDemand" name="Scenario passenger demand" stroke="#2563eb" strokeWidth={2} fill="#bfdbfe" fillOpacity={0.6} />
              <Line yAxisId="demand" type="monotone" dataKey="carryingCapacity" name="Inducted capacity" stroke="#0f766e" strokeWidth={2} dot={false} />
              {peakCycle && <ReferenceDot yAxisId="demand" x={peakCycle.timeLabel} y={peakCycle.predictedDemand} r={5} fill="#b45309" stroke="#fff" strokeWidth={2} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm text-slate-600">
          <span>Peak period: <strong className="text-slate-900">{peakCycle?.timeLabel ?? '—'}</strong> · selected: <strong className="text-slate-900">{String(selectedHour).padStart(2, '0')}:00</strong></span>
          <button onClick={onOpenSchedulePlanning} className={actionClass}>Open Schedule Planning <ArrowRight className="h-4 w-4" /></button>
        </div>
      </section>

      <section className={cardClass} aria-labelledby="recent-attention-title">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="recent-attention-title" className="text-lg font-bold text-slate-900">Recent Operational Attention</h2><button onClick={onOpenFleet} className={actionClass}>Fleet details <ArrowRight className="h-4 w-4" /></button></div>
        {eligibilityAttention.length > 0 ? (
          <ul className="mt-3 divide-y divide-slate-100">
            {eligibilityAttention.map((result) => <li key={result.trainId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"><span className="font-semibold text-slate-900">{result.trainId}</span><span className="min-w-0 flex-1 text-slate-600">{result.rejectionReasons[0]?.message ?? 'Not eligible for deployment in the selected period.'}</span></li>)}
          </ul>
        ) : !decision.eligibilityResults || decision.eligibilityResults.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">Eligibility evidence is not available for this snapshot.</p>
        ) : (
          <p className="mt-3 text-sm text-slate-500">No additional fleet eligibility issues for this period.</p>
        )}
      </section>
    </div>
  );
};
