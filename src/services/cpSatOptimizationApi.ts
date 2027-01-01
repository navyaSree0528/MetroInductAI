import { METROINDUCT_API_URL } from './agentApi';
import type { DepotConfig, TrainSet } from '../types';
import type { PlanningCoordinatorResult } from './planningCoordinator';

export interface CpSatOptimizationRequest {
  planning_run_id: string;
  snapshot_id: string;
  fleet_snapshot_reference: string;
  depot_id: string;
  period_start: string;
  period_end: string;
  demand: {
    source_kind: 'SYNTHETIC_SCENARIO' | 'XGBOOST_STATION_SERIES' | 'OTHER';
    source_label: string;
    source_reference: string;
    target_measurement: string;
    units: string;
    provenance: 'SYNTHETIC' | 'HISTORICAL' | 'MODEL_GENERATED' | 'UNKNOWN';
    source_verification_status: 'VERIFIED' | 'UNVERIFIED' | 'SYNTHETIC' | 'UNKNOWN';
    quality_status: 'NOT_APPLICABLE' | 'VALID' | 'NEEDS_REVIEW' | 'INVALID' | 'UNKNOWN';
    compatible_with_train_planning: boolean;
    passenger_count: number;
  };
  effective_capacity_per_train: number;
  required_deployment_count: number;
  required_standby_count: number;
  trains: Array<{
    train_id: string;
    mileage_km: number;
    deployment_eligible: boolean;
    standby_eligible: boolean;
  }>;
  solver: { max_time_seconds: number; num_search_workers: number; random_seed: number };
}

export interface CpSatOptimizationResult {
  status: 'OPTIMAL' | 'FEASIBLE' | 'INFEASIBLE' | 'MODEL_INVALID' | 'UNKNOWN';
  planning_run_id: string;
  snapshot_id: string;
  fleet_snapshot_reference: string;
  depot_id: string;
  period_start: string;
  period_end: string;
  demand_source: string;
  demand_target: string;
  demand_units: string;
  demand_provenance: string;
  source_verification_status: string;
  demand_quality_status: string;
  demand_compatible: boolean;
  demand_passengers: number;
  deployment_ids: string[];
  standby_ids: string[];
  unassigned_ids: string[];
  demand_covered_passengers: number;
  unmet_demand_passengers: number;
  deployment_shortage: number;
  standby_shortage: number;
  eligible_deployment_count: number;
  eligible_standby_count: number;
  selected_fleet_count: number;
  eligible_fleet_count: number;
  objective_rank_cost: number | null;
  execution_time_seconds: number;
  workers: number;
  random_seed: number;
  diagnostics: string[];
}

export class CpSatOptimizationApiError extends Error {
  constructor(message: string) { super(message); this.name = 'CpSatOptimizationApiError'; }
}

export function buildCpSatOptimizationRequest(
  planning: PlanningCoordinatorResult,
  fleet: TrainSet[],
  depot: DepotConfig,
): CpSatOptimizationRequest {
  const demand = planning.demandCandidate;
  const service = planning.service.result;
  const readiness = planning.fleet.result;
  const period = planning.activeCycle.demandForecast?.operatingPeriod;
  if (!service || !readiness || !period || !planning.planningRunId || !planning.snapshotId || !planning.fleetSnapshotReference) {
    throw new CpSatOptimizationApiError('The current planning snapshot is incomplete; CP-SAT was not called.');
  }
  if (!demand.compatibleWithTrainPlanning || demand.demandMeasure !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW') {
    throw new CpSatOptimizationApiError('CP-SAT requires compatible passengers per train-load window. Station-entry forecasts are rejected.');
  }
  if (demand.predictedDemand === null || !Number.isSafeInteger(demand.predictedDemand) || demand.predictedDemand < 0) {
    throw new CpSatOptimizationApiError('The current demand value is missing or is not a whole passenger count.');
  }
  const eligibilityById = new Map(readiness.eligibilityResults.map((item) => [item.trainId, item]));
  return {
    planning_run_id: planning.planningRunId,
    snapshot_id: planning.snapshotId,
    fleet_snapshot_reference: planning.fleetSnapshotReference,
    depot_id: depot.id,
    period_start: period.start,
    period_end: period.end,
    demand: {
      source_kind: demand.sourceKind,
      source_label: demand.sourceLabel,
      source_reference: demand.sourceReference,
      target_measurement: demand.demandMeasure,
      units: 'passengers per train-load window',
      provenance: demand.provenance,
      source_verification_status: demand.provenance === 'SYNTHETIC' ? 'SYNTHETIC' : 'UNKNOWN',
      quality_status: demand.qualityStatus,
      compatible_with_train_planning: demand.compatibleWithTrainPlanning,
      passenger_count: demand.predictedDemand,
    },
    effective_capacity_per_train: service.requirement.effectivePassengerCapacityPerTrain,
    required_deployment_count: service.requirement.requiredDeploymentTrains,
    required_standby_count: service.requirement.configuredStandbyTrains,
    trains: fleet.map((train) => {
      const result = eligibilityById.get(train.trainId);
      return {
        train_id: train.trainId,
        mileage_km: train.mileage,
        deployment_eligible: result?.eligibleForDeployment === true,
        standby_eligible: result?.eligibleForStandby === true,
      };
    }),
    solver: { max_time_seconds: 5, num_search_workers: 1, random_seed: 42 },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readApiErrorDetail(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (typeof value.detail === 'string') return value.detail.slice(0, 500);
  if (!Array.isArray(value.detail)) return null;

  const messages = value.detail.flatMap((item) => {
    if (!isRecord(item) || typeof item.msg !== 'string' || !Array.isArray(item.loc)) return [];
    const location = item.loc.filter((part): part is string | number => typeof part === 'string' || typeof part === 'number').join('.');
    return [location ? `${location}: ${item.msg}` : item.msg];
  });
  return messages.length ? `Request validation failed: ${messages.join('; ')}`.slice(0, 500) : null;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNonNegativeCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function parseResult(value: unknown): CpSatOptimizationResult {
  const statuses = ['OPTIMAL', 'FEASIBLE', 'INFEASIBLE', 'MODEL_INVALID', 'UNKNOWN'];
  const stringFields = ['planning_run_id', 'snapshot_id', 'fleet_snapshot_reference', 'depot_id', 'period_start', 'period_end', 'demand_source', 'demand_target', 'demand_units', 'demand_provenance', 'source_verification_status', 'demand_quality_status'];
  const countFields = ['demand_passengers', 'demand_covered_passengers', 'unmet_demand_passengers', 'deployment_shortage', 'standby_shortage', 'eligible_deployment_count', 'eligible_standby_count', 'selected_fleet_count', 'eligible_fleet_count', 'workers', 'random_seed'];
  if (!isRecord(value) || !statuses.includes(String(value.status)) ||
      stringFields.some((field) => typeof value[field] !== 'string') || countFields.some((field) => !isNonNegativeCount(value[field])) ||
      !isStringArray(value.deployment_ids) || !isStringArray(value.standby_ids) || !isStringArray(value.unassigned_ids) ||
      !isStringArray(value.diagnostics) ||
      typeof value.demand_compatible !== 'boolean' || typeof value.execution_time_seconds !== 'number' ||
      !Number.isFinite(value.execution_time_seconds) ||
      !(value.objective_rank_cost === null || isNonNegativeCount(value.objective_rank_cost))) {
    throw new CpSatOptimizationApiError('The optimizer returned an invalid allocation response.');
  }
  return {
    status: value.status as CpSatOptimizationResult['status'],
    planning_run_id: value.planning_run_id as string,
    snapshot_id: value.snapshot_id as string,
    fleet_snapshot_reference: value.fleet_snapshot_reference as string,
    depot_id: value.depot_id as string,
    period_start: value.period_start as string,
    period_end: value.period_end as string,
    demand_source: value.demand_source as string,
    demand_target: value.demand_target as string,
    demand_units: value.demand_units as string,
    demand_provenance: value.demand_provenance as string,
    source_verification_status: value.source_verification_status as string,
    demand_quality_status: value.demand_quality_status as string,
    demand_compatible: value.demand_compatible,
    demand_passengers: value.demand_passengers as number,
    deployment_ids: value.deployment_ids,
    standby_ids: value.standby_ids,
    unassigned_ids: value.unassigned_ids,
    demand_covered_passengers: value.demand_covered_passengers as number,
    unmet_demand_passengers: value.unmet_demand_passengers as number,
    deployment_shortage: value.deployment_shortage as number,
    standby_shortage: value.standby_shortage as number,
    eligible_deployment_count: value.eligible_deployment_count as number,
    eligible_standby_count: value.eligible_standby_count as number,
    selected_fleet_count: value.selected_fleet_count as number,
    eligible_fleet_count: value.eligible_fleet_count as number,
    objective_rank_cost: value.objective_rank_cost as number | null,
    execution_time_seconds: value.execution_time_seconds,
    workers: value.workers as number,
    random_seed: value.random_seed as number,
    diagnostics: value.diagnostics,
  };
}

export async function runCpSatOptimization(request: CpSatOptimizationRequest): Promise<CpSatOptimizationResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`${METROINDUCT_API_URL}/api/v1/optimization/cp-sat/allocate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: controller.signal,
    });
    let body: unknown;
    try { body = await response.json(); } catch { body = null; }
    if (!response.ok) {
      const detail = readApiErrorDetail(body) ?? 'CP-SAT optimization request failed.';
      throw new CpSatOptimizationApiError(detail.slice(0, 500));
    }
    return parseResult(body);
  } catch (error) {
    if (error instanceof CpSatOptimizationApiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw new CpSatOptimizationApiError('CP-SAT request timed out. The deterministic baseline remains active.');
    throw new CpSatOptimizationApiError('The optimization service is unavailable. The deterministic baseline remains active.');
  } finally { clearTimeout(timeout); }
}
