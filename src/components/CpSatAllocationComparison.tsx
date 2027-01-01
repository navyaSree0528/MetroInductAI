import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, LoaderCircle, Play } from 'lucide-react';
import type { DepotConfig, InductionDecisionPlan, TrainSet } from '../types';
import type { PlanningCoordinatorResult } from '../services/planningCoordinator';
import { buildCpSatOptimizationRequest, CpSatOptimizationApiError, runCpSatOptimization, type CpSatOptimizationResult } from '../services/cpSatOptimizationApi';

interface CpSatAllocationComparisonProps {
  fleet: TrainSet[];
  depot: DepotConfig;
  decision: InductionDecisionPlan;
  planningResult: PlanningCoordinatorResult;
}

const card = 'rounded-xl border border-slate-200 bg-slate-50/80 p-4';

export const CpSatAllocationComparison: React.FC<CpSatAllocationComparisonProps> = ({ fleet, depot, decision, planningResult }) => {
  const [method, setMethod] = useState<'DETERMINISTIC' | 'CP_SAT'>('DETERMINISTIC');
  const [result, setResult] = useState<CpSatOptimizationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const snapshotKey = `${planningResult.planningRunId}:${planningResult.snapshotId}:${planningResult.fleetSnapshotReference}`;
  const demand = planningResult.demandCandidate;
  const service = planningResult.service.result;
  const baseline = useMemo(() => {
    const demandCount = demand.predictedDemand;
    const capacity = service?.requirement.effectivePassengerCapacityPerTrain;
    if (demandCount === null || capacity === undefined) return null;
    const covered = Math.min(demandCount, decision.deployedTrainIds.length * capacity);
    return {
      covered,
      unmet: Math.max(0, demandCount - covered),
      deploymentShortage: decision.allocationShortage?.missingDeploymentTrains ?? null,
      standbyShortage: decision.allocationShortage?.missingStandbyTrains ?? null,
      deployed: decision.deployedTrainIds.length,
      standby: decision.standbyTrainIds.length,
    };
  }, [decision, demand.predictedDemand, service]);

  useEffect(() => {
    setResult(null);
    setError(null);
  }, [snapshotKey]);

  const run = async () => {
    if (running) return;
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const request = buildCpSatOptimizationRequest(planningResult, fleet, depot);
      const nextResult = await runCpSatOptimization(request);
      if (nextResult.planning_run_id !== request.planning_run_id || nextResult.snapshot_id !== request.snapshot_id ||
          nextResult.fleet_snapshot_reference !== request.fleet_snapshot_reference || nextResult.depot_id !== request.depot_id ||
          Date.parse(nextResult.period_start) !== Date.parse(request.period_start) || Date.parse(nextResult.period_end) !== Date.parse(request.period_end) ||
          nextResult.demand_target !== request.demand.target_measurement || nextResult.demand_passengers !== request.demand.passenger_count) {
        throw new CpSatOptimizationApiError('The optimizer response does not match the submitted planning snapshot, period, or demand. It was not presented as a current plan.');
      }
      setResult(nextResult);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'CP-SAT optimization failed.');
    } finally { setRunning(false); }
  };

  const statusTone = result?.status === 'OPTIMAL' ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
    : result?.status === 'FEASIBLE' ? 'text-amber-900 bg-amber-50 border-amber-200'
      : 'text-rose-900 bg-rose-50 border-rose-200';
  const hasSolution = result?.status === 'OPTIMAL' || result?.status === 'FEASIBLE';

  return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="planning-method-title">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h2 id="planning-method-title" className="text-lg font-bold text-slate-900">Planning Method</h2><p className="mt-1 text-sm text-slate-600">The deterministic allocator remains the active baseline.</p></div>
      <label className="min-w-64 text-xs font-semibold text-slate-700">Select method
        <select className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" value={method} onChange={(event) => setMethod(event.target.value as 'DETERMINISTIC' | 'CP_SAT')}>
          <option value="DETERMINISTIC">Deterministic allocator</option>
          <option value="CP_SAT">CP-SAT comparison</option>
        </select>
      </label>
    </div>
    {method === 'DETERMINISTIC' ? <p className="mt-4 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-950">Active proposal: {decision.deployedTrainIds.length} deployment · {decision.standbyTrainIds.length} standby. Choose CP-SAT comparison to run an independent simulated proposal.</p> : <div className="mt-4 space-y-4">
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">Comparison only. This result does not replace or persist the active deterministic schedule.</div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
        <div><p className="text-sm font-semibold text-slate-900">Demand input</p><p className="mt-1 text-sm text-slate-600">{demand.sourceLabel} · {demand.demandMeasure.replaceAll('_', ' ')} · {demand.provenance}</p></div>
        <button type="button" onClick={() => void run()} disabled={running || !demand.compatibleWithTrainPlanning || demand.demandMeasure !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW'} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">
          {running ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}{running ? 'Solving…' : 'Run CP-SAT comparison'}
        </button>
      </div>
      {(!demand.compatibleWithTrainPlanning || demand.demandMeasure !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW') && <p role="status" className="text-sm text-amber-900">Incompatible demand is blocked. Station-entry predictions cannot be used as train-load demand.</p>}
      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">{error}</p>}
      {result && <div className="space-y-4" aria-live="polite">
        <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${statusTone}`}>
          <span className="inline-flex items-center gap-2">{result.status === 'OPTIMAL' ? <CheckCircle2 className="h-4 w-4" /> : result.status === 'FEASIBLE' ? <AlertTriangle className="h-4 w-4" /> : <CircleHelp className="h-4 w-4" />}Solver status · {result.status}</span>
          <span>{result.execution_time_seconds.toFixed(3)} sec · rank objective {result.objective_rank_cost ?? '—'} · seed {result.random_seed} · {result.workers} worker</span>
        </div>
        {!hasSolution && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">No feasible allocation is available for display. Review the solver diagnostics below; no constraints were relaxed.</p>}
        {hasSolution && <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <article className={card}><p className="text-xs font-semibold text-slate-600">Deployment</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{result.deployment_ids.length}</p><p className="text-xs text-slate-600">Shortage {result.deployment_shortage}</p></article>
          <article className={card}><p className="text-xs font-semibold text-slate-600">Standby</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{result.standby_ids.length}</p><p className="text-xs text-slate-600">Shortage {result.standby_shortage}</p></article>
          <article className={card}><p className="text-xs font-semibold text-slate-600">Demand coverage</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{result.demand_covered_passengers.toLocaleString()}</p><p className="text-xs text-slate-600">Unmet {result.unmet_demand_passengers.toLocaleString()} passengers</p></article>
          <article className={card}><p className="text-xs font-semibold text-slate-600">Unassigned</p><p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{result.unassigned_ids.length}</p><p className="text-xs text-slate-600">Eligible fleet {result.eligible_fleet_count}</p></article>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-slate-100 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2">Method</th><th className="px-3 py-2">Deployment</th><th className="px-3 py-2">Deployment short</th><th className="px-3 py-2">Standby</th><th className="px-3 py-2">Standby short</th><th className="px-3 py-2">Unmet demand</th></tr></thead><tbody className="divide-y divide-slate-100"><tr><th className="px-3 py-2 font-semibold text-slate-900">Deterministic baseline</th><td className="px-3 py-2">{baseline?.deployed ?? '—'}</td><td className="px-3 py-2">{baseline?.deploymentShortage ?? '—'}</td><td className="px-3 py-2">{baseline?.standby ?? '—'}</td><td className="px-3 py-2">{baseline?.standbyShortage ?? '—'}</td><td className="px-3 py-2">{baseline?.unmet.toLocaleString() ?? '—'}</td></tr><tr><th className="px-3 py-2 font-semibold text-slate-900">CP-SAT</th><td className="px-3 py-2">{result.deployment_ids.length}</td><td className="px-3 py-2">{result.deployment_shortage}</td><td className="px-3 py-2">{result.standby_ids.length}</td><td className="px-3 py-2">{result.standby_shortage}</td><td className="px-3 py-2">{result.unmet_demand_passengers.toLocaleString()}</td></tr></tbody></table></div>
        <div><h3 className="text-sm font-bold text-slate-900">Train assignment</h3><p className="mt-1 text-xs text-slate-600">One train cannot occupy multiple roles. Eligibility flags come from the existing TypeScript evaluator for this snapshot.</p><ul className="mt-2 flex flex-wrap gap-2">{result.deployment_ids.map((id) => <li key={`deploy-${id}`} className="rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-900">{id} · DEPLOY</li>)}{result.standby_ids.map((id) => <li key={`standby-${id}`} className="rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-900">{id} · STANDBY</li>)}{result.unassigned_ids.map((id) => <li key={`unassigned-${id}`} className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{id} · UNASSIGNED</li>)}</ul></div>
        </>}
        {result.diagnostics.map((message, index) => <p key={`${index}-${message}`} className="text-xs text-slate-600">{message}</p>)}
      </div>}
    </div>}
  </section>;
};
