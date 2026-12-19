import React, { useState } from 'react';
import {
  TrainSet,
  InductionDecisionPlan,
  HourlyDemandCycle,
  InductionScheduleRecord,
  InductionScheduleVersion,
  ScheduleLifecycleAction,
} from '../types';
import {
  CheckCircle2,
  AlertTriangle,
  Wrench,
  ShieldAlert,
  ArrowRight,
  Sparkles,
  Zap,
  Clock,
  Compass,
  Layers,
  HelpCircle,
  FileText,
} from 'lucide-react';
import { getFleetDataStatus } from '../services/fleetDataStatus';

interface InductionOutputViewProps {
  decision: InductionDecisionPlan;
  currentCycle: HourlyDemandCycle;
  fleet: TrainSet[];
  schedule: InductionScheduleRecord | null;
  scheduleVersions: InductionScheduleVersion[];
  scheduleWritePending: boolean;
  canPersistSchedule: boolean;
  scheduleWriteError: string | null;
  onCreateSchedule: () => void;
  onScheduleAction: (action: ScheduleLifecycleAction, details?: { reviewNote?: string; rejectionReason?: string }) => void;
  onExecuteNextPeriod: () => void;
  onSimulateScenario: (scenario: 'surge' | 'breakdown' | 'normal') => void;
  isSimulating?: boolean;
  onOpenReports?: () => void;
}

export const InductionOutputView: React.FC<InductionOutputViewProps> = ({
  decision,
  currentCycle,
  fleet,
  schedule,
  scheduleVersions,
  scheduleWritePending,
  canPersistSchedule,
  scheduleWriteError,
  onCreateSchedule,
  onScheduleAction,
  onExecuteNextPeriod,
  onSimulateScenario,
  isSimulating,
  onOpenReports,
}) => {
  const [reviewNote, setReviewNote] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const currentVersion = scheduleVersions.find((version) => version.id === schedule?.currentVersionId) ?? null;
  const snapshotPlan = currentVersion?.plan;
  const deployedTrains = fleet.filter((t) => decision.deployedTrainIds.includes(t.trainId));
  const standbyTrains = fleet.filter((t) => decision.standbyTrainIds.includes(t.trainId));
  const maintenanceTrains = fleet.filter((t) => decision.maintenanceTrainIds.includes(t.trainId));
  const shortage = decision.allocationShortage;
  const fleetDataStatus = getFleetDataStatus(fleet);
  const isVerifiedFleet = fleetDataStatus === 'VERIFIED';

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5 shadow-sm" aria-label="Simulated schedule review lifecycle">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex rounded-full border border-indigo-200 bg-white px-3 py-1 text-[10px] font-bold tracking-wide text-indigo-800">SIMULATED REVIEW</div>
            <h3 className="mt-2 text-sm font-bold text-slate-900">Schedule review lifecycle</h3>
            <p className="mt-1 max-w-3xl text-[10px] leading-relaxed text-slate-600">This records a prototype review of a simulated allocation. Approval is not real depot-manager authorization and does not dispatch or execute trains. Reviewer identity is demonstration metadata only.</p>
          </div>
          <div className="flex items-center gap-2"><span className={`rounded-full px-2 py-1 text-[9px] font-bold ${canPersistSchedule ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{canPersistSchedule ? 'FIRESTORE WRITE CLAIM' : 'LOCAL · NOT SAVED'}</span><button onClick={onCreateSchedule} disabled={scheduleWritePending || !canPersistSchedule} className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-[10px] font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50">{schedule ? 'Save current plan as a new schedule' : 'Save generated plan'}</button></div>
        </div>

        {scheduleWriteError && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] text-rose-800">{scheduleWriteError}</p>}
        {scheduleWritePending && <p role="status" className="mt-3 text-[10px] text-indigo-700">Saving this simulated lifecycle action…</p>}

        {!schedule && <p className="mt-3 rounded-lg bg-white/80 p-3 text-[10px] text-slate-600">The current generated allocation is not yet saved to a review record. Save it to create version 1 in GENERATED status.</p>}

        {schedule && <div className="mt-4 rounded-xl border border-indigo-100 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-slate-900">Current status: <span className="text-indigo-800">{schedule.currentStatus}</span>{schedule.currentVersionNumber ? ` · Version ${schedule.currentVersionNumber}` : ''}</p>
            <p className="font-mono text-[9px] text-slate-500">Schedule {schedule.id}</p>
          </div>
          {snapshotPlan ? <div className="mt-3 grid gap-2 text-[10px] text-slate-700 sm:grid-cols-2 lg:grid-cols-4">
            <p><b>Period:</b> {snapshotPlan.timePeriod}<br /><b>Generated:</b> {snapshotPlan.timestamp}</p>
            <p><b>Planning demand:</b> {snapshotPlan.predictedDemand.toLocaleString()}<br /><b>Deployment target:</b> {snapshotPlan.requiredTrains}</p>
            <p><b>Eligibility/shortage:</b> {snapshotPlan.allocationShortage?.status ?? 'Recorded in snapshot'}<br /><b>Look-ahead:</b> {snapshotPlan.lookaheadScore}%</p>
            <p><b>Version action:</b> {currentVersion.action}<br /><b>Recorded by:</b> {currentVersion.actor.actorLabel} (unverified label)</p>
          </div> : <p className="mt-2 text-[10px] text-amber-800">Loading the full saved plan snapshot…</p>}
          {snapshotPlan && <div className="mt-3 grid gap-2 text-[10px] sm:grid-cols-3">
            <p><b>Deployment candidates:</b> {snapshotPlan.deployedTrainIds.join(', ') || 'None'}</p>
            <p><b>Standby candidates:</b> {snapshotPlan.standbyTrainIds.join(', ') || 'None'}</p>
            <p><b>Maintenance category:</b> {snapshotPlan.maintenanceTrainIds.join(', ') || 'None'}</p>
          </div>}
          {snapshotPlan?.allocationShortage && <p className="mt-2 text-[9px] text-slate-700"><b>Quota / shortage:</b> {snapshotPlan.allocationShortage.deployedTrains}/{snapshotPlan.allocationShortage.requiredTrains} deployment · {snapshotPlan.allocationShortage.standbyAssigned}/{snapshotPlan.allocationShortage.standbyTarget} standby · {snapshotPlan.allocationShortage.missingDeploymentTrains} deployment short · {snapshotPlan.allocationShortage.missingStandbyTrains} standby short.</p>}
          {snapshotPlan?.trainRequirement && <p className="mt-2 text-[9px] text-slate-700"><b>Recorded assumptions:</b> effective capacity {snapshotPlan.trainRequirement.effectivePassengerCapacityPerTrain.toLocaleString()} per train · standby target {snapshotPlan.trainRequirement.configuredStandbyTrains}.</p>}
          {snapshotPlan?.demandForecast && <p className="mt-2 text-[9px] text-slate-700"><b>Demand provenance:</b> {snapshotPlan.demandForecast.dataProvenance} · method {snapshotPlan.demandForecast.method} · model {snapshotPlan.demandForecast.modelName}{snapshotPlan.demandForecast.warnings.length > 0 ? ` · warnings: ${snapshotPlan.demandForecast.warnings.join(' ')}` : ''}</p>}
          {snapshotPlan && Object.keys(snapshotPlan.rationale).length > 0 && <details className="mt-2 text-[9px] text-slate-700"><summary className="cursor-pointer font-semibold">Saved per-train rationale ({Object.keys(snapshotPlan.rationale).length})</summary><ul className="mt-1 space-y-0.5">{Object.entries(snapshotPlan.rationale).map(([trainId, reason]) => <li key={trainId}><b>{trainId}:</b> {reason}</li>)}</ul></details>}
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[9px] leading-relaxed text-amber-900">Review assumptions and limitations: demand and capacity assumptions come from the saved simulated plan; current fleet records may be demo or unverified. This workflow makes no safety certification, operational-readiness, or dispatch claim.</p>
        </div>}

        {schedule && schedule.currentStatus === 'GENERATED' && <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-56 flex-1 text-[9px] font-semibold text-slate-600">Optional review note<textarea value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} maxLength={500} rows={2} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-[10px] font-normal" /></label>
          <button onClick={() => onScheduleAction('SUBMIT_FOR_REVIEW', { reviewNote })} disabled={scheduleWritePending || !canPersistSchedule} className="rounded-lg bg-indigo-700 px-3 py-2 text-[10px] font-bold text-white disabled:opacity-50">Submit for review</button>
        </div>}

        {schedule && schedule.currentStatus === 'UNDER_REVIEW' && <div className="mt-3 space-y-2">
          <label className="block text-[9px] font-semibold text-slate-600">Review note<textarea value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} maxLength={500} rows={2} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-[10px] font-normal" /></label>
          <label className="block text-[9px] font-semibold text-slate-600">Rejection reason (required to reject)<textarea value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} maxLength={500} rows={2} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-[10px] font-normal" /></label>
          <div className="flex flex-wrap gap-2"><button onClick={() => onScheduleAction('APPROVE', { reviewNote })} disabled={scheduleWritePending || !canPersistSchedule} className="rounded-lg bg-emerald-700 px-3 py-2 text-[10px] font-bold text-white disabled:opacity-50">Record simulated approval</button><button onClick={() => onScheduleAction('REJECT', { reviewNote, rejectionReason })} disabled={scheduleWritePending || !canPersistSchedule || !rejectionReason.trim()} className="rounded-lg bg-rose-700 px-3 py-2 text-[10px] font-bold text-white disabled:opacity-50">Reject with reason</button></div>
        </div>}

        {schedule && schedule.currentStatus === 'REJECTED' && <div className="mt-3 rounded-lg bg-rose-50 p-3 text-[10px] text-rose-900">
          <p>The rejected version remains in history. Revise by regenerating with the current period/scenario controls; no manual train-allocation editing is available.</p>
          <button onClick={() => onScheduleAction('REVISE')} disabled={scheduleWritePending || !canPersistSchedule} className="mt-2 rounded-lg border border-rose-200 bg-white px-3 py-2 font-bold text-rose-800 disabled:opacity-50">Save current simulation as a new GENERATED revision</button>
        </div>}

        {schedule?.currentStatus === 'APPROVED' && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-[10px] text-emerald-900">A simulated approval record exists. The schedule remains unexecuted and undispatched.</p>}

        {schedule && <div className="mt-4 border-t border-indigo-100 pt-3">
          <h4 className="text-[10px] font-bold uppercase tracking-wide text-slate-700">Version and decision history</h4>
          {scheduleVersions.length === 0 ? <p className="mt-2 text-[10px] text-slate-500">Loading saved versions…</p> : <ol className="mt-2 space-y-2">{scheduleVersions.map((version) => <li key={version.id} className="rounded-lg border border-slate-100 bg-white p-2.5 text-[9px] text-slate-600">
            <div className="flex flex-wrap justify-between gap-2"><b className="text-slate-800">v{version.versionNumber} · {version.status} · {version.action}</b><span>{version.createdAt}</span></div>
            <p>Actor label: {version.actor.actorLabel} (not verified) · Period {version.plan.timePeriod} · demand {version.plan.predictedDemand.toLocaleString()} · deployment {version.plan.deployedTrainIds.length} · standby {version.plan.standbyTrainIds.length}</p>
            {version.reviewNote && <p><b>Review note:</b> {version.reviewNote}</p>}
            {version.rejectionReason && <p className="text-rose-800"><b>Rejection reason:</b> {version.rejectionReason}</p>}
            {version.changedPlanFields.length > 0 && <p><b>Changed plan fields:</b> {version.changedPlanFields.join(', ')}</p>}
          </li>)}</ol>}
        </div>}
      </section>

      {/* Primary Output Banner with soft pastel gradient */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-sky-50 via-slate-50 to-indigo-50 border border-sky-200/80 p-5 sm:p-6 shadow-sm shadow-sky-100/60">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white border border-sky-200 text-sky-800 text-xs font-semibold shadow-xs">
              <Sparkles className="h-3.5 w-3.5 text-sky-600" />
              <span>{isVerifiedFleet ? 'Rule-Based Fleet Allocation' : 'Illustrative Rule-Based Allocation'} &bull; Period {decision.timePeriod}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-800 tracking-tight flex items-center gap-2">
              {isVerifiedFleet ? 'Eligibility-Filtered Fleet Allocation' : 'Illustrative Fleet Allocation'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-2xl leading-relaxed">
              Deterministic rule-based selection using the current fleet records. It does not dispatch trains or approve a schedule.
            </p>
          </div>

          {/* Quick Scenario Controls in pastel styling */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onSimulateScenario('normal')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-xs transition"
            >
              Normal Schedule
            </button>
            <button
              onClick={() => onSimulateScenario('surge')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 transition"
            >
              Demand Surge (+30%)
            </button>
            <button
              onClick={() => onSimulateScenario('breakdown')}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 transition"
            >
              Simulate Failure (T-101)
            </button>
            {onOpenReports && (
              <button
                onClick={onOpenReports}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 transition"
                title="Open Administrative Reports & Export PDF"
              >
                <FileText className="h-3.5 w-3.5 text-indigo-600" />
                <span>Export Report PDF</span>
              </button>
            )}
            <button
              onClick={onExecuteNextPeriod}
              disabled={isSimulating}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold bg-sky-500 hover:bg-sky-400 text-white shadow-md shadow-sky-200 transition disabled:opacity-50"
            >
              <Zap className="h-3.5 w-3.5" />
              <span>{isSimulating ? 'Recomputing plan...' : 'Simulate Next Period'}</span>
            </button>
          </div>
        </div>

        {shortage?.status === 'SHORTAGE' && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900" role="status">
            <strong>Allocation shortage:</strong>{' '}
            {shortage.missingDeploymentTrains > 0 && `${shortage.missingDeploymentTrains} deployment train(s) missing. `}
            {shortage.missingStandbyTrains > 0 && `${shortage.missingStandbyTrains} standby train(s) below target.`}
            {' '}No ineligible train was assigned.
          </div>
        )}

        {/* 3 Pillar Summary Counters in pastel tones */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mt-5">
          <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-200 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider block">
                1. DEPLOYMENT CANDIDATES
              </span>
              <div className="text-2xl font-black text-slate-800 mt-1">
                {deployedTrains.length}{' '}
                <span className="text-xs font-normal text-emerald-700">
                  / {decision.requiredTrains} required sets
                </span>
              </div>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-100 border border-emerald-300 flex items-center justify-center text-emerald-700">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </div>

          <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-200 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-amber-800 uppercase tracking-wider block">
                2. STANDBY CANDIDATES
              </span>
              <div className="text-2xl font-black text-slate-800 mt-1">
                {standbyTrains.length}{' '}
                <span className="text-xs font-normal text-amber-700">eligible in current data</span>
              </div>
            </div>
            <div className="h-10 w-10 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-700">
              <Zap className="h-5 w-5" />
            </div>
          </div>

          <div className="p-4 rounded-xl bg-rose-50/80 border border-rose-200 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-rose-800 uppercase tracking-wider block">
                3. MAINTENANCE CATEGORY
              </span>
              <div className="text-2xl font-black text-slate-800 mt-1">
                {maintenanceTrains.length}{' '}
                <span className="text-xs font-normal text-rose-700">records in maintenance category</span>
              </div>
            </div>
            <div className="h-10 w-10 rounded-xl bg-rose-100 border border-rose-300 flex items-center justify-center text-rose-700">
              <Wrench className="h-5 w-5" />
            </div>
          </div>
        </div>
      </div>

      {/* One-Step Look-Ahead Impact Card in crisp white with pastel accents */}
      <div className="rounded-2xl bg-white border border-sky-100 p-5 sm:p-6 shadow-sm shadow-sky-100/50 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Compass className="h-5 w-5 text-sky-600" />
            <h3 className="text-base font-bold text-slate-800">One-Step Look-Ahead Feasibility Analysis</h3>
          </div>
          <span className="text-xs text-slate-500">
            Downstream Projection for Period <span className="text-sky-700 font-mono font-bold">t+1</span>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="p-3.5 rounded-xl bg-sky-50/60 border border-sky-100">
            <span className="text-xs text-slate-500 block mb-1">Future Fleet Readiness Score</span>
            <div className="flex items-center gap-2">
              <div className="text-2xl font-black text-sky-800 font-mono">{decision.lookaheadScore}%</div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-white text-sky-800 border border-sky-200 font-semibold">
                {decision.lookaheadScore >= 80 ? 'Optimal Reserve' : 'Deficit Risk'}
              </span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-100">
            <span className="text-xs text-slate-500 block mb-1">Healthy Reserve Margin</span>
            <div className="text-2xl font-black text-emerald-700 font-mono">
              +{decision.futureReserveMargin}{' '}
              <span className="text-xs font-normal text-slate-500 font-sans">spare sets</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <span className="text-xs text-slate-500 block mb-1">Projected Downstream Deficit</span>
            <div className="text-2xl font-black text-slate-800 font-mono">
              {decision.lookaheadProjectedDeficit === 0 ? (
                <span className="text-emerald-700 font-bold">None (0 sets)</span>
              ) : (
                <span className="text-rose-700 font-bold">-{decision.lookaheadProjectedDeficit} sets</span>
              )}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-purple-50/60 border border-purple-100">
            <span className="text-xs text-slate-500 block mb-1">Prototype Allocation Score</span>
            <div className="text-2xl font-black text-purple-800 font-mono">
              {decision.reward > 0 ? `+${decision.reward}` : decision.reward} pts
            </div>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2.5">
          <Layers className="h-4 w-4 text-sky-600 flex-shrink-0 mt-0.5" />
          <p>
            <strong className="text-slate-800">Look-ahead projection:</strong> The prototype projects {decision.futureReserveMargin} uncommitted healthy train sets and {decision.lookaheadProjectedDeficit} train(s) of downstream deficit for t+1. SIMULATED; not a safety guarantee.
          </p>
        </div>
      </div>

      {/* Train-by-Train Allocation & Rationale Grid */}
      <div className="rounded-2xl bg-white border border-sky-100 p-5 sm:p-6 shadow-sm shadow-sky-100/50 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
            <Layers className="h-4 w-4 text-sky-600" />
            Train Set Allocation Breakdown & Decision Explanations
          </h3>
          <span className="text-xs text-slate-500 font-medium">Total Fleet: {fleet.length} Train Sets</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {fleet.map((train) => {
            let actionType: 'DEPLOY' | 'STANDBY' | 'MAINTENANCE' | 'UNASSIGNED' = 'UNASSIGNED';
            if (decision.deployedTrainIds.includes(train.trainId)) actionType = 'DEPLOY';
            else if (decision.standbyTrainIds.includes(train.trainId)) actionType = 'STANDBY';
            else if (decision.maintenanceTrainIds.includes(train.trainId)) actionType = 'MAINTENANCE';

            const eligibility = decision.eligibilityResults?.find((result) => result.trainId === train.trainId);
            const reason = decision.rationale[train.trainId] ||
              eligibility?.rejectionReasons.map((item) => item.message).join(' ') ||
              'Not assigned to deployment or standby.';

            return (
              <div
                key={train.id}
                className={`p-4 rounded-xl border transition flex flex-col justify-between ${
                  actionType === 'DEPLOY'
                    ? 'bg-emerald-50/40 border-emerald-200 hover:border-emerald-300'
                    : actionType === 'STANDBY'
                    ? 'bg-amber-50/40 border-amber-200 hover:border-amber-300'
                    : actionType === 'MAINTENANCE'
                    ? 'bg-rose-50/40 border-rose-200 hover:border-rose-300'
                    : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-black text-slate-800">{train.trainId}</span>
                      <span className="text-xs text-slate-500">Track #{train.trackNumber}</span>
                    </div>

                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        actionType === 'DEPLOY'
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          : actionType === 'STANDBY'
                          ? 'bg-amber-100 text-amber-800 border border-amber-300'
                          : actionType === 'MAINTENANCE'
                          ? 'bg-rose-100 text-rose-800 border border-rose-300'
                          : 'bg-slate-100 text-slate-700 border border-slate-300'
                      }`}
                    >
                      {actionType}
                    </span>
                  </div>

                  <div className="space-y-1 text-xs text-slate-600 mb-3">
                    <div className="flex justify-between">
                      <span>Mileage Index:</span>
                      <span className="font-mono text-slate-800 font-semibold">{train.mileage.toLocaleString()} km</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Maintenance:</span>
                      <span
                        className={`font-semibold ${
                          train.maintenanceStatus === 'OK' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {train.maintenanceStatus}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Cleaning State:</span>
                      <span
                        className={`font-semibold ${
                          train.cleaningStatus === 'CLEAN' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {train.cleaningStatus}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-slate-200/80 text-[11px] text-slate-600 flex items-start gap-1.5">
                  <HelpCircle className="h-3.5 w-3.5 text-sky-600 flex-shrink-0 mt-0.5" />
                  <span>{reason}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
