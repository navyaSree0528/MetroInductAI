import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DEPOT, INITIAL_DEMO_FLEET, executeInductionPlanning, generate24HourCycles } from './aiInductionEngine';
import { calculatePlanningSummary, demandMeasureUnitLabel } from './planningSummary';

const cycles = generate24HourCycles(INITIAL_DEMO_FLEET, DEFAULT_DEPOT);

test('demand measure labels preserve each measure instead of assuming hourly passenger counts', () => {
  assert.equal(demandMeasureUnitLabel('PASSENGERS_PER_TRAIN_LOAD_WINDOW'), 'passengers / train load window');
  assert.equal(demandMeasureUnitLabel('HOURLY_STATION_ENTRIES'), 'station entries / hour');
  assert.equal(demandMeasureUnitLabel('HOURLY_ROUTE_ENTRIES'), 'route entries / hour');
  assert.equal(demandMeasureUnitLabel('HOURLY_SYSTEM_ENTRIES'), 'system entries / hour');
  assert.equal(demandMeasureUnitLabel('UNKNOWN'), 'unit unavailable');
});

test('uses configured effective capacity and existing demand requirement estimate', () => {
  const cycle = cycles[8];
  const decision = executeInductionPlanning(INITIAL_DEMO_FLEET, 8, DEFAULT_DEPOT, { demandCycles: cycles });
  const summary = calculatePlanningSummary(INITIAL_DEMO_FLEET, cycles, cycle, decision, DEFAULT_DEPOT);

  assert.equal(summary.effectivePassengerCapacityPerTrain, Math.round(1000 * 0.85));
  assert.equal(summary.forecastedPassengerDemand, cycle.predictedDemand);
  assert.equal(summary.requiredTrainEstimate, cycle.trainRequirement?.requiredDeploymentTrains);
  assert.equal(summary.peakPassengerDemand, Math.max(...cycles.map((item) => item.predictedDemand)));
  assert.equal(summary.demandProvenance, 'SYNTHETIC');
  assert.equal(summary.demandMethod, 'SYNTHETIC_BASELINE');
});

test('eligible and allocated capacity use different train counts from the same snapshot', () => {
  const cycle = cycles[8];
  const decision = executeInductionPlanning(INITIAL_DEMO_FLEET, 8, DEFAULT_DEPOT, { demandCycles: cycles });
  const summary = calculatePlanningSummary(INITIAL_DEMO_FLEET, cycles, cycle, decision, DEFAULT_DEPOT);

  assert.equal(summary.eligibleFleetCapacity, (summary.eligibleTrainCount ?? 0) * 850);
  assert.equal(summary.allocatedFleetCapacity, (summary.deployedTrainCount ?? 0) * 850);
  assert.ok((summary.eligibleTrainCount ?? 0) >= (summary.deployedTrainCount ?? 0));
  assert.ok((summary.eligibleFleetCapacity ?? 0) >= (summary.allocatedFleetCapacity ?? 0));
  assert.equal(summary.eligibleFleetCapacity, (decision.eligibilityResults?.filter((result) => result.eligibleForDeployment).length ?? 0) * 850);
  assert.equal(summary.allocatedFleetCapacity, decision.deployedTrainIds.length * 850);
});

test('shortfalls and coverage use documented allocation and demand denominators', () => {
  const cycle = cycles[8];
  const decision = executeInductionPlanning(INITIAL_DEMO_FLEET, 8, DEFAULT_DEPOT, { demandCycles: cycles });
  const summary = calculatePlanningSummary(INITIAL_DEMO_FLEET, cycles, cycle, decision, DEFAULT_DEPOT);

  assert.equal(summary.deploymentShortfall, Math.max(0, decision.requiredTrains - decision.deployedTrainIds.length));
  assert.equal(summary.standbyShortfall, Math.max(0, DEFAULT_DEPOT.minStandbyBuffer - decision.standbyTrainIds.length));
  assert.equal(summary.demandCoverageNumeratorAllocatedCapacity, summary.allocatedFleetCapacity);
  assert.equal(summary.demandCoverageDenominatorForecastDemand, cycle.predictedDemand);
  assert.equal(summary.demandCoveragePercent, Number((((summary.allocatedFleetCapacity ?? 0) / cycle.predictedDemand) * 100).toFixed(1)));
});

test('different operating hours use their corresponding cycle and plan without changing formulas', () => {
  for (const hour of [0, 8, 17, 23]) {
    const cycle = cycles[hour];
    const decision = executeInductionPlanning(INITIAL_DEMO_FLEET, hour, DEFAULT_DEPOT, { demandCycles: cycles });
    const summary = calculatePlanningSummary(INITIAL_DEMO_FLEET, cycles, cycle, decision, DEFAULT_DEPOT);
    assert.equal(summary.forecastedPassengerDemand, cycle.predictedDemand);
    assert.equal(summary.requiredTrainEstimate, decision.requiredTrains);
    assert.equal(summary.selectedOperatingPeriod?.start, cycle.demandForecast?.operatingPeriod.start);
    assert.equal(summary.selectedOperatingPeriodLabel, decision.timePeriod);
  }
});

test('empty fleet is an explicit zero-capacity snapshot while missing eligibility evidence fails closed', () => {
  const emptyCycles = generate24HourCycles([], DEFAULT_DEPOT);
  const emptyDecision = executeInductionPlanning([], 8, DEFAULT_DEPOT, { demandCycles: emptyCycles });
  const emptySummary = calculatePlanningSummary([], emptyCycles, emptyCycles[8], emptyDecision, DEFAULT_DEPOT);
  assert.equal(emptySummary.hasConsistentSnapshot, true);
  assert.equal(emptySummary.totalFleetCount, 0);
  assert.equal(emptySummary.eligibleTrainCount, 0);
  assert.equal(emptySummary.eligibleFleetCapacity, 0);
  assert.equal(emptySummary.allocatedFleetCapacity, 0);

  const incompleteDecision = { ...emptyDecision, eligibilityResults: undefined };
  const incompleteSummary = calculatePlanningSummary([], emptyCycles, emptyCycles[8], incompleteDecision, DEFAULT_DEPOT);
  assert.equal(incompleteSummary.hasConsistentSnapshot, false);
  assert.equal(incompleteSummary.eligibleTrainCount, null);
  assert.equal(incompleteSummary.eligibleFleetCapacity, null);
});

test('zero-demand coverage is unavailable rather than a division-by-zero value', () => {
  const cycle = { ...cycles[8], predictedDemand: 0, requiredTrains: 0 };
  const decision = executeInductionPlanning(INITIAL_DEMO_FLEET, 8, DEFAULT_DEPOT, { demandCycles: cycles });
  const zeroDecision = { ...decision, predictedDemand: 0, requiredTrains: 0 };
  const summary = calculatePlanningSummary(INITIAL_DEMO_FLEET, [cycle], cycle, zeroDecision, DEFAULT_DEPOT);
  assert.equal(summary.forecastedPassengerDemand, 0);
  assert.equal(summary.requiredTrainEstimate, 0);
  assert.equal(summary.demandCoveragePercent, null);
});
