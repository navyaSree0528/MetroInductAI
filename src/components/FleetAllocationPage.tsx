import React from 'react';
import {
  Activity,
  ArrowRight,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { DepotConfig, HourlyDemandCycle, InductionDecisionPlan, TrainSet } from '../types';
import { calculateDashboardMetrics } from '../services/dashboardMetrics';
import type { PlanningCoordinatorResult } from '../services/planningCoordinator';
import type { FleetMaintenanceMetrics } from '../services/fleetMaintenanceMetrics';
import { FleetReadinessWorkspace } from './FleetReadinessWorkspace';
import { PerformanceMetrics } from './PerformanceMetrics';
import { CpSatAllocationComparison } from './CpSatAllocationComparison';
import { MaintenanceHistoryImport } from './MaintenanceHistoryImport';
import { SyntheticDemoImport } from './SyntheticDemoImport';
import type { SyntheticDemoImportPreview, SyntheticDemoImportResult } from '../services/syntheticDemoImport';
import type { DepotMaintenanceEventRecord } from '../types/depotManagement';
import type { MaintenanceHistoryEvent, MaintenanceHistoryPersistResult } from '../services/maintenanceHistoryImport';

interface FleetAllocationPageProps {
  fleet: TrainSet[];
  demandCycles: HourlyDemandCycle[];
  decision: InductionDecisionPlan;
  planningResult: PlanningCoordinatorResult;
  maintenanceMetrics: FleetMaintenanceMetrics;
  depot: DepotConfig;
  selectedHour: number;
  canUpdateFleet: boolean;
  onUpdateTrainState: (train: TrainSet) => Promise<void>;
  onOpenChatbotWithQuery: (query: string) => void;
  onOpenDocumentScanner: () => void;
  onOpenSchedulePlanning: () => void;
  maintenanceHistory: DepotMaintenanceEventRecord[];
  onImportMaintenanceHistory: (events: MaintenanceHistoryEvent[]) => Promise<MaintenanceHistoryPersistResult[]>;
  firebaseSignedIn: boolean;
  canPersistSyntheticDemoToFirestore: boolean;
  onApplySyntheticDemoImport: (preview: SyntheticDemoImportPreview, mode: 'LOCAL_DEMO' | 'FIRESTORE') => Promise<SyntheticDemoImportResult>;
}

const panelClass = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const metricClass = 'rounded-xl border border-slate-200 bg-white p-4';

export const FleetAllocationPage: React.FC<FleetAllocationPageProps> = ({
  fleet,
  demandCycles,
  decision,
  planningResult,
  maintenanceMetrics,
  depot,
  selectedHour,
  canUpdateFleet,
  onOpenDocumentScanner,
  onOpenSchedulePlanning,
  maintenanceHistory,
  onImportMaintenanceHistory,
  firebaseSignedIn,
  canPersistSyntheticDemoToFirestore,
  onApplySyntheticDemoImport,
}) => {
  const metrics = calculateDashboardMetrics(fleet, demandCycles, decision, depot, selectedHour);
  const ineligibleResults = (decision.eligibilityResults ?? []).filter((result) => !result.eligibleForDeployment && fleet.some((train) => train.trainId === result.trainId));
  const shortage = decision.allocationShortage;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-bold tracking-tight text-slate-900">Fleet &amp; Allocation</h1><p className="mt-1 text-sm text-slate-600">Fleet availability, eligibility and simulated train allocation.</p></div>
        <span className="rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800">RULE-BASED PLANNING</span>
      </header>

      <FleetReadinessWorkspace fleet={fleet} depot={depot} planningResult={planningResult} onOpenSchedulePlanning={onOpenSchedulePlanning} onOpenDocumentScanner={onOpenDocumentScanner} />

      <CpSatAllocationComparison fleet={fleet} depot={depot} decision={decision} planningResult={planningResult} />

      <section aria-labelledby="fleet-overview-title">
        <h2 id="fleet-overview-title" className="mb-3 text-lg font-bold text-slate-900">Current Allocation Snapshot</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <article className={metricClass}><div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-600">Deployed trains</p><Activity className="h-5 w-5 text-emerald-700" /></div><p className="mt-2 text-3xl font-bold tabular-nums text-slate-900">{decision.deployedTrainIds.length}</p><p className="mt-1 text-sm text-slate-500">Current simulated allocation</p></article>
          <article className={metricClass}><div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-600">Standby trains</p><ShieldCheck className="h-5 w-5 text-blue-700" /></div><p className="mt-2 text-3xl font-bold tabular-nums text-slate-900">{decision.standbyTrainIds.length}</p><p className="mt-1 text-sm text-slate-500">Current simulated reserve assignment</p></article>
          <article className={metricClass}><div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-600">Allocation status</p><Wrench className="h-5 w-5 text-amber-700" /></div><p className={`mt-2 text-2xl font-bold ${shortage?.status === 'SHORTAGE' ? 'text-amber-800' : 'text-emerald-800'}`}>{shortage?.status ?? 'Unavailable'}</p><p className="mt-1 text-sm text-slate-500">{shortage?.missingDeploymentTrains ?? '—'} deployment · {shortage?.missingStandbyTrains ?? '—'} standby shortfall</p></article>
        </div>
        <p className="mt-2 text-xs text-slate-500">Maintenance holding: {maintenanceMetrics.maintenanceHoldingCount} · Maintenance eligibility blocks: {maintenanceMetrics.maintenanceEligibilityBlockedCount} · Eligibility and readiness are separate checks.</p>
      </section>

      <MaintenanceHistoryImport
        depotId={depot.id}
        trainsets={fleet.map(({ trainId, depotId }) => ({ trainId, depotId }))}
        existingEvents={maintenanceHistory}
        canImport={canUpdateFleet}
        onImport={onImportMaintenanceHistory}
      />

      <SyntheticDemoImport
        depot={depot}
        fleet={fleet}
        maintenanceEvents={maintenanceHistory}
        firebaseSignedIn={firebaseSignedIn}
        canPersistToFirestore={canPersistSyntheticDemoToFirestore}
        onApply={onApplySyntheticDemoImport}
      />

      <section className={panelClass} aria-labelledby="train-allocation-title">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 id="train-allocation-title" className="text-xl font-bold text-slate-900">Train Allocation</h2><p className="mt-1 text-sm text-slate-500">Current eligibility-filtered rule-based plan · {decision.timePeriod}</p></div><button onClick={onOpenSchedulePlanning} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white transition hover:bg-blue-800">Open Schedule Planning <ArrowRight className="h-4 w-4" /></button></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className={metricClass}><p className="text-sm text-slate-600">Eligible for deployment</p><p className="mt-1 text-2xl font-bold text-slate-900">{metrics.eligibleTrainCount ?? '—'}</p></div>
          <div className={metricClass}><p className="text-sm text-slate-600">Currently deployed</p><p className="mt-1 text-2xl font-bold text-slate-900">{decision.deployedTrainIds.length}</p></div>
          <div className={metricClass}><p className="text-sm text-slate-600">Eligible fleet capacity</p><p className="mt-1 text-2xl font-bold text-slate-900">{metrics.availableCapacity?.toLocaleString() ?? '—'}</p><p className="text-xs text-slate-500">Configured passenger capacity</p></div>
          <div className={metricClass}><p className="text-sm text-slate-600">Allocation status</p><p className={`mt-1 text-lg font-bold ${shortage?.status === 'SHORTAGE' ? 'text-amber-800' : 'text-emerald-800'}`}>{shortage?.status ?? 'Unavailable'}</p>{shortage?.status === 'SHORTAGE' && <p className="text-xs text-slate-600">{shortage.missingDeploymentTrains} deployment · {shortage.missingStandbyTrains} standby shortfall</p>}</div>
        </div>
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-600"><span>Deployed: {decision.deployedTrainIds.join(', ') || 'None'}</span><span>Standby: {decision.standbyTrainIds.join(', ') || 'None'}</span><span>Maintenance allocation: {decision.maintenanceTrainIds.join(', ') || 'None'}</span></div>
        <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">Eligibility constraints and calculation inspection</summary>
          {ineligibleResults.length > 0 && <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full min-w-[520px] text-left text-sm"><thead className="bg-slate-100 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2">Train</th><th className="px-3 py-2">Eligibility constraint</th></tr></thead><tbody className="divide-y divide-slate-100">{ineligibleResults.map((result) => <tr key={result.trainId}><td className="px-3 py-2 font-mono font-semibold">{result.trainId}</td><td className="px-3 py-2 text-slate-600">{result.rejectionReasons.map((reason) => reason.message).join(' ') || 'Not eligible for deployment in this period.'}</td></tr>)}</tbody></table></div>}
          <div className="mt-3"><PerformanceMetrics fleet={fleet} demandCycles={demandCycles} decision={decision} depot={depot} selectedHour={selectedHour} /></div>
        </details>
      </section>

      <section className={panelClass} aria-labelledby="allocation-simulation-title">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 id="allocation-simulation-title" className="text-lg font-bold text-slate-900">Allocation Simulation</h2><p className="mt-1 text-sm text-slate-600">Existing scenario controls are available in Schedule Planning.</p></div><button onClick={onOpenSchedulePlanning} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-blue-800 transition hover:bg-blue-50">Go to Schedule Planning <ArrowRight className="h-4 w-4" /></button></div>
      </section>
    </div>
  );
};
