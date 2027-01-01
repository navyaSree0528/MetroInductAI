import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentCore } from './agentCore';
import {
  AGENT_API_VERSION,
  serializeAgentApiResponse,
  toAgentApiResponse,
  toAgentCoreRequest,
  validateAgentApiRequest,
  validateAgentApiResponse,
  type AgentApiRequest,
  type AgentApiResponse,
} from './apiContract';
import { createDemoToolRegistry } from './index';
import { ScriptedMockDecisionProvider } from './mockDecisionProvider';

function validRequest(): AgentApiRequest {
  return {
    apiVersion: AGENT_API_VERSION,
    requestId: 'correlation-22',
    message: 'Describe the available planning foundation.',
    context: { screen: 'demo', enabled: true, count: 2 },
  };
}

function validResponse(): AgentApiResponse {
  return {
    apiVersion: AGENT_API_VERSION,
    requestId: 'correlation-22',
    status: 'completed',
    message: 'Analysis completed.',
    toolUsed: false,
    toolResults: [],
    execution: {
      iterationCount: 1,
      toolCount: 0,
      toolIds: [],
      reachedIterationLimit: false,
    },
  };
}

test('accepts a valid v1 request and preserves its correlation ID in the core adapter', () => {
  const request = validRequest();
  const validation = validateAgentApiRequest(request);
  assert.equal(validation.valid, true);
  const coreRequest = toAgentCoreRequest(request);
  assert.equal(coreRequest.requestId, request.requestId);
  assert.equal(coreRequest.message, request.message);
  assert.deepEqual(coreRequest.context, request.context);
});

test('rejects missing required request fields, invalid API versions, unknown fields, and unsafe context', () => {
  assert.equal(validateAgentApiRequest({ apiVersion: AGENT_API_VERSION, message: 'Missing ID' }).valid, false);
  assert.equal(validateAgentApiRequest({ ...validRequest(), apiVersion: 'v2' }).valid, false);
  assert.equal(validateAgentApiRequest({ ...validRequest(), extra: 'not allowed' }).valid, false);
  assert.equal(validateAgentApiRequest({ ...validRequest(), context: { nested: { private: true } } }).valid, false);
  assert.equal(validateAgentApiRequest({ ...validRequest(), context: { notFinite: Number.POSITIVE_INFINITY } }).valid, false);
});

test('validates supported response statuses and rejects malformed response structures', () => {
  assert.equal(validateAgentApiResponse(validResponse()).valid, true);
  assert.equal(validateAgentApiResponse({ ...validResponse(), status: 'running' }).valid, false);
  assert.equal(validateAgentApiResponse({ ...validResponse(), execution: undefined }).valid, false);
  assert.equal(validateAgentApiResponse({ ...validResponse(), toolUsed: true }).valid, false);
  assert.equal(validateAgentApiResponse({ ...validResponse(), extra: 'not allowed' }).valid, false);
});

test('requires a well-formed public error for failed responses', () => {
  const withValidError: AgentApiResponse = {
    ...validResponse(),
    status: 'failed',
    message: 'The agent could not complete this request.',
    error: { code: 'AGENT_FAILED', category: 'AGENT', message: 'The agent could not complete this request.' },
  };
  assert.equal(validateAgentApiResponse(withValidError).valid, true);
  assert.equal(validateAgentApiResponse({ ...withValidError, error: { code: 'bad code', message: 'broken' } }).valid, false);
  assert.equal(validateAgentApiResponse({ ...withValidError, error: { code: 'INVALID', category: 'SECRET', message: 'bad' } }).valid, false);
  assert.equal(validateAgentApiResponse({ ...validResponse(), error: withValidError.error }).valid, false);
});

test('validates tool result status, duration, payload JSON safety, and matching execution metadata', () => {
  const successful: AgentApiResponse = {
    ...validResponse(),
    toolUsed: true,
    toolResults: [{ toolId: 'system_information', status: 'SUCCESS', durationMs: 1.25, result: { mode: 'MOCK_NO_LLM' } }],
    execution: { iterationCount: 1, toolCount: 1, toolIds: ['system_information'], reachedIterationLimit: false },
  };
  assert.equal(validateAgentApiResponse(successful).valid, true);
  assert.equal(validateAgentApiResponse({ ...successful, toolResults: [{ ...successful.toolResults[0], durationMs: -1 }] }).valid, false);
  assert.equal(validateAgentApiResponse({ ...successful, toolResults: [{ toolId: 'tool', status: 'RUNNING', durationMs: 0, result: null }] }).valid, false);

  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.equal(validateAgentApiResponse({ ...successful, toolResults: [{ ...successful.toolResults[0], result: cyclic }] }).valid, false);
  assert.equal(validateAgentApiResponse({ ...successful, execution: { ...successful.execution, toolIds: ['other'] } }).valid, false);
});

test('serializes valid responses and rejects non-JSON payloads', () => {
  const serialized = serializeAgentApiResponse(validResponse());
  assert.equal(serialized.valid, true);
  if (serialized.valid) assert.deepEqual(JSON.parse(serialized.value), validResponse());

  const response = validResponse();
  response.toolUsed = true;
  response.toolResults = [{
    toolId: 'example',
    status: 'SUCCESS',
    durationMs: 1,
    result: { big: 2n } as unknown as null,
  }];
  response.execution = { iterationCount: 1, toolCount: 1, toolIds: ['example'], reachedIterationLimit: false };
  assert.equal(serializeAgentApiResponse(response).valid, false);
});

test('adapts the real Agent Core result without exposing raw tool arguments or internal errors', async () => {
  const request = validRequest();
  const core = new AgentCore(createDemoToolRegistry(), new ScriptedMockDecisionProvider([
    { kind: 'call_tool', toolName: 'planning_foundation_information', arguments: {} },
    { kind: 'finish', responseText: 'The planning library is informational only.' },
  ]));
  const internal = await core.run(toAgentCoreRequest(request));
  const adapted = toAgentApiResponse(internal);
  assert.equal(adapted.valid, true);
  if (adapted.valid) {
    assert.equal(adapted.value.apiVersion, 'v1');
    assert.equal(adapted.value.requestId, request.requestId);
    assert.equal(adapted.value.toolUsed, true);
    assert.equal(adapted.value.toolResults.length, 1);
    assert.equal(adapted.value.toolResults[0].toolId, 'planning_foundation_information');
    assert.equal('trace' in adapted.value, false);
    assert.equal('decision' in adapted.value.toolResults[0], false);
  }
});

test('maps internal execution errors to safe public messages', () => {
  const invalidInternal = {
    requestId: 'correlation-22',
    text: 'Internal stack detail should not be exposed',
    status: 'failed',
    toolUsed: false,
    trace: { requestId: 'correlation-22', originalMessage: 'private', startedAt: 'x', finishedAt: 'y', status: 'failed', iterationCount: 1, steps: [], error: { code: 'DECISION_PROVIDER_FAILED', message: 'secret provider detail' } },
    error: { code: 'DECISION_PROVIDER_FAILED', message: 'secret provider detail' },
  } as unknown as Parameters<typeof toAgentApiResponse>[0];
  const adapted = toAgentApiResponse(invalidInternal);
  assert.equal(adapted.valid, true);
  if (adapted.valid) {
    assert.equal(adapted.value.error?.message, 'The agent could not complete this request.');
    assert.equal(adapted.value.message.includes('secret'), false);
    assert.equal(adapted.value.message.includes('stack'), false);
  }
});
