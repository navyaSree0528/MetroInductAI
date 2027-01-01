import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AgentApiError,
  agentErrorMessage,
  createAgentRequestId,
  getAgentHealth,
  parseAgentApiResponse,
  sendAgentMessage,
  type AgentApiResponse,
} from './agentApi';

function response(overrides: Partial<AgentApiResponse> = {}): AgentApiResponse {
  return {
    apiVersion: 'v1',
    requestId: 'request-1',
    status: 'completed',
    message: 'A real backend response.',
    toolUsed: false,
    toolResults: [],
    execution: { iterationCount: 1, toolCount: 0, toolIds: [], reachedIterationLimit: false },
    error: null,
    ...overrides,
  };
}

async function withFetch(mockFetch: typeof fetch, run: () => Promise<void>) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('request sends v1 contract, generated correlation ID, session ID, and user message', async () => {
  let requestUrl = '';
  let requestInit: RequestInit | undefined;
  const expected = response();

  await withFetch((async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify(expected), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch, async () => {
    const result = await sendAgentMessage({ message: 'Explain the planner.', sessionId: 'session-1', requestId: 'request-1' });
    assert.equal(result.message, expected.message);
  });

  assert.ok(requestUrl.endsWith('/api/v1/agent/run'));
  assert.equal(requestInit?.method, 'POST');
  assert.equal(requestInit?.credentials, 'omit');
  assert.equal(requestInit?.headers && (requestInit.headers as Record<string, string>)['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    apiVersion: 'v1',
    requestId: 'request-1',
    sessionId: 'session-1',
    message: 'Explain the planner.',
  });
  assert.ok(createAgentRequestId().length > 8);
});

test('valid failed response with tool metadata is preserved for honest activity display', async () => {
  const failed = response({
    status: 'failed',
    message: 'No planning calculation was run.',
    toolUsed: true,
    toolResults: [{
      toolId: 'calculate_demand_to_induction_plan',
      status: 'INVALID_ARGUMENTS',
      durationMs: 0,
      error: { code: 'INVALID_ARGUMENTS', category: 'VALIDATION', message: 'Missing inputs.' },
    }],
    execution: {
      iterationCount: 1,
      toolCount: 1,
      toolIds: ['calculate_demand_to_induction_plan'],
      reachedIterationLimit: false,
    },
    error: { code: 'INVALID_ARGUMENTS', category: 'VALIDATION', message: 'Missing inputs.' },
  });
  await withFetch((async () => new Response(JSON.stringify(failed), { status: 422 })) as typeof fetch, async () => {
    const result = await sendAgentMessage({ message: 'Calculate it', sessionId: 's', requestId: 'request-1' });
    assert.equal(result.status, 'failed');
    assert.equal(result.toolResults[0].toolId, 'calculate_demand_to_induction_plan');
  });
});

test('malformed responses and mismatched request IDs are rejected', () => {
  assert.throws(() => parseAgentApiResponse({ hello: 'world' }, 'request-1'), AgentApiError);
  assert.throws(() => parseAgentApiResponse(response({ requestId: 'another-id' }), 'request-1'), AgentApiError);
  assert.throws(() => parseAgentApiResponse(response({
    toolUsed: true,
  }), 'request-1'), AgentApiError);
});

test('network and timeout failures use understandable local messages', async () => {
  await withFetch((async () => { throw new Error('socket details must not be shown'); }) as typeof fetch, async () => {
    await assert.rejects(
      sendAgentMessage({ message: 'Hello', sessionId: 's' }),
      (error: unknown) => error instanceof AgentApiError && error.kind === 'NETWORK' &&
        error.message.includes('configured local backend URL') && !error.message.includes('socket') && !error.message.includes('8000'),
    );
  });

  await withFetch(((_input, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  })) as typeof fetch, async () => {
    await assert.rejects(
      sendAgentMessage({ message: 'Hello', sessionId: 's', timeoutMs: 5 }),
      (error: unknown) => error instanceof AgentApiError && error.kind === 'TIMEOUT',
    );
  });
});

test('HTTP rate-limit and backend failures are mapped to safe messages', async () => {
  for (const [status, expectedKind] of [[429, 'HTTP'], [503, 'HTTP']] as const) {
    await withFetch((async () => new Response('internal traceback', { status })) as typeof fetch, async () => {
      await assert.rejects(
        sendAgentMessage({ message: 'Hello', sessionId: 's' }),
        (error: unknown) => error instanceof AgentApiError && error.kind === expectedKind && error.statusCode === status && !error.message.includes('traceback'),
      );
    });
  }

  await withFetch((async () => new Response('{', { status: 200 })) as typeof fetch, async () => {
    await assert.rejects(
      sendAgentMessage({ message: 'Hello', sessionId: 's' }),
      (error: unknown) => error instanceof AgentApiError && error.kind === 'INVALID_RESPONSE',
    );
  });
});

test('health endpoint reports local backend mode and status', async () => {
  await withFetch((async (input) => {
    assert.ok(String(input).endsWith('/api/v1/agent/health'));
    return new Response(JSON.stringify({
      status: 'healthy',
      service: 'MetroInductAI Agent',
      apiVersion: 'v1',
      mode: 'LLM_NOT_CONFIGURED',
    }), { status: 200 });
  }) as typeof fetch, async () => {
    const health = await getAgentHealth();
    assert.equal(health.mode, 'LLM_NOT_CONFIGURED');
  });
});

test('known backend errors are presented without provider internals', () => {
  const message = agentErrorMessage({
    code: 'LLM_NOT_CONFIGURED',
    category: 'AGENT',
    message: 'secret provider detail',
  });
  assert.match(message, /server-side Gemini key is not configured/);
  assert.doesNotMatch(message, /secret provider detail/);
  assert.equal(agentErrorMessage({
    code: 'UNEXPECTED_BACKEND_ERROR',
    category: 'AGENT',
    message: 'C:\\internal\\stack.py:123 secret traceback',
  }), 'The local agent could not complete this request. Please try again.');
});
