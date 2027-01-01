import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CircleHelp, RotateCcw, Scan } from 'lucide-react';
import type { DepotConfig, OperatingPeriod, TrainSet } from '../types';
import { DEMO_DATA_AS_OF, DEMO_OPERATING_DATE } from '../services/aiInductionEngine';
import type { PlanningCoordinatorResult } from '../services/planningCoordinator';
import { generateFleetPreparationRecommendations } from '../services/fleetPreparationRecommendations';
import type { FleetPreparationRecommendationsResult } from '../services/fleetPreparationRecommendations';
import { buildFleetReadinessTableRows, type FleetReadinessTableStatus } from '../services/fleetReadinessTable';
import { monitorFutureFleetReadiness } from '../services/futureFleetReadinessMonitoring';
import {
  simulateFleetAvailabilityWhatIf,
  type FleetAvailabilityOverride,
  type FleetAvailabilityWhatIfResult,
} from '../services/fleetAvailabilityWhatIf';

type MonitoringHorizonDays = 1 | 7 | 30;

interface FleetReadinessWorkspaceProps {
  fleet: readonly TrainSet[];
  depot: DepotConfig;
  planningResult: PlanningCoordinatorResult;
  onOpenSchedulePlanning: () => void;
  onOpenDocumentScanner: () => void;
}

const panelClass = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const overrideOptions: Array<{ type: FleetAvailabilityOverride['type']; label: string }> = [
  { type: 'TEMPORARY_UNAVAILABILITY', label: 'Temporary unavailability' },
  { type: 'MAINTENANCE_HOLD', label: 'Maintenance hold' },
  { type: 'CLEANING_RESTRICTION', label: 'Cleaning restriction' },
  { type: 'READINESS_RESTRICTION', label: 'Operational-readiness restriction' },
];

function periodFor(result: PlanningCoordinatorResult): OperatingPeriod | null {
  return result.activeCycle.demandForecast?.operatingPeriod ?? result.plan.operatingPeriod ?? null;
}

function recommendationSnapshot(
  fleet: readonly TrainSet[],
  planningResult: PlanningCoordinatorResult,
  planningPeriod: OperatingPeriod,
  assessmentAt: string,
  horizonDays: MonitoringHorizonDays,
): { monitoring: ReturnType<typeof monitorFutureFleetReadiness>; recommendations: FleetPreparationRecommendationsResult } {
  const monitoring = monitorFutureFleetReadiness({
    fleet,
    selectedPlanningPeriod: planningPeriod,
    assessmentAt,
    deadlineHorizonDays: horizonDays,
  });
  const recommendations = generateFleetPreparationRecommendations({
    monitoring,
    planningSummary: planningResult.planningSummary,
  });
  return { monitoring, recommendations };
}

export const FleetReadinessWorkspace: React.FC<FleetReadinessWorkspaceProps> = ({ fleet, depot, planningResult, onOpenSchedulePlanning, onOpenDocumentScanner }) => {
  const planningPeriod = periodFor(planningResult);
  const operatingDate = planningPeriod?.operatingDate ?? DEMO_OPERATING_DATE;
  const selectedHour = planningPeriod?.hour ?? 8;
  const demandScenario = planningResult.activeCycle.demandForecast?.inputFeatures.scenario ?? 'BASELINE';
  const isSyntheticDemoSnapshot = fleet.length === 0 || fleet.every((train) => train.dataProvenance === 'SYNTHETIC_DEMO');
  const [horizonDays, setHorizonDays] = useState<MonitoringHorizonDays>(7);
  const [assessmentAt, setAssessmentAt] = useState(() => isSyntheticDemoSnapshot ? DEMO_DATA_AS_OF : new Date().toISOString());
  const [selectedTrainId, setSelectedTrainId] = useState('');
  const [selectedOverrideType, setSelectedOverrideType] = useState<FleetAvailabilityOverride['type']>('TEMPORARY_UNAVAILABILITY');
  const [overrides, setOverrides] = useState<FleetAvailabilityOverride[]>([]);
  const [scenarioResult, setScenarioResult] = useState<FleetAvailabilityWhatIfResult | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [runNumber, setRunNumber] = useState(0);
  const [search, setSearch] = useState('');
  const [readinessFilter, setReadinessFilter] = useState<'ALL' | FleetReadinessTableStatus>('ALL');

  useEffect(() => {
    setAssessmentAt(isSyntheticDemoSnapshot ? DEMO_DATA_AS_OF : new Date().toISOString());
    setOverrides([]);
    setScenarioResult(null);
    setScenarioError(null);
  }, [planningPeriod?.start, planningPeriod?.end, isSyntheticDemoSnapshot]);

  const derived = useMemo(() => {
    if (!planningPeriod) return { value: null, error: 'The active plan has no operating-period reference.' };
    try {
      return { value: recommendationSnapshot(fleet, planningResult, planningPeriod, assessmentAt, horizonDays), error: null };
    } catch (error) {
      return { value: null, error: error instanceof Error ? error.message : 'Readiness monitoring is unavailable for this planning period.' };
    }
  }, [fleet, planningResult, planningPeriod, assessmentAt, horizonDays]);
  const monitor = derived.value?.monitoring ?? null;
  const recommendations = derived.value?.recommendations ?? null;
  const readiness = monitor?.readinessAssessment ?? null;
  const tableRows = useMemo(() => readiness
    ? buildFleetReadinessTableRows(fleet, readiness, recommendations?.recommendations ?? [])
    : [], [fleet, readiness, recommendations]);
  const filteredRows = tableRows.filter((row) => {
    const query = search.trim().toLocaleLowerCase();
    const matchesQuery = !query || row.trainId.toLocaleLowerCase().includes(query)
      || row.train.trainType.toLocaleLowerCase().includes(query)
      || String(row.train.trackNumber).includes(query);
    return matchesQuery && (readinessFilter === 'ALL' || row.status === readinessFilter);
  });

  const addOverride = () => {
    if (!planningPeriod || !selectedTrainId) {
      setScenarioError('Select a train before adding a hypothetical override.');
      return;
    }
    if (overrides.some((item) => item.trainId.toLocaleUpperCase() === selectedTrainId.toLocaleUpperCase() && item.type === selectedOverrideType)) {
      setScenarioError(`A ${overrideOptions.find((item) => item.type === selectedOverrideType)?.label.toLocaleLowerCase()} is already staged for ${selectedTrainId}.`);
      return;
    }
    setOverrides((current) => [...current, {
      type: selectedOverrideType,
      trainId: selectedTrainId,
      operatingPeriod: { ...planningPeriod },
    }]);
    setScenarioResult(null);
    setScenarioError(null);
  };

  const runScenario = (mode: 'WHAT_IF' | 'RESTORE_BASELINE') => {
    if (!planningPeriod) {
      setScenarioError('The active planning period is unavailable.');
      return;
    }
    setIsSimulating(true);
    setScenarioError(null);
    try {
      const nextRunNumber = runNumber + 1;
      const nextOverrides = mode === 'RESTORE_BASELINE' ? [] : overrides;
      const result = simulateFleetAvailabilityWhatIf({
        scenarioId: `fleet-what-if:${depot.id}:${planningPeriod.start}:${nextRunNumber}`,
        scenarioName: mode === 'RESTORE_BASELINE' ? 'Restored baseline' : `Fleet availability scenario ${nextRunNumber}`,
        mode,
        assessmentAt,
        planningPeriod,
        operatingDate,
        selectedHour,
        demandScenario,
        fleetSnapshot: fleet,
        depot,
        overrides: nextOverrides,
        preparationRecommendations: recommendations,
      });
      if (mode === 'RESTORE_BASELINE') setOverrides([]);
      setRunNumber(nextRunNumber);
      setScenarioResult(result);
    } catch (error) {
      setScenarioResult(null);
      setScenarioError(error instanceof Error ? error.message : 'The what-if scenario could not be evaluated.');
    } finally {
      setIsSimulating(false);
    }
  };

  const comparison = scenarioResult?.comparison;
  const comparisonRows = comparison ? [
    ['Eligible trains', comparison.originalEligibleFleetCount, comparison.scenarioEligibleFleetCount],
    ['Eligible capacity', comparison.originalEligibleFleetCapacity?.toLocaleString() ?? '—', comparison.scenarioEligibleFleetCapacity?.toLocaleString() ?? '—'],
    ['Deployed trains', comparison.originalDeployedTrainCount, comparison.scenarioDeployedTrainCount],
    ['Standby trains', comparison.originalStandbyTrainCount, comparison.scenarioStandbyTrainCount],
    ['Deployment shortage', comparison.originalDeploymentShortage, comparison.scenarioDeploymentShortage],
    ['Standby shortage', comparison.originalStandbyShortage, comparison.scenarioStandbyShortage],
  ] : [];

  return (
    <div className="space-y-5">
      <section className={panelClass} aria-labelledby="fleet-readiness-overview-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 id="fleet-readiness-overview-title" className="text-xl font-bold text-slate-900">Fleet Readiness</h2><p className="mt-1 text-sm text-slate-500">{planningResult.plan.timePeriod} · eligibility uses the existing evaluator</p></div>
          <div className="flex flex-wrap gap-2"><button onClick={onOpenSchedulePlanning} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><CalendarDays className="h-4 w-4" />Schedule Planning</button><button onClick={onOpenDocumentScanner} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800"><Scan className="h-4 w-4" />Upload Maintenance Scan</button></div>
        </div>
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">Synthetic demonstration data — not verified railway operational records.</p>
        {readiness ? <>
          <div className="mt-4 grid gap-2 sm:grid-cols-4">
            {[
              ['Trainsets', tableRows.length],
              ['Ready', tableRows.filter((item) => item.status === 'READY').length],
              ['Review required', tableRows.filter((item) => item.status === 'REVIEW_REQUIRED').length],
              ['Blocked', tableRows.filter((item) => item.status === 'BLOCKED').length],
            ].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"><p className="text-xs text-slate-500">{label}</p><p className="text-lg font-bold tabular-nums text-slate-900">{value}</p></div>)}
          </div>
          <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <label className="block w-full lg:max-w-sm"><span className="sr-only">Search train ID, type or track</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search train ID, type or track" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-500" /></label>
            <div className="flex gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1" role="group" aria-label="Filter fleet readiness">
              {([['ALL', 'All'], ['READY', 'Ready'], ['REVIEW_REQUIRED', 'Review required'], ['BLOCKED', 'Blocked']] as const).map(([value, label]) => <button key={value} onClick={() => setReadinessFilter(value)} aria-pressed={readinessFilter === value} className={`shrink-0 rounded-md px-3 py-2 text-xs font-semibold ${readinessFilter === value ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{label}</button>)}
            </div>
            <label className="shrink-0 text-xs font-medium text-slate-600">Deadline horizon <select aria-label="Monitoring horizon" value={horizonDays} onChange={(event) => { const value = Number(event.target.value); if (value === 1 || value === 7 || value === 30) setHorizonDays(value); setScenarioResult(null); }} className="ml-1 rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"><option value={1}>1 day</option><option value={7}>7 days</option><option value={30}>30 days</option></select></label>
          </div>
          <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600"><tr><th className="px-3 py-3">Train ID</th><th className="px-3 py-3">Main maintenance / readiness issue</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Allocation eligibility</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => <tr key={row.trainId} data-readiness-train-id={row.trainId} className="align-top hover:bg-slate-50">
                  <td className="px-3 py-3 font-mono font-semibold text-slate-900">
                    <details className="group">
                      <summary className="cursor-pointer list-none text-blue-800 underline decoration-dotted underline-offset-4">{row.trainId}<span className="ml-1 text-[10px] text-slate-500 group-open:hidden">details</span></summary>
                      <div className="absolute z-10 mt-2 w-[min(90vw,42rem)] rounded-xl border border-slate-200 bg-white p-4 text-left font-sans text-sm font-normal shadow-xl">
                        <h3 className="font-bold text-slate-900">{row.trainId} · readiness evidence</h3>
                        <div className="mt-2 grid gap-x-4 gap-y-1 text-xs text-slate-600 sm:grid-cols-2"><p>Train type: <strong>{row.train.trainType}</strong></p><p>Track: <strong>#{row.train.trackNumber}</strong></p><p>Mileage: <strong>{row.train.mileage.toLocaleString()} km</strong></p><p>Maintenance status: <strong>{row.train.maintenanceStatus}</strong></p><p>Cleaning status: <strong>{row.train.cleaningStatus}</strong></p><p>Operational availability: <strong>{row.train.operationalStatus ?? 'Not recorded'}</strong></p><p>Operational readiness: <strong>{row.train.operationalReadiness ? 'Ready' : 'Not ready'}</strong></p><p>Recorded assignment: <strong>{row.train.currentStatus.replaceAll('_', ' ')}</strong></p><p>Maintenance due: <strong>{row.train.maintenanceDueDate ?? 'Not recorded'}</strong></p><p>Fitness certificate: <strong>{row.train.fitnessCertificate?.status ?? 'Not recorded'}</strong></p><p>Certificate valid until: <strong>{row.train.fitnessCertificate?.validUntil ?? 'Not recorded'}</strong></p><p>Provenance: <strong>{row.train.dataProvenance ?? 'UNKNOWN'} · {row.train.verificationStatus ?? 'UNVERIFIED'}</strong></p></div>
                        {row.assessments.map((item, index) => <div key={`${row.trainId}:assessment:${index}`} className="mt-3 border-t border-slate-100 pt-2"><p className="text-xs font-semibold text-slate-800">Eligibility and recorded deadlines</p>{item.blockingReasons.length > 0 && <ul className="mt-1 list-inside list-disc text-xs text-rose-800">{item.blockingReasons.map((reason) => <li key={`${reason.code}:${reason.message}`}>{reason.message}</li>)}</ul>}{item.needsDataReasons.length > 0 && <ul className="mt-1 list-inside list-disc text-xs text-amber-800">{item.needsDataReasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}<p className="mt-1 text-xs text-slate-600">Maintenance deadline: {item.maintenanceDeadline.status}{item.maintenanceDeadline.recordedDate ? ` · ${item.maintenanceDeadline.recordedDate}` : ''}</p><p className="text-xs text-slate-600">Certificate expiry: {item.certificationDeadline.status}{item.certificationDeadline.recordedDate ? ` · ${item.certificationDeadline.recordedDate}` : ''}</p>{item.warnings.length > 0 && <ul className="mt-1 list-inside list-disc text-xs text-amber-800">{[...new Map(item.warnings.map((warning) => [warning.message.toLocaleLowerCase(), warning.message])).values()].map((warning) => <li key={warning}>{warning}</li>)}</ul>}</div>)}
                        {(row.train.activeRestrictions ?? []).some((restriction) => restriction.active) && <div className="mt-2 border-t border-slate-100 pt-2"><p className="text-xs font-semibold text-slate-800">Active restrictions</p><ul className="mt-1 list-inside list-disc text-xs text-rose-800">{row.train.activeRestrictions?.filter((restriction) => restriction.active).map((restriction) => <li key={restriction.code}>{restriction.description}</li>)}</ul></div>}
                        {row.recommendations.length > 0 && <div className="mt-2 border-t border-slate-100 pt-2"><p className="text-xs font-semibold text-slate-800">Preparation recommendations · human review</p><ul className="mt-1 space-y-1 text-xs text-slate-700">{row.recommendations.map((item) => <li key={item.recommendationId}><strong>{item.recommendedAction}</strong> {item.explanation}<span className="block text-slate-500">{item.evidence.map((evidence) => `${evidence.field}: ${String(evidence.value ?? 'Not recorded')}`).join(' · ')}</span></li>)}</ul></div>}
                      </div>
                    </details>
                  </td>
                  <td className="px-3 py-3 text-slate-700">{row.mainIssue}{row.issues.length > 1 && <span className="ml-1 text-xs text-slate-500">+{row.issues.length - 1} more</span>}</td>
                  <td className="px-3 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${row.status === 'READY' ? 'bg-emerald-50 text-emerald-800' : row.status === 'BLOCKED' ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-900'}`}>{row.status === 'REVIEW_REQUIRED' ? 'Review Required' : row.status === 'BLOCKED' ? 'Blocked' : 'Ready'}</span></td>
                  <td className="px-3 py-3 text-xs font-semibold">{row.allocationEligibility === 'DEPLOYMENT' ? <span className="text-emerald-800">Eligible · deployment</span> : row.allocationEligibility === 'STANDBY_ONLY' ? <span className="text-amber-800">Eligible · standby only</span> : row.allocationEligibility === 'UNKNOWN' ? <span className="text-slate-500">Unknown</span> : <span className="text-rose-800">Not eligible</span>}</td>
                </tr>)}
                {filteredRows.length === 0 && <tr><td colSpan={4} className="px-3 py-8 text-center text-slate-500">No trainsets match this filter.</td></tr>}
              </tbody>
            </table>
          </div>
        </> : <p role="status" className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{derived.error ?? 'Readiness assessment unavailable.'}</p>}
      </section>

      <section className={`${panelClass} border-blue-200 bg-blue-50/30`} aria-labelledby="what-if-simulation-title">
        <details>
          <summary className="cursor-pointer list-none text-sm font-semibold text-slate-900"><span id="what-if-simulation-title" className="text-base font-bold">What-if Availability Simulation</span><span className="ml-2 text-xs font-medium text-blue-700">Hypothetical only · expand controls</span></summary>
          <p className="mt-1 text-xs text-slate-500">Local simulation; does not change fleet state or persist overrides.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
          <label className="text-sm font-medium text-slate-700">Train<select aria-label="Hypothetical train" value={selectedTrainId} onChange={(event) => setSelectedTrainId(event.target.value)} disabled={fleet.length === 0} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2"><option value="">Select train</option>{fleet.map((train) => <option key={train.trainId} value={train.trainId}>{train.trainId}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">Hypothetical override<select aria-label="Hypothetical override" value={selectedOverrideType} onChange={(event) => { const option = overrideOptions.find((item) => item.type === event.target.value); if (option) setSelectedOverrideType(option.type); }} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2">{overrideOptions.map((option) => <option key={option.type} value={option.type}>{option.label}</option>)}</select></label>
          <button type="button" onClick={addOverride} disabled={fleet.length === 0} className="min-h-10 rounded-lg border border-blue-200 bg-white px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50">Add override</button>
        </div>
        {fleet.length === 0 && <p className="mt-3 rounded-lg bg-slate-100 p-3 text-sm text-slate-600">No fleet records are available for simulation.</p>}
        {overrides.length > 0 && <div className="mt-4 rounded-xl border border-blue-100 bg-white p-4"><h3 className="text-sm font-bold text-slate-900">Staged overrides · {overrides.length}</h3><ul className="mt-2 space-y-2">{overrides.map((override, index) => <li key={`${override.trainId}:${override.type}:${index}`} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span><strong className="font-mono">{override.trainId}</strong> · {overrideOptions.find((option) => option.type === override.type)?.label}</span><button type="button" aria-label={`Remove ${override.type} for ${override.trainId}`} onClick={() => { setOverrides((current) => current.filter((_, itemIndex) => itemIndex !== index)); setScenarioResult(null); setScenarioError(null); }} className="rounded px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50">Remove</button></li>)}</ul></div>}
        <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => runScenario('WHAT_IF')} disabled={isSimulating} className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">{isSimulating ? 'Running simulation…' : 'Run what-if simulation'}</button><button type="button" onClick={() => runScenario('RESTORE_BASELINE')} disabled={isSimulating} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RotateCcw className="h-4 w-4" />Restore baseline</button></div>
        {scenarioError && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{scenarioError}</p>}
        {scenarioResult && comparison && <div className="mt-4 rounded-xl border border-blue-200 bg-white p-4" aria-live="polite"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-bold text-slate-900">{scenarioResult.scenarioName}</h3><p className="text-xs text-slate-500">{scenarioResult.scenarioId} · {scenarioResult.planningPeriod.start}</p></div><span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-800">SIMULATED</span></div><div className="mt-3 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[460px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Metric</th><th className="px-3 py-2 text-right">Baseline</th><th className="px-3 py-2 text-right">Scenario</th></tr></thead><tbody className="divide-y divide-slate-100">{comparisonRows.map(([label, baseline, scenario]) => <tr key={label}><th className="px-3 py-2 font-medium text-slate-700">{label}</th><td className="px-3 py-2 text-right tabular-nums">{baseline}</td><td className="px-3 py-2 text-right font-semibold tabular-nums">{scenario}</td></tr>)}</tbody></table></div><p className="mt-3 text-sm text-slate-700">{comparison.deploymentShortageRemains ? `Deployment shortage remains: ${comparison.scenarioDeploymentShortage}. ` : 'No deployment shortage in this scenario. '}{comparison.standbyShortageRemains ? `Standby shortage remains: ${comparison.scenarioStandbyShortage}.` : 'No standby shortage in this scenario.'}</p><div className="mt-3 grid gap-3 md:grid-cols-2"><div><h4 className="text-sm font-bold text-slate-800">Changed assignments</h4>{comparison.changedTrainAssignments.length ? <ul className="mt-1 space-y-1 text-sm text-slate-600">{comparison.changedTrainAssignments.map((item) => <li key={item.trainId}><strong className="font-mono">{item.trainId}</strong> · {item.baselineAssignment} → {item.scenarioAssignment}</li>)}</ul> : <p className="mt-1 text-sm text-slate-500">None</p>}</div><div><h4 className="text-sm font-bold text-slate-800">Eligibility removals</h4>{comparison.trainsRemovedFromEligibility.length ? <ul className="mt-1 space-y-1 text-sm text-slate-600">{comparison.trainsRemovedFromEligibility.map((item) => <li key={item.trainId}><strong className="font-mono">{item.trainId}</strong> · {item.removedFrom.join(', ')}</li>)}</ul> : <p className="mt-1 text-sm text-slate-500">None</p>}</div></div><div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600"><span>Newly unavailable: {comparison.newlyUnavailableTrainIds.join(', ') || 'None'}</span><span>Maintenance-held: {comparison.newMaintenanceHoldTrainIds.join(', ') || 'None'}</span></div>{scenarioResult.relevantPreparationRecommendations.length > 0 && <div className="mt-4 border-t border-slate-100 pt-3"><h4 className="text-sm font-bold text-slate-800">Related preparation recommendations</h4><ul className="mt-2 space-y-2">{scenarioResult.relevantPreparationRecommendations.map((item) => <li key={item.recommendationId} className="text-sm text-slate-600"><strong className="font-mono text-slate-900">{item.trainId}</strong> · {item.category.replaceAll('_', ' ')} · {item.priority} · {item.actionCode}<p className="text-xs text-slate-500">{item.limitation}</p></li>)}</ul></div>}{scenarioResult.assumptionsAndLimitations.map((item) => <p key={item} className="mt-2 flex gap-2 text-xs text-slate-500"><CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{item}</p>)}</div>}
        </details>
      </section>
    </div>
  );
};
