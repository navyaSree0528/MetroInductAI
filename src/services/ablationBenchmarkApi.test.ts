import assert from 'node:assert/strict';
import test from 'node:test';
import { getAblationBenchmarks } from './ablationBenchmarkApi';

const originalFetch = globalThis.fetch;
const emptyResponse = () => ({ study: null, historical_run: null, current_source_status: 'BLOCKED', message: null });

test('parses a valid empty benchmark response', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify(emptyResponse()), { status: 200 });
  try {
    assert.deepEqual(await getAblationBenchmarks(), emptyResponse());
  } finally { globalThis.fetch = originalFetch; }
});

test('rejects malformed nested experiment data before returning it to a page', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    study: { study: { study_id: 's1', created_at_utc: '2026-01-01T00:00:00Z', status: 'COMPLETED' }, dataset: {}, experiments: [{ name: 'bad', status: 'COMPLETED', feature_groups: 'not-an-array', metrics: null }], reasons: [] },
    historical_run: null, current_source_status: 'READY', message: null,
  }), { status: 200 });
  try {
    await assert.rejects(getAblationBenchmarks(), /invalid benchmark artifact/i);
  } finally { globalThis.fetch = originalFetch; }
});

test('returns distinct understandable errors for unavailable and timed-out backend requests', async () => {
  globalThis.fetch = async () => { throw new TypeError('network unavailable'); };
  try {
    await assert.rejects(getAblationBenchmarks(), /benchmark service is unavailable/i);

    globalThis.fetch = (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    });
    await assert.rejects(getAblationBenchmarks(5), /benchmark request timed out/i);
  } finally { globalThis.fetch = originalFetch; }
});
