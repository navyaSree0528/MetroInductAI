import assert from 'node:assert/strict';
import test from 'node:test';
import { latestOfflinePlanningEvaluation } from './offlinePlanningEvaluation';

test('latest offline planning artifact preserves provenance and the reported MAPPO comparison', () => {
  assert.equal(latestOfflinePlanningEvaluation.source, 'ml/experiments/marl_task17_eval/evaluation_task4b_v2/report.md');
  assert.match(latestOfflinePlanningEvaluation.provenance, /synthetic simulator/);
  assert.match(latestOfflinePlanningEvaluation.provenance, /10001, 20001, 30001/);
  assert.match(latestOfflinePlanningEvaluation.simulatorSeedNote, /no random draws/);
  const coverage = latestOfflinePlanningEvaluation.metrics.find((metric) => metric.metric.startsWith('Demand coverage'));
  const deploymentUtilization = latestOfflinePlanningEvaluation.metrics.find((metric) => metric.metric.startsWith('Deployment utilization'));
  const standbyUtilization = latestOfflinePlanningEvaluation.metrics.find((metric) => metric.metric.startsWith('Standby utilization'));
  const totalUtilization = latestOfflinePlanningEvaluation.metrics.find((metric) => metric.metric.startsWith('Total selected fleet utilization'));
  const violations = latestOfflinePlanningEvaluation.metrics.find((metric) => metric.metric === 'Eligibility violations');
  assert.equal(coverage?.ruleBased, 79.63);
  assert.equal(coverage?.mappo, 52.39);
  assert.equal(deploymentUtilization?.ruleBased, 67.01);
  assert.equal(deploymentUtilization?.mappo, 44.56);
  assert.equal(standbyUtilization?.ruleBased, 16.32);
  assert.equal(totalUtilization?.ruleBased, 83.33);
  assert.equal(totalUtilization?.mappo, 58.22);
  assert.equal(violations?.ruleBased, 0);
  assert.equal(violations?.mappo, 0);
});
