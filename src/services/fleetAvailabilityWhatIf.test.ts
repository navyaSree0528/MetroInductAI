import assert from 'node:assert/strict';
import test from 'node:test';
import type { OperatingPeriod, TrainSet } from '../types';
import { DEFAULT_DEPOT, INITIAL_DEMO_FLEET, executeInductionPlanning, generate24HourCycles, getDemoOperatingPeriod } from './aiInductionEngine';
import { simulateFleetAvailabilityWhatIf, type FleetAvailabilityOverride, type FleetAvailabilityWhatIfInput } from './fleetAvailabilityWhatIf';
import type { FleetPreparationRecommendationsResult } from './fleetPreparationRecommendations';

const ASSESSMENT_AT = '2026-11-30T00:00:00.000Z';
const OPERATING_DATE = '2026-12-01';
const SELECTED_HOUR = 8;
const PERIOD = getDemoOperatingPeriod(SELECTED_HOUR, OPERATING_DATE);

function makeTrain(index: number, overrides: Partial<TrainSet> = {}): TrainSet {
  return {
    ...INITIAL_DEMO_FLEET[0],
    id: `what-if-${index}`,
    trainId: `WHAT-${String(index).padStart(3, '0')}`,
    depotId: DEFAULT_DEPOT.id,
    operationalStatus: 'AVAILABLE',
    maintenanceStatus: 'OK',
    maintenanceDueDate: '2027-01-01T00:00:00.000Z',
    mileage: 25_000 + index,
    mileageLimitKm: 50_000,
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentAssignment: null,
    activeRestrictions: [],
    fitnessCertificate: {
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2027-01-01T00:00:00.000Z',
    },
    dataProvenance: index % 2 === 0 ? 'SYNTHETIC_DEMO' : 'USER_PROVIDED',
    verificationStatus: index % 2 === 0 ? 'UNVERIFIED' : 'VERIFIED',
    ...overrides,
  };
}

function input(fleet: readonly TrainSet[], overrides: readonly FleetAvailabilityOverride[] = [], patch: Partial<FleetAvailabilityWhatIfInput> = {}): FleetAvailabilityWhatIfInput {
  return {
    scenarioId: 'what-if-test-01',
    scenarioName: 'Test scenario',
    mode: 'WHAT_IF',
    assessmentAt: ASSESSMENT_AT,
    planningPeriod: PERIOD,
    operatingDate: OPERATING_DATE,
    selectedHour: SELECTED_HOUR,
    demandScenario: 'BASELINE',
    fleetSnapshot: fleet,
    depot: DEFAULT_DEPOT,
    overrides,
    ...patch,
  };
}

function override(type: FleetAvailabilityOverride['type'], trainId: string): FleetAvailabilityOverride {
  return { type, trainId, operatingPeriod: PERIOD } as FleetAvailabilityOverride;
}

function fleetForExactDeploymentCount(): TrainSet[] {
  const seedFleet = Array.from({ length: 8 }, (_, index) => makeTrain(index + 1));
  const cycles = generate24HourCycles(seedFleet, DEFAULT_DEPOT, { operatingDate: OPERATING_DATE });
  const requirement = cycles[SELECTED_HOUR].requiredTrains;
  return Array.from({ length: Math.max(1, requirement) }, (_, index) => makeTrain(index + 1));
}

function fleetForExactDeploymentAndStandby(): TrainSet[] {
  const seed = fleetForExactDeploymentCount();
  const target = seed[0] ? generate24HourCycles(seed, DEFAULT_DEPOT, { operatingDate: OPERATING_DATE })[SELECTED_HOUR].requiredTrains : 0;
  return Array.from({ length: Math.max(1, target) + DEFAULT_DEPOT.minStandbyBuffer }, (_, index) => makeTrain(index + 1));
}

test('baseline with no overrides runs the same deterministic plan twice', () => {
  const fleet = fleetForExactDeploymentAndStandby();
  const result = simulateFleetAvailabilityWhatIf(input(fleet));
  assert.equal(result.simulated, true);
  assert.equal(result.baselineResult.plan.requiredTrains, result.scenarioResult.plan.requiredTrains);
  assert.deepEqual(result.baselineResult.plan.deployedTrainIds, result.scenarioResult.plan.deployedTrainIds);
  assert.deepEqual(result.baselineResult.plan.standbyTrainIds, result.scenarioResult.plan.standbyTrainIds);
  assert.equal(result.comparison.changedTrainAssignments.length, 0);
  assert.equal(result.comparison.trainsRemovedFromEligibility.length, 0);
});

test('one train can be hypothetically unavailable without changing the source snapshot', () => {
  const fleet = fleetForExactDeploymentAndStandby();
  const original = structuredClone(fleet);
  const trainId = fleet[0].trainId;
  const result = simulateFleetAvailabilityWhatIf(input(fleet, [override('TEMPORARY_UNAVAILABILITY', trainId)]));
  assert.deepEqual(fleet, original);
  assert.deepEqual(result.comparison.newlyUnavailableTrainIds, [trainId]);
  assert.ok(result.comparison.trainsRemovedFromEligibility.some((item) => item.trainId === trainId));
  assert.ok(result.comparison.changedTrainAssignments.some((item) => item.trainId === trainId));
  assert.equal(result.scenarioResult.plan.eligibilityResults?.find((item) => item.trainId === trainId)?.eligibleForDeployment, false);
});

test('multiple trains can be made unavailable in one what-if', () => {
  const fleet = fleetForExactDeploymentAndStandby();
  const trainIds = fleet.slice(0, 2).map((train) => train.trainId);
  const result = simulateFleetAvailabilityWhatIf(input(fleet, trainIds.map((id) => override('TEMPORARY_UNAVAILABILITY', id))));
  assert.deepEqual(result.comparison.newlyUnavailableTrainIds, trainIds);
  assert.equal(result.comparison.scenarioEligibleFleetCount, result.comparison.originalEligibleFleetCount - 2);
});

test('maintenance hold uses the existing eligibility and allocation path and reports capacity change', () => {
  const fleet = fleetForExactDeploymentAndStandby();
  const trainId = fleet[0].trainId;
  const result = simulateFleetAvailabilityWhatIf(input(fleet, [override('MAINTENANCE_HOLD', trainId)]));
  assert.equal(result.scenarioResult.plan.eligibilityResults?.find((item) => item.trainId === trainId)?.eligibleForDeployment, false);
  assert.equal(result.scenarioResult.plan.maintenanceTrainIds.includes(trainId), true);
  assert.equal(result.comparison.scenarioEligibleFleetCapacity, (result.comparison.originalEligibleFleetCapacity ?? 0) - Math.round(DEFAULT_DEPOT.nominalTrainCapacity * DEFAULT_DEPOT.comfortFactor));
  assert.deepEqual(result.comparison.newMaintenanceHoldTrainIds, [trainId]);
});

test('cleaning and operational-readiness restrictions use existing eligibility rules', () => {
  const fleet = fleetForExactDeploymentAndStandby();
  const cleaningId = fleet[0].trainId;
  const readinessId = fleet[1].trainId;
  const result = simulateFleetAvailabilityWhatIf(input(fleet, [
    override('CLEANING_RESTRICTION', cleaningId),
    override('READINESS_RESTRICTION', readinessId),
  ]));
  assert.equal(result.scenarioResult.plan.eligibilityResults?.find((item) => item.trainId === cleaningId)?.eligibleForDeployment, false);
  assert.equal(result.scenarioResult.plan.eligibilityResults?.find((item) => item.trainId === readinessId)?.eligibleForDeployment, false);
  assert.equal(result.comparison.scenarioEligibleFleetCount, result.comparison.originalEligibleFleetCount - 2);
});

test('deployment shortage increases when available deployment capacity is reduced below requirement', () => {
  const fleet = fleetForExactDeploymentCount();
  const result = simulateFleetAvailabilityWhatIf(input(fleet, [override('TEMPORARY_UNAVAILABILITY', fleet[0].trainId)]));
  assert.equal(result.comparison.originalDeploymentShortage, 0);
  assert.equal(result.comparison.scenarioDeploymentShortage, 1);
  assert.equal(result.comparison.deploymentShortageRemains, true);
});

test('standby shortage increases when one baseline standby train becomes unavailable', () => {
  const fleet = fleetForExactDeploymentAndStandby();
  const baseline = simulateFleetAvailabilityWhatIf(input(fleet));
  const standbyTrainId = baseline.baselineResult.plan.standbyTrainIds[0];
  assert.ok(standbyTrainId);
  const result = simulateFleetAvailabilityWhatIf(input(fleet, [override('TEMPORARY_UNAVAILABILITY', standbyTrainId)]));
  assert.equal(result.comparison.originalStandbyShortage, 0);
  assert.equal(result.comparison.scenarioStandbyShortage, 1);
  assert.equal(result.comparison.standbyShortageRemains, true);
});

test('changed assignments and eligibility removals identify affected trains', () => {
  const fleet = fleetForExactDeploymentAndStandby();
  const result = simulateFleetAvailabilityWhatIf(input(fleet, [override('TEMPORARY_UNAVAILABILITY', fleet[0].trainId)]));
  const assignment = result.comparison.changedTrainAssignments.find((item) => item.trainId === fleet[0].trainId);
  assert.ok(assignment);
  assert.notEqual(assignment.baselineAssignment, assignment.scenarioAssignment);
  assert.deepEqual(result.comparison.trainsRemovedFromEligibility.find((item) => item.trainId === fleet[0].trainId)?.removedFrom, ['DEPLOYMENT', 'STANDBY']);
});

test('unknown train IDs, duplicate/conflicting field overrides and malformed dates are rejected', () => {
  const fleet = [makeTrain(1)];
  assert.throws(() => simulateFleetAvailabilityWhatIf(input(fleet, [override('MAINTENANCE_HOLD', 'NO-SUCH-TRAIN')])), /Unknown train ID/);
  assert.throws(() => simulateFleetAvailabilityWhatIf(input(fleet, [
    override('TEMPORARY_UNAVAILABILITY', fleet[0].trainId),
    override('TEMPORARY_UNAVAILABILITY', fleet[0].trainId),
  ])), /Duplicate or conflicting/);
  assert.throws(() => simulateFleetAvailabilityWhatIf(input(fleet, [], { assessmentAt: 'not-a-date' })), /Assessment timestamp/);
});

test('invalid or mismatched planning periods and unsupported override types fail closed', () => {
  const fleet = [makeTrain(1)];
  assert.throws(() => simulateFleetAvailabilityWhatIf(input(fleet, [], { planningPeriod: { start: 'bad', end: 'bad' } })), /Planning period/);
  assert.throws(() => simulateFleetAvailabilityWhatIf(input(fleet, [], { selectedHour: 24 })), /Selected hour/);
  const unsupported = { type: 'CERTIFICATE_RENEWAL', trainId: fleet[0].trainId, operatingPeriod: PERIOD } as unknown as FleetAvailabilityOverride;
  assert.throws(() => simulateFleetAvailabilityWhatIf(input(fleet, [unsupported])), /Unsupported hypothetical fleet override type/);
});

test('multiple distinct overrides for different trains and fields are supported', () => {
  const fleet = [makeTrain(1), makeTrain(2), makeTrain(3)];
  const result = simulateFleetAvailabilityWhatIf(input(fleet, [
    override('TEMPORARY_UNAVAILABILITY', fleet[0].trainId),
    override('MAINTENANCE_HOLD', fleet[1].trainId),
    override('CLEANING_RESTRICTION', fleet[2].trainId),
  ]));
  assert.equal(result.overrides.length, 3);
  assert.equal(result.comparison.trainsRemovedFromEligibility.length, 3);
});

test('restore baseline mode requires no overrides and returns baseline-equivalent assignments', () => {
  const fleet = fleetForExactDeploymentAndStandby();
  const restored = simulateFleetAvailabilityWhatIf(input(fleet, [], { mode: 'RESTORE_BASELINE' }));
  assert.deepEqual(restored.baselineResult.plan.deployedTrainIds, restored.scenarioResult.plan.deployedTrainIds);
  assert.deepEqual(restored.baselineResult.plan.standbyTrainIds, restored.scenarioResult.plan.standbyTrainIds);
  assert.deepEqual(restored.comparison.changedTrainAssignments, []);
  assert.throws(() => simulateFleetAvailabilityWhatIf(input(fleet, [override('CLEANING_RESTRICTION', fleet[0].trainId)], { mode: 'RESTORE_BASELINE' })), /cannot include hypothetical overrides/);
});

test('scenario plan matches direct execution of the existing allocator', () => {
  const fleet = fleetForExactDeploymentAndStandby();
  const affectedId = fleet[0].trainId;
  const result = simulateFleetAvailabilityWhatIf(input(fleet, [override('MAINTENANCE_HOLD', affectedId)]));
  const scenarioFleet = fleet.map((train) => train.trainId === affectedId ? { ...train, maintenanceStatus: 'IN_PROGRESS' as const } : { ...train });
  const expected = executeInductionPlanning(scenarioFleet, SELECTED_HOUR, DEFAULT_DEPOT, {
    demandCycles: result.scenarioResult.demandCycles,
    operatingDate: OPERATING_DATE,
  });
  assert.deepEqual(result.scenarioResult.plan.deployedTrainIds, expected.deployedTrainIds);
  assert.deepEqual(result.scenarioResult.plan.standbyTrainIds, expected.standbyTrainIds);
  assert.deepEqual(result.scenarioResult.plan.eligibilityResults, expected.eligibilityResults);
});

test('empty fleet is supported and synthetic provenance remains in planning output', () => {
  const empty = simulateFleetAvailabilityWhatIf(input([]));
  assert.equal(empty.comparison.originalEligibleFleetCount, 0);
  assert.equal(empty.comparison.scenarioEligibleFleetCount, 0);
  const fleet = [makeTrain(2)];
  const result = simulateFleetAvailabilityWhatIf(input(fleet));
  assert.equal(result.baselineResult.fleet.result?.eligibilityResults[0]?.trainId, fleet[0].trainId);
  assert.equal(result.baselineResult.demandCandidate.provenance, 'SYNTHETIC');
  assert.equal(fleet[0].dataProvenance, 'SYNTHETIC_DEMO');
});

test('outputs are simulated and independent; original fleet snapshot and nested values remain unchanged', () => {
  const fleet = [makeTrain(1, { activeRestrictions: [{ code: 'R1', description: 'source restriction', active: false, blocksDeployment: true, criticalMaintenance: false }] })];
  const before = structuredClone(fleet);
  const result = simulateFleetAvailabilityWhatIf(input(fleet, [override('CLEANING_RESTRICTION', fleet[0].trainId)]));
  assert.deepEqual(fleet, before);
  assert.notEqual(result.scenarioResult.plan, result.baselineResult.plan);
  assert.equal(result.simulated, true);
  assert.ok(result.assumptionsAndLimitations.some((item) => /no fleet record.*Firebase/i.test(item)));
});

test('preparation recommendations are linked only for matching periods and remaining shortages', () => {
  const fleet = [makeTrain(1, { operationalStatus: 'UNAVAILABLE' }), ...Array.from({ length: 5 }, (_, index) => makeTrain(index + 2))];
  const blockedRecommendations: FleetPreparationRecommendationsResult = {
    assessmentAt: ASSESSMENT_AT,
    selectedPlanningPeriod: PERIOD,
    recommendations: [{
      recommendationId: 'recommendation-one',
      trainId: fleet[0].trainId,
      category: 'OPERATIONAL_READINESS' as const,
      actionCode: 'REVIEW_OPERATIONAL_AVAILABILITY' as const,
      priority: 'HIGH' as const,
      recommendedAction: 'Review availability',
      explanation: 'Recorded unavailable.',
      evidence: [],
      currentReadiness: 'BLOCKED' as const,
      relatedDeadline: null,
      dataProvenance: 'USER_PROVIDED' as const,
      verificationStatus: 'VERIFIED' as const,
      humanReviewRequired: true as const,
      shortageImpact: 'COULD_CONTRIBUTE' as const,
      relatedShortages: ['DEPLOYMENT'] as const,
    }],
    summary: {
      totalRecommendations: 1,
      criticalRecommendations: 0,
      highPriorityRecommendations: 1,
      mediumPriorityRecommendations: 0,
      lowPriorityRecommendations: 0,
      uniqueTrainsRequiringAttention: 1,
      recommendationsByCategory: {
        MAINTENANCE: 0,
        CERTIFICATION: 0,
        CLEANING_READINESS: 0,
        OPERATIONAL_READINESS: 1,
        OPERATIONAL_RESTRICTION: 0,
        DATA_VERIFICATION: 0,
      },
      shortageAwareness: {
        status: 'ALIGNED_COUNTS',
        requiredDeploymentTrains: 1,
        eligibleTrainCount: 0,
        deploymentShortfall: 1,
        standbyShortfall: 0,
        potentiallyAffectedDeploymentTrainCount: 1,
        potentiallyAffectedStandbyTrainCount: 0,
        potentiallyAffectedUniqueTrainCount: 1,
        limitation: 'Test counts only.',
      },
    },
  };
  const linked = simulateFleetAvailabilityWhatIf(input(fleet, [], { preparationRecommendations: blockedRecommendations }));
  assert.equal(linked.preparationRecommendationLinkStatus, 'LINKED');
  assert.equal(linked.relevantPreparationRecommendations[0]?.recommendationId, 'recommendation-one');
  assert.match(linked.relevantPreparationRecommendations[0]?.limitation ?? '', /does not perform its action/i);
  const mismatched = simulateFleetAvailabilityWhatIf(input(fleet, [], {
    preparationRecommendations: { ...blockedRecommendations, selectedPlanningPeriod: { start: '2026-12-02T02:30:00.000Z', end: '2026-12-02T03:30:00.000Z' } },
  }));
  assert.equal(mismatched.preparationRecommendationLinkStatus, 'PERIOD_MISMATCH');
  assert.deepEqual(mismatched.relevantPreparationRecommendations, []);
});

test('override periods must match the selected planning period', () => {
  const invalidPeriod: OperatingPeriod = { start: '2026-12-02T02:30:00.000Z', end: '2026-12-02T03:30:00.000Z' };
  const invalidOverride: FleetAvailabilityOverride = { type: 'TEMPORARY_UNAVAILABILITY', trainId: 'WHAT-001', operatingPeriod: invalidPeriod };
  assert.throws(() => simulateFleetAvailabilityWhatIf(input([makeTrain(1)], [invalidOverride])), /does not match the selected planning period/);
});
