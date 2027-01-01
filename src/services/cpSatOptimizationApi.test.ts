import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DEFAULT_DEPOT, INITIAL_DEMO_FLEET } from './aiInductionEngine';
import { runPlanningCoordinator } from './planningCoordinator';
import { buildCpSatOptimizationRequest, CpSatOptimizationApiError, runCpSatOptimization, type CpSatOptimizationRequest } from './cpSatOptimizationApi';

const request: CpSatOptimizationRequest = {
  planning_run_id: 'synthetic-run', snapshot_id: 'synthetic-snapshot', fleet_snapshot_reference: 'synthetic-fleet', depot_id: 'demo-depot',
  period_start: '2026-12-01T02:30:00.000Z', period_end: '2026-12-01T03:30:00.000Z',
  demand: {
    source_kind: 'SYNTHETIC_SCENARIO', source_label: 'Synthetic fixture', source_reference: 'test://synthetic',
    target_measurement: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW', units: 'passengers per train-load window',
    provenance: 'SYNTHETIC', source_verification_status: 'SYNTHETIC', quality_status: 'NOT_APPLICABLE', compatible_with_train_planning: true, passenger_count: 1000,
  },
  effective_capacity_per_train: 1000, required_deployment_count: 1, required_standby_count: 1,
  trains: [{ train_id: 'T-1', mileage_km: 100, deployment_eligible: true, standby_eligible: true }],
  solver: { max_time_seconds: 1, num_search_workers: 1, random_seed: 42 },
};

const result = {
  status: 'OPTIMAL', planning_run_id: 'synthetic-run', snapshot_id: 'synthetic-snapshot', fleet_snapshot_reference: 'synthetic-fleet', depot_id: 'demo-depot',
  period_start: request.period_start, period_end: request.period_end, demand_source: 'Synthetic fixture', demand_target: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW',
  demand_units: 'passengers per train-load window', demand_provenance: 'SYNTHETIC', source_verification_status: 'SYNTHETIC', demand_quality_status: 'NOT_APPLICABLE', demand_compatible: true,
  demand_passengers: 1000, deployment_ids: ['T-1'], standby_ids: [], unassigned_ids: [], demand_covered_passengers: 1000,
  unmet_demand_passengers: 0, deployment_shortage: 0, standby_shortage: 1, eligible_deployment_count: 1, eligible_standby_count: 1,
  selected_fleet_count: 1, eligible_fleet_count: 1, objective_rank_cost: 0, execution_time_seconds: 0.01, workers: 1, random_seed: 42, diagnostics: [],
};

test('CP-SAT client accepts the typed result from the current planning request', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(result), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    const parsed = await runCpSatOptimization(request);
    assert.equal(parsed.status, 'OPTIMAL');
    assert.deepEqual(parsed.deployment_ids, ['T-1']);
    assert.equal(parsed.demand_provenance, 'SYNTHETIC');
    assert.equal(parsed.source_verification_status, 'SYNTHETIC');
  } finally { globalThis.fetch = originalFetch; }
});

test('CP-SAT client rejects malformed results and reports API validation errors', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ status: 'OPTIMAL' }), { status: 200 });
    await assert.rejects(runCpSatOptimization(request), CpSatOptimizationApiError);
    globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'Demand target is incompatible.' }), { status: 422 });
    await assert.rejects(runCpSatOptimization(request), /Demand target is incompatible/);
  } finally { globalThis.fetch = originalFetch; }
});

test('CP-SAT client preserves structured FastAPI request validation details', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: [
    { loc: ['body', 'demand', 'quality_status'], msg: 'Input should be NOT_APPLICABLE or VALID', type: 'literal_error' },
  ] }), { status: 422 });
  try {
    await assert.rejects(runCpSatOptimization(request), /body\.demand\.quality_status: Input should be NOT_APPLICABLE or VALID/);
  } finally { globalThis.fetch = originalFetch; }
});

test('adapter carries the coordinator period, service requirement, and evaluator role flags', () => {
  const planning = runPlanningCoordinator({
    snapshotId: 'cp-sat-adapter-snapshot', fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: '2026-12-01', selectedHour: 8, scenario: 'BASELINE',
  });
  const built = buildCpSatOptimizationRequest(planning, INITIAL_DEMO_FLEET, DEFAULT_DEPOT);
  const eligibility = new Map(planning.fleet.result!.eligibilityResults.map((item) => [item.trainId, item]));
  assert.equal(built.snapshot_id, planning.snapshotId);
  assert.equal(built.demand.passenger_count, planning.demandCandidate.predictedDemand);
  assert.equal(built.required_deployment_count, planning.service.result!.requirement.requiredDeploymentTrains);
  for (const train of built.trains) {
    assert.equal(train.deployment_eligible, eligibility.get(train.train_id)?.eligibleForDeployment === true);
    assert.equal(train.standby_eligible, eligibility.get(train.train_id)?.eligibleForStandby === true);
  }
});

test('adapter blocks XGBoost station-entry forecasts before calling the backend', () => {
  const planning = runPlanningCoordinator({
    snapshotId: 'cp-sat-incompatible-snapshot', fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: '2026-12-01', selectedHour: 8, scenario: 'BASELINE',
  });
  const incompatible = {
    ...planning,
    demandCandidate: { ...planning.demandCandidate, demandMeasure: 'HOURLY_STATION_ENTRIES', compatibleWithTrainPlanning: false },
  };
  assert.throws(() => buildCpSatOptimizationRequest(incompatible, INITIAL_DEMO_FLEET, DEFAULT_DEPOT), /Station-entry forecasts are rejected/);
});
