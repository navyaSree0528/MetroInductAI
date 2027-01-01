import assert from 'node:assert/strict';
import test from 'node:test';
import type { OperatingPeriod, TrainSet } from '../types';
import {
  DEFAULT_DEPOT,
  INITIAL_DEMO_FLEET,
  executeInductionPlanning,
  generate24HourCycles,
} from './aiInductionEngine';
import { generateFleetPreparationRecommendations } from './fleetPreparationRecommendations';
import { monitorFutureFleetReadiness } from './futureFleetReadinessMonitoring';
import { calculatePlanningSummary } from './planningSummary';

const ASSESSMENT_AT = '2026-11-30T00:00:00.000Z';
const PERIOD: OperatingPeriod = {
  start: '2026-12-01T08:00:00.000Z',
  end: '2026-12-01T09:00:00.000Z',
};

function makeTrain(overrides: Partial<TrainSet> = {}): TrainSet {
  return {
    ...INITIAL_DEMO_FLEET[0],
    id: 'preparation-test-train',
    trainId: 'PREP-101',
    depotId: 'depot-central-01',
    operationalStatus: 'AVAILABLE',
    maintenanceStatus: 'OK',
    maintenanceDueDate: '2026-12-20T00:00:00.000Z',
    mileage: 30_000,
    mileageLimitKm: 50_000,
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    fitnessCertificate: {
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2027-01-01T00:00:00.000Z',
    },
    dataProvenance: 'USER_PROVIDED',
    verificationStatus: 'VERIFIED',
    ...overrides,
  };
}

function monitor(fleet: readonly TrainSet[], period = PERIOD) {
  return monitorFutureFleetReadiness({
    fleet,
    selectedPlanningPeriod: period,
    assessmentAt: ASSESSMENT_AT,
    deadlineHorizonDays: 30,
  });
}

function recommendations(fleet: readonly TrainSet[]) {
  return generateFleetPreparationRecommendations({ monitoring: monitor(fleet) });
}

function findRecommendation(
  result: ReturnType<typeof recommendations>,
  trainId: string,
  actionCode: string,
) {
  return result.recommendations.find((recommendation) => recommendation.trainId === trainId
    && recommendation.actionCode === actionCode);
}

test('recommends review for overdue and upcoming maintenance deadlines with evidence', () => {
  const result = recommendations([
    makeTrain({ trainId: 'OVERDUE-MAINT', maintenanceDueDate: '2026-11-29T00:00:00.000Z', maintenanceStatus: 'DUE' }),
    makeTrain({ trainId: 'UPCOMING-MAINT', maintenanceDueDate: '2026-12-15T00:00:00.000Z' }),
  ]);
  const overdue = findRecommendation(result, 'OVERDUE-MAINT', 'SCHEDULE_MAINTENANCE_REVIEW');
  const upcoming = findRecommendation(result, 'UPCOMING-MAINT', 'REVIEW_MAINTENANCE_DEADLINE');
  assert.ok(overdue);
  assert.ok(upcoming);
  assert.equal(overdue.priority, 'CRITICAL');
  assert.equal(overdue.relatedDeadline?.status, 'OVERDUE');
  assert.ok(overdue.evidence.some((item) => item.field === 'maintenanceDueDate'));
  assert.match(overdue.explanation, /not a completion/i);
  assert.equal(upcoming.priority, 'MEDIUM');
  assert.equal(upcoming.humanReviewRequired, true);
});

test('recommends mileage review without diagnosing maintenance', () => {
  const result = recommendations([makeTrain({ mileage: 46_000 })]);
  const recommendation = findRecommendation(result, 'PREP-101', 'REVIEW_MILEAGE_LIMIT');
  assert.ok(recommendation);
  assert.equal(recommendation.category, 'MAINTENANCE');
  assert.match(recommendation.explanation, /not a maintenance diagnosis/i);
  assert.equal(recommendation.priority, 'LOW');
});

test('expired and selected-period certificate deadlines receive review recommendations', () => {
  const result = recommendations([
    makeTrain({
      trainId: 'EXPIRED-CERT',
      fitnessCertificate: { status: 'EXPIRED', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2026-11-29T00:00:00.000Z' },
    }),
    makeTrain({
      trainId: 'UPCOMING-CERT',
      fitnessCertificate: { status: 'VALID', validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2026-12-01T08:30:00.000Z' },
    }),
  ]);
  const expired = findRecommendation(result, 'EXPIRED-CERT', 'SCHEDULE_CERTIFICATION_REVIEW');
  const upcoming = findRecommendation(result, 'UPCOMING-CERT', 'SCHEDULE_CERTIFICATION_REVIEW');
  assert.ok(expired);
  assert.ok(upcoming);
  assert.equal(expired.priority, 'CRITICAL');
  assert.equal(expired.relatedDeadline?.status, 'OVERDUE');
  assert.equal(upcoming.priority, 'CRITICAL');
  assert.equal(upcoming.relatedDeadline?.status, 'UPCOMING');
  assert.match(expired.explanation, /no automatic certificate renewal/i);
});

test('missing and invalid certificate information creates data verification, not a physical maintenance recommendation', () => {
  const result = recommendations([
    makeTrain({ trainId: 'MISSING-CERT', fitnessCertificate: null }),
    makeTrain({ trainId: 'INVALID-CERT', fitnessCertificate: { status: 'VALID', validFrom: 'bad', validUntil: 'bad' } }),
  ]);
  for (const trainId of ['MISSING-CERT', 'INVALID-CERT']) {
    const matching = result.recommendations.filter((recommendation) => recommendation.trainId === trainId);
    assert.ok(matching.some((recommendation) => recommendation.category === 'DATA_VERIFICATION'));
    assert.ok(matching.every((recommendation) => recommendation.actionCode !== 'SCHEDULE_MAINTENANCE_REVIEW'));
    assert.ok(matching.every((recommendation) => recommendation.priority !== 'CRITICAL'));
  }
});

test('cleaning, missing readiness and active restriction produce distinct advisory actions', () => {
  const result = recommendations([
    makeTrain({ trainId: 'DIRTY', cleaningStatus: 'DIRTY' }),
    makeTrain({ trainId: 'READINESS-MISSING', operationalReadiness: undefined }),
    makeTrain({
      trainId: 'RESTRICTED',
      activeRestrictions: [{ code: 'DEPOT-REVIEW', description: 'Recorded restriction.', active: true, blocksDeployment: true, criticalMaintenance: false }],
    }),
  ]);
  assert.ok(findRecommendation(result, 'DIRTY', 'PREPARE_CLEANING'));
  assert.ok(findRecommendation(result, 'READINESS-MISSING', 'VERIFY_FLEET_RECORD'));
  assert.ok(findRecommendation(result, 'RESTRICTED', 'REVIEW_ACTIVE_RESTRICTION'));
  assert.equal(findRecommendation(result, 'RESTRICTED', 'REVIEW_ACTIVE_RESTRICTION')?.priority, 'HIGH');
});

test('unverified imported fleet records remain explicitly unverified and receive low-priority review', () => {
  const result = recommendations([makeTrain({ dataProvenance: 'IMPORTED', verificationStatus: 'UNVERIFIED' })]);
  const recommendation = result.recommendations.find((item) => item.category === 'DATA_VERIFICATION');
  assert.ok(recommendation);
  assert.equal(recommendation.dataProvenance, 'IMPORTED');
  assert.equal(recommendation.verificationStatus, 'UNVERIFIED');
  assert.equal(recommendation.priority, 'LOW');
});

test('multiple recommendations for one train remain separate and summary counts unique trains', () => {
  const result = recommendations([makeTrain({
    maintenanceDueDate: '2026-12-15T00:00:00.000Z',
    mileage: 46_000,
    cleaningStatus: 'DIRTY',
  })]);
  assert.ok(result.recommendations.filter((item) => item.trainId === 'PREP-101').length >= 3);
  assert.equal(result.summary.uniqueTrainsRequiringAttention, 1);
  assert.equal(result.summary.totalRecommendations, result.recommendations.length);
  assert.equal(result.summary.recommendationsByCategory.MAINTENANCE, 2);
});

test('same evidence and action is deduplicated deterministically', () => {
  const first = recommendations([makeTrain({ maintenanceStatus: 'DUE', maintenanceDueDate: null })]);
  const second = recommendations([makeTrain({ maintenanceStatus: 'DUE', maintenanceDueDate: null })]);
  assert.deepEqual(first.recommendations, second.recommendations);
  const identities = first.recommendations.map((item) => item.recommendationId);
  assert.equal(new Set(identities).size, identities.length);
});

test('shortage awareness links blocked trains only as possible contributors and states snapshot limitation', () => {
  const train = makeTrain({ trainId: 'BLOCKED-FOR-SHORTAGE', operationalStatus: 'UNAVAILABLE' });
  const fleet = [train];
  const cycles = generate24HourCycles(fleet, DEFAULT_DEPOT);
  const decision = executeInductionPlanning(fleet, 8, DEFAULT_DEPOT, { demandCycles: cycles });
  const planningSummary = calculatePlanningSummary(fleet, cycles, cycles[8], decision, DEFAULT_DEPOT);
  const monitored = monitor(fleet, planningSummary.selectedOperatingPeriod ?? PERIOD);
  const result = generateFleetPreparationRecommendations({ monitoring: monitored, planningSummary });
  const recommendation = result.recommendations.find((item) => item.trainId === train.trainId);

  assert.equal(result.summary.shortageAwareness.status, 'ALIGNED_COUNTS');
  assert.ok((result.summary.shortageAwareness.deploymentShortfall ?? 0) > 0);
  assert.equal(recommendation?.shortageImpact, 'COULD_CONTRIBUTE');
  assert.ok(recommendation?.relatedShortages.includes('DEPLOYMENT'));
  assert.match(result.summary.shortageAwareness.limitation ?? '', /content hash/i);
  assert.match(recommendation?.explanation ?? '', /does not establish clearance|does not guarantee/i);
});

test('does not infer shortage awareness from a mismatched planning period', () => {
  const fleet = [makeTrain({ trainId: 'BLOCKED', operationalStatus: 'UNAVAILABLE' })];
  const cycles = generate24HourCycles(fleet, DEFAULT_DEPOT);
  const decision = executeInductionPlanning(fleet, 8, DEFAULT_DEPOT, { demandCycles: cycles });
  const planningSummary = calculatePlanningSummary(fleet, cycles, cycles[8], decision, DEFAULT_DEPOT);
  const result = generateFleetPreparationRecommendations({
    monitoring: monitor(fleet, { start: '2026-12-02T08:00:00.000Z', end: '2026-12-02T09:00:00.000Z' }),
    planningSummary,
  });
  assert.equal(result.summary.shortageAwareness.status, 'PERIOD_MISMATCH');
  assert.equal(result.recommendations[0].shortageImpact, 'NOT_ASSESSABLE');
});

test('empty fleet produces an empty summary without persistence dependencies', () => {
  const result = recommendations([]);
  assert.equal(result.recommendations.length, 0);
  assert.equal(result.summary.totalRecommendations, 0);
  assert.equal(result.summary.uniqueTrainsRequiringAttention, 0);
  assert.equal(result.summary.shortageAwareness.status, 'NOT_PROVIDED');
});

test('recommendation generation does not mutate fleet, readiness, or monitoring inputs', () => {
  const fleet = [makeTrain({ maintenanceStatus: 'DUE', cleaningStatus: 'DIRTY' })];
  const fleetBefore = structuredClone(fleet);
  const monitoring = monitor(fleet);
  const monitoringBefore = structuredClone(monitoring);
  generateFleetPreparationRecommendations({ monitoring });
  assert.deepEqual(fleet, fleetBefore);
  assert.deepEqual(monitoring, monitoringBefore);
});
