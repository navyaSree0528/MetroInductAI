import assert from 'node:assert/strict';
import test from 'node:test';
import { describeSyntheticTrainingDatasetScope } from './SyntheticMmtsDemandOverview';

test('synthetic experiment metrics identify the separate training row count and profile scope', () => {
  assert.equal(
    describeSyntheticTrainingDatasetScope(683904),
    'Training metrics use 6,83,904 station-hour rows from a separate saved synthetic experiment dataset, not the 7-day scenario summary above.',
  );
});

test('synthetic experiment metrics remain scoped when row count is unavailable or invalid', () => {
  assert.match(describeSyntheticTrainingDatasetScope(undefined), /row count is unavailable/);
  assert.match(describeSyntheticTrainingDatasetScope(0), /row count is unavailable/);
  assert.match(describeSyntheticTrainingDatasetScope(Number.NaN), /row count is unavailable/);
});
