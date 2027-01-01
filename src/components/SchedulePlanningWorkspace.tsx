import React from 'react';
import { CalendarClock, CheckCircle2, CircleHelp, ShieldAlert, TrainFront } from 'lucide-react';
import type {
  DepotConfig,
  HourlyDemandCycle,
  InductionDecisionPlan,
  InductionScheduleRecord,
  InductionScheduleVersion,
  ScheduleLifecycleAction,
  TrainSet,
} from '../types';
import { DemandChart } from './DemandChart';
import { InductionOutputView } from './InductionOutputView';
import { ScheduleTimetableImportPanel } from './ScheduleTimetableImportPanel';
import type { FleetMaintenanceMetrics } from '../services/fleetMaintenanceMetrics';
import type { PlanningSummary } from '../services/planningSummary';

interface SchedulePlanningWorkspaceProps {
  fleet: TrainSet[];
  demandCycles: HourlyDemandCycle[];
  currentCycle: HourlyDemandCycle;
  decision: InductionDecisionPlan;
  maintenanceMetrics: FleetMaintenanceMetrics;
  planningSummary: PlanningSummary;
  depot: DepotConfig;
  selectedHour: number;
  onSelectHour: (hour: number) => void;
  schedule: InductionScheduleRecord | null;
  scheduleVersions: InductionScheduleVersion[];
  scheduleWritePending: boolean;
  canPersistSchedule: boolean;
  canCreateSchedule: boolean;
  schedulePersistenceSource: 'LOCAL_DEMO' | 'FIRESTORE' | 'NONE';
  savedScheduleIsCurrent: boolean | null;
  scheduleWriteError: string | null;
  onCreateSchedule: () => void;
  onScheduleAction: (action: ScheduleLifecycleAction, details?: { reviewNote?: string; rejectionReason?: string }) => void;
  onExecuteNextPeriod: () => void;
  onSimulateScenario: (scenario: 'surge' | 'breakdown' | 'normal') => void;
  isSimulating: boolean;
  onOpenReports: () => void;
  decisionSource?: 'RULE-BASED' | 'MAPPO';
}

const surface = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const metric = 'rounded-xl border border-slate-200 bg-slate-50/70 p-4';

function assignmentFor(trainId: string, decision: InductionDecisionPlan): string {
  if (decision.deployedTrainIds.includes(trainId)) return 'DEPLOY';
  if (decision.standbyTrainIds.includes(trainId)) return 'STANDBY';
  if (decision.maintenanceTrainIds.includes(trainId)) return 'MAINTENANCE';
  return 'UNASSIGNED';
}

export const SchedulePlanningWorkspace: React.FC<SchedulePlanningWorkspaceProps> = ({
  fleet,
  demandCycles,
  currentCycle,
  decision,
  maintenanceMetrics,
  planningSummary,
  depot,
  selectedHour,
  onSelectHour,
  schedule,
  scheduleVersions,
  scheduleWritePending,
  canPersistSchedule,
  canCreateSchedule,
  schedulePersistenceSource,
  savedScheduleIsCurrent,
  scheduleWriteError,
  onCreateSchedule,
  onScheduleAction,
  onExecuteNextPeriod,
  onSimulateScenario,
  isSimulating,
  onOpenReports,
  decisionSource = 'RULE-BASED',
}) => {
  const eligibility = new Map((decision.eligibilityResults ?? []).map((result) => [result.trainId, result]));
  const resultsAvailable = decision.eligibilityResults !== undefined;
  const eligibleCount = planningSummary.eligibleTrainCount;
  const blockedTrains = fleet.filter((train) => {
    const result = eligibility.get(train.trainId);
    return result && !result.eligibleForDeployment;
  });
  const projectedCapacity = planningSummary.allocatedFleetCapacity;
  const allocationStatus = planningSummary.deploymentShortfall === null || planningSummary.standbyShortfall === null
    ? null
    : planningSummary.deploymentShortfall > 0 || planningSummary.standbyShortfall > 0 ? 'SHORTAGE' : 'FEASIBLE';

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Schedule Planning</h1>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800"><CalendarClock className="h-4 w-4" />SIMULATED</span>
      </header>

      <section className={surface} aria-labelledby="schedule-overview-title">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div><h2 id="schedule-overview-title" className="text-xl font-bold text-slate-900">Schedule Overview</h2><p className="mt-1 text-sm text-slate-500">Operating period · {decision.timePeriod}</p></div>
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${allocationStatus === 'SHORTAGE' ? 'bg-amber-100 text-amber-900' : allocationStatus === 'FEASIBLE' ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-700'}`}>{allocationStatus ?? 'STATUS UNAVAILABLE'}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <article className={metric}><p className="text-sm font-medium text-slate-600">Forecasted demand</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{planningSummary.forecastedPassengerDemand?.toLocaleString() ?? '—'}</p><p className="text-xs text-slate-500">{planningSummary.demandProvenance} · {planningSummary.demandMeasure.toLowerCase().replaceAll('_', ' ')}</p></article>
          <article className={metric}><p className="text-sm font-medium text-slate-600">Eligible fleet</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{eligibleCount ?? '—'}<span className="text-sm font-medium text-slate-500"> / {fleet.length}</span></p><p className="text-xs text-slate-500">Deployment eligibility evidence</p></article>
          <article className={metric}><p className="text-sm font-medium text-slate-600">Allocated trains</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{planningSummary.deployedTrainCount ?? '—'}</p><p className="text-xs text-slate-500">Rule-based proposal</p></article>
          <article className={metric}><p className="text-sm font-medium text-slate-600">Allocated capacity</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{projectedCapacity?.toLocaleString() ?? '—'}</p><p className="text-xs text-slate-500">{planningSummary.deployedTrainCount ?? '—'} trains × {planningSummary.effectivePassengerCapacityPerTrain?.toLocaleString() ?? '—'} effective passengers/train</p></article>
          <article className={metric}><p className="text-sm font-medium text-slate-600">Allocation status</p><p className={`mt-1 text-lg font-bold ${allocationStatus === 'SHORTAGE' ? 'text-amber-800' : 'text-slate-900'}`}>{allocationStatus ?? 'Unavailable'}</p><p className="text-xs text-slate-500">{planningSummary.deploymentShortfall !== null && planningSummary.standbyShortfall !== null ? `${planningSummary.deploymentShortfall} deployment · ${planningSummary.standbyShortfall} standby short` : 'Shortage data unavailable'}</p></article>
        </div>
        <p className="mt-3 text-xs text-slate-500">Measure: {planningSummary.demandProvenance.toLowerCase().replaceAll('_', ' ')} · {planningSummary.demandMeasure.toLowerCase().replaceAll('_', ' ')} · not occupancy.</p>
      </section>

      <section aria-labelledby="demand-induction-title">
        <div className="mb-3"><h2 id="demand-induction-title" className="text-xl font-bold text-slate-900">Demand vs. Train Induction</h2></div>
        <DemandChart data={demandCycles} selectedHour={selectedHour} onSelectHour={onSelectHour} showTitle={false} />
      </section>

      <ScheduleTimetableImportPanel />

      <section className={surface} aria-labelledby="deployment-planning-title">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div><h2 id="deployment-planning-title" className="text-xl font-bold text-slate-900">Train Deployment Planning</h2><p className="mt-1 text-sm text-slate-500">Current fleet and {decisionSource === 'MAPPO' ? 'MAPPO proposal' : 'allocator result'} · {decision.timePeriod}</p></div>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${decisionSource === 'MAPPO' ? 'bg-indigo-50 text-indigo-800' : 'bg-blue-50 text-blue-800'}`}><TrainFront className="h-4 w-4" />{decisionSource}</span>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[850px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3">Train ID</th><th className="px-4 py-3">Eligibility</th><th className="px-4 py-3">Availability · recorded status</th><th className="px-4 py-3">Recommendation</th><th className="px-4 py-3">Period</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {fleet.map((train) => {
                const result = eligibility.get(train.trainId);
                const assignment = assignmentFor(train.trainId, decision);
                return <tr key={train.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3 font-mono font-semibold text-slate-900">{train.trainId}</td>
                  <td className="px-4 py-3">{result ? <span className={`inline-flex items-center gap-1.5 font-semibold ${result.eligibleForDeployment ? 'text-emerald-800' : 'text-rose-800'}`}>{result.eligibleForDeployment ? <CheckCircle2 className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}{result.eligibleForDeployment ? 'Eligible' : 'Ineligible'}</span> : <span className="inline-flex items-center gap-1.5 text-slate-500"><CircleHelp className="h-4 w-4" />Unavailable</span>}</td>
                  <td className="px-4 py-3 text-slate-700">{train.operationalStatus ?? 'UNKNOWN'}<span className="ml-1 text-xs text-slate-400">· recorded {train.currentStatus}</span></td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${assignment === 'DEPLOY' ? 'bg-emerald-50 text-emerald-800' : assignment === 'STANDBY' ? 'bg-amber-50 text-amber-800' : assignment === 'MAINTENANCE' ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-700'}`}>{assignment}</span></td>
                  <td className="px-4 py-3 text-slate-600">{decision.timePeriod}</td>
                </tr>;
              })}
              {fleet.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No fleet records available.</td></tr>}
            </tbody>
          </table>
        </div>
        {decision.standbyTrainIds.length > 0 && <p className="mt-3 text-sm text-slate-600">Standby: <span className="font-semibold text-slate-900">{decision.standbyTrainIds.join(', ')}</span></p>}
      </section>

      <section className={surface} aria-labelledby="scheduling-constraints-title">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 id="scheduling-constraints-title" className="text-xl font-bold text-slate-900">Scheduling Constraints</h2><span className="text-sm font-semibold text-slate-700">{resultsAvailable ? `${eligibleCount ?? 0} eligible · ${blockedTrains.length} blocked · ${maintenanceMetrics.maintenanceEligibilityBlockedCount} maintenance-blocked · ${maintenanceMetrics.maintenanceHoldingCount} holding` : 'Eligibility evidence unavailable'}</span></div>
        {!resultsAvailable ? <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status">This plan does not include per-train eligibility evidence. No constraint result is inferred.</p> : blockedTrains.length === 0 ? <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">No deployment-blocking eligibility results for this period.</p> : <div className="space-y-2">{blockedTrains.map((train) => {
          const reasons = eligibility.get(train.trainId)?.rejectionReasons ?? [];
          return <article key={train.id} className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 sm:flex sm:items-start sm:justify-between sm:gap-4"><h3 className="shrink-0 font-mono text-sm font-bold text-slate-900">{train.trainId}</h3><ul className="mt-1 space-y-1 text-sm text-amber-950 sm:mt-0 sm:flex-1">{reasons.length > 0 ? reasons.map((reason, index) => <li key={`${reason.code}-${index}`}>{reason.message}</li>) : <li>Not eligible for this deployment period.</li>}</ul></article>;
        })}</div>}
      </section>

      <section className={surface} aria-labelledby="proposed-schedule-title">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 id="proposed-schedule-title" className="text-xl font-bold text-slate-900">Proposed Schedule</h2><span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800">SIMULATED PLAN</span></div>
        <dl className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <div><dt className="text-slate-500">Operating period</dt><dd className="mt-1 font-semibold text-slate-900">{planningSummary.selectedOperatingPeriodLabel}</dd></div>
          <div><dt className="text-slate-500">Deployment proposal</dt><dd className="mt-1 font-semibold text-slate-900">{decision.deployedTrainIds.join(', ') || 'None'}</dd></div>
          <div><dt className="text-slate-500">Standby proposal</dt><dd className="mt-1 font-semibold text-slate-900">{decision.standbyTrainIds.join(', ') || 'None'}</dd></div>
          <div><dt className="text-slate-500">Unassigned fleet</dt><dd className="mt-1 font-semibold text-slate-900">{planningSummary.unassignedTrainCount ?? '—'} trainsets</dd></div>
        </dl>
        {allocationStatus === 'SHORTAGE' && <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">Shortfall: {planningSummary.deploymentShortfall} deployment · {planningSummary.standbyShortfall} standby trainsets.</p>}
      </section>

      <section aria-labelledby="schedule-review-title" className="space-y-3">
        <h2 id="schedule-review-title" className="text-xl font-bold text-slate-900">Schedule Review &amp; Simulation</h2>
        <InductionOutputView
          decision={decision}
          currentCycle={currentCycle}
          fleet={fleet}
          schedule={schedule}
          scheduleVersions={scheduleVersions}
          scheduleWritePending={scheduleWritePending}
          canPersistSchedule={canPersistSchedule}
          canCreateSchedule={canCreateSchedule}
          schedulePersistenceSource={schedulePersistenceSource}
          savedScheduleIsCurrent={savedScheduleIsCurrent}
          scheduleWriteError={scheduleWriteError}
          onCreateSchedule={onCreateSchedule}
          onScheduleAction={onScheduleAction}
          onExecuteNextPeriod={onExecuteNextPeriod}
          onSimulateScenario={onSimulateScenario}
          isSimulating={isSimulating}
          onOpenReports={onOpenReports}
        />
      </section>
    </div>
  );
};
