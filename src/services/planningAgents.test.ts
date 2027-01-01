import assert from 'node:assert/strict';
import test from 'node:test';
import type { DemandForecastRunResult } from './demandForecastApi';
import {
  DEFAULT_DEPOT,
  DEMO_OPERATING_DATE,
  executeInductionPlanning,
  generate24HourCycles,
  INITIAL_DEMO_FLEET,
} from './aiInductionEngine';
import { evaluateTrainEligibility } from './trainEligibility';
import {
  classifyXgboostDemand,
  createFleetSnapshotReference,
  runFleetAgent,
  runFleetFeasibilityAgent,
  runSchedulingAgent,
  runServicePlanningAgent,
  runSyntheticDemandAgent,
} from './planningAgents';
import { coordinateAgentProposals, runPlanningCoordinator } from './planningCoordinator';
import type { AgentEvidence, DemandAgentProposal, SchedulingProposal } from '../types';

const evidence: AgentEvidence[] = [{ source: 'test fixture', reference: 'fixture-1', detail: 'synthetic unit test input' }];
const snapshotId = 'test:depot:2026-12-01:08:00';

function proposalSet(coordinated: ReturnType<typeof runPlanningCoordinator>) {
  return {
    planningRunId: coordinated.planningRunId,
    snapshotId: coordinated.snapshotId,
    fleetSnapshotReference: coordinated.fleetSnapshotReference,
    demand: coordinated.demand,
    fleet: coordinated.fleet,
    service: coordinated.service,
    serviceToFleetRequest: coordinated.serviceToFleetRequest,
    fleetFeasibility: coordinated.fleetFeasibility,
    scheduling: coordinated.scheduling,
  };
}

const xgboostRun: DemandForecastRunResult = {
  status: 'FORECASTED_NEEDS_REVIEW',
  prediction_run_id: 'prediction-test',
  run_created_at_utc: '2026-12-01T00:00:00Z',
  source: {
    source_filename: 'station-hourly.csv',
    source_sha256: 'a'.repeat(64),
    dataset_designation: 'Bengaluru station entries',
    dataset_identity_verified_by_pipeline: false,
    validation_status: 'NEEDS_REVIEW',
    quality_gate: { status: 'NEEDS_REVIEW', minimum_coverage_percent: 80, reasons: ['Coverage below threshold.'], operational_use_eligible: false },
    total_rows_read: 100,
    accepted_rows: 90,
    rejected_rows: 10,
    missing_passenger_counts: 10,
    observed_hourly_coverage_percent: 77.79,
    missing_hourly_intervals: 25,
    suspicious_count: 2,
    timezone_offset_minutes: 330,
    validation_warnings: ['Needs review.'],
  },
  model: { run_id: 'run-test', artifact: 'xgboost_model.json', feature_schema_version: 'v1', timezone_offset_minutes: 330 },
  prediction_scope: 'single next-hour prediction per station/route series; no recursion',
  demand_measure: 'PREDICTED_PASSENGER_ENTRIES_PER_STATION_ROUTE_SERIES_PER_HOUR',
  demand_scope: 'STATION_ROUTE_SERIES',
  series_discovered: 1,
  series_predicted: 1,
  series_skipped: 0,
  forecasts: [{
    station_id: 'Station A', route_id: null,
    latest_observed_timestamp_utc: '2025-09-01T00:00:00Z',
    predicted_timestamp_utc: '2025-09-01T01:00:00Z', predicted_passenger_entries: 25,
  }],
  forecasts_truncated: false,
  warnings: [],
  limitations: ['Station entries are not onboard load.'],
};

function syntheticDemandProposal(hour = 8): DemandAgentProposal {
  return runSyntheticDemandAgent({
    snapshotId,
    evidence,
    payload: { fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT, operatingDate: DEMO_OPERATING_DATE, selectedHour: hour, scenario: 'BASELINE' },
  });
}

test('Demand Agent returns the existing synthetic cycle with provenance and compatible measure', () => {
  const result = syntheticDemandProposal();
  assert.equal(result.status, 'READY');
  assert.ok(result.result);
  assert.ok(result.result.activeCycle);
  assert.equal(result.result?.candidate.sourceKind, 'SYNTHETIC_SCENARIO');
  assert.equal(result.result?.candidate.demandMeasure, 'PASSENGERS_PER_TRAIN_LOAD_WINDOW');
  assert.equal(result.result?.candidate.provenance, 'SYNTHETIC');
  assert.equal(result.result?.demandCycles.length, 24);
  assert.equal(result.result?.activeCycle.predictedDemand, generate24HourCycles(INITIAL_DEMO_FLEET)[8].predictedDemand);
});

test('Demand Agent blocks invalid hour input and XGBoost station-entry candidates', () => {
  const invalid = runSyntheticDemandAgent({
    snapshotId, evidence,
    payload: { fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT, operatingDate: DEMO_OPERATING_DATE, selectedHour: 24, scenario: 'BASELINE' },
  });
  assert.equal(invalid.status, 'BLOCKED');
  assert.equal(invalid.result, null);

  const xgboost = classifyXgboostDemand({ snapshotId, evidence, payload: xgboostRun });
  assert.equal(xgboost.status, 'BLOCKED');
  assert.equal(xgboost.result?.candidate.compatibleWithTrainPlanning, false);
  assert.equal(xgboost.result?.candidate.predictedDemand, null);
  assert.equal(xgboost.result?.candidate.demandMeasure, xgboostRun.demand_measure);
  assert.ok(xgboost.blockingReasons.some((reason) => reason.includes('conversion')));
});

test('Fleet Agent preserves the existing evaluator result and classifies restrictions', () => {
  const period = generate24HourCycles(INITIAL_DEMO_FLEET)[8].demandForecast!.operatingPeriod;
  const result = runFleetAgent({ snapshotId, evidence, payload: { fleet: INITIAL_DEMO_FLEET, operatingPeriod: period } });
  assert.ok(result.result);
  for (const train of INITIAL_DEMO_FLEET) {
    const expected = evaluateTrainEligibility(train, period);
    assert.deepEqual(result.result.eligibilityResults.find((item) => item.trainId === train.trainId), expected);
  }
  assert.ok(result.result.unavailableTrainIds.includes('T-109'));
  assert.ok(result.result.maintenanceDueTrainIds.includes('T-102') || result.result.maintenanceDueTrainIds.includes('T-110'));
  assert.ok(result.result.restrictedTrainIds.includes('T-111'));
  assert.equal(result.status, 'NEEDS_REVIEW');
  assert.ok(result.warnings.some((item) => item.code === 'FLEET_DATA_UNVERIFIED'));
});

test('Fleet Agent blocks duplicate train identifiers', () => {
  const fleet = [INITIAL_DEMO_FLEET[0], { ...INITIAL_DEMO_FLEET[1], trainId: INITIAL_DEMO_FLEET[0].trainId }];
  const result = runFleetAgent({
    snapshotId, evidence,
    payload: { fleet, operatingPeriod: generate24HourCycles(fleet)[8].demandForecast!.operatingPeriod },
  });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.result, null);
});

test('Service Planning Agent calculates only from a compatible demand candidate', () => {
  const demand = syntheticDemandProposal();
  assert.ok(demand.result);
  assert.ok(demand.result.activeCycle);
  const proposal = runServicePlanningAgent({
    snapshotId, evidence,
    payload: { demandCandidate: demand.result.candidate, eligibleTrainCount: 5, depot: DEFAULT_DEPOT },
  });
  assert.equal(proposal.status, 'READY');
  assert.equal(proposal.result?.requirement.requiredDeploymentTrains, demand.result.activeCycle.requiredTrains);
  assert.equal(proposal.result?.requirement.eligibleTrainCount, 5);

  const xgboost = classifyXgboostDemand({ snapshotId, evidence, payload: xgboostRun });
  const blocked = runServicePlanningAgent({
    snapshotId, evidence,
    payload: { demandCandidate: xgboost.result?.candidate ?? null, eligibleTrainCount: 5, depot: DEFAULT_DEPOT },
  });
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal(blocked.result, null);

  const needsReviewCandidate = { ...demand.result.candidate, sourceKind: 'OTHER' as const, qualityStatus: 'NEEDS_REVIEW' as const };
  const needsReview = runServicePlanningAgent({
    snapshotId, evidence,
    payload: { demandCandidate: needsReviewCandidate, eligibleTrainCount: 5, depot: DEFAULT_DEPOT },
  });
  assert.equal(needsReview.status, 'BLOCKED');
  assert.equal(needsReview.result, null);
});

test('Scheduling Agent blocks invalid periods and missing service proposals', () => {
  const blocked = runSchedulingAgent({
    snapshotId, evidence,
    payload: {
      fleet: INITIAL_DEMO_FLEET,
      depot: DEFAULT_DEPOT,
      operatingDate: DEMO_OPERATING_DATE,
      selectedHour: 24,
      demandCycles: [],
      serviceRequirement: runServicePlanningAgent({
        snapshotId, evidence,
        payload: { demandCandidate: null, eligibleTrainCount: 0, depot: DEFAULT_DEPOT },
      }),
    },
  });
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal(blocked.result, null);
  assert.ok(blocked.blockingReasons.length > 0);
});

test('Coordinator matches the legacy rule engine across hours and scenarios', () => {
  for (const scenario of ['BASELINE', 'SURGE'] as const) {
    for (const hour of [0, 8, 17, 23]) {
      const legacyCycles = generate24HourCycles(INITIAL_DEMO_FLEET, DEFAULT_DEPOT, { operatingDate: DEMO_OPERATING_DATE, scenario });
      const legacy = executeInductionPlanning(INITIAL_DEMO_FLEET, hour, DEFAULT_DEPOT, { demandCycles: legacyCycles, operatingDate: DEMO_OPERATING_DATE });
      const coordinated = runPlanningCoordinator({
        snapshotId: `${snapshotId}:${scenario}:${hour}`,
        fleet: INITIAL_DEMO_FLEET,
        depot: DEFAULT_DEPOT,
        operatingDate: DEMO_OPERATING_DATE,
        selectedHour: hour,
        scenario,
        evidence,
      });
      assert.equal(coordinated.status, 'NEEDS_REVIEW');
      assert.deepEqual(coordinated.plan.deployedTrainIds, legacy.deployedTrainIds);
      assert.deepEqual(coordinated.plan.standbyTrainIds, legacy.standbyTrainIds);
      assert.deepEqual(coordinated.plan.maintenanceTrainIds, legacy.maintenanceTrainIds);
      assert.deepEqual(coordinated.plan.unassignedTrainIds, legacy.unassignedTrainIds);
      assert.deepEqual(coordinated.plan.eligibilityResults, legacy.eligibilityResults);
      assert.deepEqual(coordinated.plan.allocationShortage, legacy.allocationShortage);
      assert.equal(coordinated.plan.requiredTrains, legacy.requiredTrains);
      assert.equal(coordinated.plan.lookaheadProjectedDeficit, legacy.lookaheadProjectedDeficit);
      assert.equal(coordinated.plan.reward, legacy.reward);
      assert.equal(coordinated.serviceToFleetRequest.result?.requestedDeploymentTrainCount, legacy.requiredTrains);
      assert.equal(coordinated.serviceToFleetRequest.result?.requestedStandbyCount, DEFAULT_DEPOT.minStandbyBuffer);
      assert.equal(coordinated.fleetFeasibility.result?.requestMessageId, coordinated.serviceToFleetRequest.messageId);
      assert.equal(coordinated.allocationReconciliation.actualDeploymentTrainCount, legacy.deployedTrainIds.length);
      assert.equal(coordinated.allocationReconciliation.actualStandbyCount, legacy.standbyTrainIds.length);
    }
  }
});

test('Coordination blocks missing proposals and conflicting service/schedule proposals', () => {
  const coordinated = runPlanningCoordinator({
    snapshotId, fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE', evidence,
  });
  const baseProposals = proposalSet(coordinated);
  const missingDemand: DemandAgentProposal = { ...coordinated.demand, status: 'BLOCKED', result: null, blockingReasons: ['Demand input missing.'] };
  const missing = coordinateAgentProposals({
    ...baseProposals, demand: missingDemand,
  }, INITIAL_DEMO_FLEET);
  assert.equal(missing.status, 'BLOCKED');
  assert.equal(missing.plan, null);
  assert.ok(missing.blockingReasons.includes('Demand input missing.'));

  const inconsistentPlan = { ...coordinated.plan, requiredTrains: coordinated.plan.requiredTrains + 1 };
  const conflictingSchedule: SchedulingProposal = {
    ...coordinated.scheduling,
    result: { plan: inconsistentPlan },
  };
  const conflict = coordinateAgentProposals({
    ...baseProposals, scheduling: conflictingSchedule,
  }, INITIAL_DEMO_FLEET);
  assert.equal(conflict.status, 'BLOCKED');
  assert.equal(conflict.plan, null);
  assert.ok(conflict.blockingReasons.some((reason) => reason.includes('disagree on required deployment trains')));
});

test('Service-to-Fleet request preserves the original requirement and passes shared context', () => {
  const coordinated = runPlanningCoordinator({
    snapshotId, planningRunId: 'run:coordination-contract', fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE', evidence,
  });
  const request = coordinated.serviceToFleetRequest;
  const response = coordinated.fleetFeasibility;
  assert.equal(request.planningRunId, 'run:coordination-contract');
  assert.notEqual(request.planningRunId, request.fleetSnapshotReference);
  assert.equal(request.snapshotId, coordinated.snapshotId);
  assert.equal(request.fleetSnapshotReference, createFleetSnapshotReference(INITIAL_DEMO_FLEET));
  assert.deepEqual(request.operatingPeriod, coordinated.service.result?.demandCandidate.operatingPeriod);
  assert.equal(request.result?.requestedDeploymentTrainCount, coordinated.service.result?.requirement.requiredDeploymentTrains);
  assert.equal(request.result?.requestedStandbyCount, coordinated.service.result?.requirement.configuredStandbyTrains);
  assert.equal(request.result?.demandSourceReference, coordinated.demandCandidate.sourceReference);
  assert.equal(response.result?.requestMessageId, request.messageId);
  assert.equal(response.result?.requestedDeploymentTrainCount, request.result?.requestedDeploymentTrainCount);
  assert.equal(response.result?.deploymentShortage, Math.max(0,
    (request.result?.requestedDeploymentTrainCount ?? 0) - (response.result?.eligibleDeploymentCandidateCount ?? 0)));
});

test('Fleet feasibility reports candidate shortages without mutating Service requirements', () => {
  const coordinated = runPlanningCoordinator({
    snapshotId, fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE', evidence,
  });
  const originalRequirement = coordinated.service.result.requirement.requiredDeploymentTrains;
  const request = {
    ...coordinated.serviceToFleetRequest,
    result: {
      ...coordinated.serviceToFleetRequest.result!,
      requestedDeploymentTrainCount: INITIAL_DEMO_FLEET.length + 2,
      requestedStandbyCount: INITIAL_DEMO_FLEET.length + 1,
    },
  };
  const response = runFleetFeasibilityAgent(request, INITIAL_DEMO_FLEET);
  assert.equal(response.status, 'NEEDS_REVIEW');
  assert.equal(response.result?.deploymentShortage, INITIAL_DEMO_FLEET.length + 2 - coordinated.fleet.result.eligibleTrainIds.length);
  assert.equal(response.result?.standbyShortage, INITIAL_DEMO_FLEET.length + 1 - (response.result?.standbyCandidatesAvailableAfterDeployment ?? 0));
  assert.equal(coordinated.service.result.requirement.requiredDeploymentTrains, originalRequirement);
});

test('Fleet standby feasibility accounts for candidates shared with deployment', () => {
  const coordinated = runPlanningCoordinator({
    snapshotId, fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE', evidence,
  });
  const oneEligibleTrain = INITIAL_DEMO_FLEET.filter((train) => train.trainId === 'T-101');
  const request = {
    ...coordinated.serviceToFleetRequest,
    fleetSnapshotReference: createFleetSnapshotReference(oneEligibleTrain),
    result: {
      ...coordinated.serviceToFleetRequest.result!,
      requestedDeploymentTrainCount: 1,
      requestedStandbyCount: 1,
    },
  };
  const response = runFleetFeasibilityAgent(request, oneEligibleTrain);
  assert.deepEqual(response.result?.eligibleDeploymentCandidateIds, ['T-101']);
  assert.deepEqual(response.result?.eligibleStandbyCandidateIds, ['T-101']);
  assert.equal(response.result?.standbyCandidatesAvailableAfterDeployment, 0);
  assert.equal(response.result?.standbyShortage, 1);
});

test('Coordinator blocks mismatched run, period, and fleet snapshot references', () => {
  const coordinated = runPlanningCoordinator({
    snapshotId, fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE', evidence,
  });
  const base = proposalSet(coordinated);
  const wrongRun = coordinateAgentProposals({
    ...base,
    fleetFeasibility: { ...base.fleetFeasibility, planningRunId: 'other-run' },
  }, INITIAL_DEMO_FLEET);
  assert.equal(wrongRun.status, 'BLOCKED');
  assert.ok(wrongRun.blockingReasons.some((reason) => reason.includes('another planning run')));

  const wrongPeriod = coordinateAgentProposals({
    ...base,
    fleetFeasibility: {
      ...base.fleetFeasibility,
      operatingPeriod: { ...base.fleetFeasibility.operatingPeriod, end: '2026-12-01T05:01:00.000Z' },
    },
  }, INITIAL_DEMO_FLEET);
  assert.equal(wrongPeriod.status, 'BLOCKED');
  assert.ok(wrongPeriod.blockingReasons.some((reason) => reason.includes('mismatched operating period')));

  const wrongFleet = coordinateAgentProposals({
    ...base,
    serviceToFleetRequest: { ...base.serviceToFleetRequest, fleetSnapshotReference: 'other-fleet-snapshot' },
  }, INITIAL_DEMO_FLEET);
  assert.equal(wrongFleet.status, 'BLOCKED');
  assert.ok(wrongFleet.blockingReasons.some((reason) => reason.includes('fleet snapshot reference')));
});

test('Coordinator rejects duplicate, unknown, and ineligible fleet candidates', () => {
  const coordinated = runPlanningCoordinator({
    snapshotId, fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE', evidence,
  });
  const base = proposalSet(coordinated);
  const response = base.fleetFeasibility;
  assert.ok(response.result);
  const duplicate = coordinateAgentProposals({
    ...base,
    fleetFeasibility: { ...response, result: {
      ...response.result!,
      eligibleDeploymentCandidateIds: [...response.result.eligibleDeploymentCandidateIds, response.result.eligibleDeploymentCandidateIds[0]],
    } },
  }, INITIAL_DEMO_FLEET);
  assert.equal(duplicate.status, 'BLOCKED');
  assert.ok(duplicate.blockingReasons.some((reason) => reason.includes('duplicate candidate')));

  const unknownId = 'T-UNKNOWN';
  const unknown = coordinateAgentProposals({
    ...base,
    fleetFeasibility: { ...response, result: {
      ...response.result!,
      eligibleDeploymentCandidateIds: [...response.result.eligibleDeploymentCandidateIds, unknownId],
    } },
  }, INITIAL_DEMO_FLEET);
  assert.equal(unknown.status, 'BLOCKED');
  assert.ok(unknown.blockingReasons.some((reason) => reason.includes(`unknown deployment candidate ${unknownId}`)));

  const ineligibleId = 'T-109';
  const ineligible = coordinateAgentProposals({
    ...base,
    fleetFeasibility: { ...response, result: {
      ...response.result!,
      eligibleDeploymentCandidateIds: [...response.result.eligibleDeploymentCandidateIds, ineligibleId],
    } },
  }, INITIAL_DEMO_FLEET);
  assert.equal(ineligible.status, 'BLOCKED');
  assert.ok(ineligible.blockingReasons.some((reason) => reason.includes(`ineligible deployment candidate ${ineligibleId}`)));
});

test('Coordinator rejects demand-provenance and evidence mismatches in the Service request', () => {
  const coordinated = runPlanningCoordinator({
    snapshotId, fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE', evidence,
  });
  const base = proposalSet(coordinated);
  const wrongProvenance = coordinateAgentProposals({
    ...base,
    serviceToFleetRequest: {
      ...base.serviceToFleetRequest,
      result: { ...base.serviceToFleetRequest.result!, demandProvenance: 'UNKNOWN' },
    },
  }, INITIAL_DEMO_FLEET);
  assert.equal(wrongProvenance.status, 'BLOCKED');
  assert.ok(wrongProvenance.blockingReasons.some((reason) => reason.includes('demand provenance')));

  const missingEvidence = coordinateAgentProposals({
    ...base,
    serviceToFleetRequest: { ...base.serviceToFleetRequest, evidence: [] },
  }, INITIAL_DEMO_FLEET);
  assert.equal(missingEvidence.status, 'BLOCKED');
  assert.ok(missingEvidence.blockingReasons.some((reason) => reason.includes('lacks evidence for its demand source')));
});

test('Fleet content reference detects changed input but does not assert backend freshness', () => {
  const original = createFleetSnapshotReference(INITIAL_DEMO_FLEET);
  const changed = createFleetSnapshotReference(INITIAL_DEMO_FLEET.map((train, index) => index === 0
    ? { ...train, mileage: train.mileage + 1 }
    : train));
  assert.notEqual(original, changed);
  const coordinated = runPlanningCoordinator({
    snapshotId, fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE', evidence,
  });
  const mismatch = runFleetFeasibilityAgent(coordinated.serviceToFleetRequest, INITIAL_DEMO_FLEET.map((train, index) => index === 0
    ? { ...train, mileage: train.mileage + 1 }
    : train));
  assert.equal(mismatch.status, 'BLOCKED');
  assert.ok(mismatch.blockingReasons.some((reason) => reason.includes('Fleet content differs')));
});
