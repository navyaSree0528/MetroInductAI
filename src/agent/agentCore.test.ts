import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentCore } from './agentCore';
import { createDemoToolRegistry } from './index';
import { ScriptedMockDecisionProvider, SafeMockDecisionProvider } from './mockDecisionProvider';
import { AgentToolRegistry } from './toolRegistry';
import type {
  AgentDecisionContext,
  AgentDecisionProvider,
  AgentInputSchema,
  AgentTool,
  ValidationResult,
} from './types';

interface DoubleInput { value: number }
interface DoubleOutput { doubled: number }

function doubleTool(
  execute: (input: DoubleInput) => DoubleOutput | Promise<DoubleOutput> = ({ value }) => ({ doubled: value * 2 }),
  onExecute: () => void = () => {},
): AgentTool<DoubleInput, DoubleOutput> {
  const inputSchema: AgentInputSchema = {
    type: 'object',
    description: 'A number to double.',
    properties: { value: { type: 'number', description: 'Finite input value.' } },
    required: ['value'],
    additionalProperties: false,
  };
  return {
    id: 'double_value',
    description: 'Doubles a finite number for testing.',
    permission: 'ANALYSIS',
    inputSchema,
    validateInput(value: unknown): ValidationResult<DoubleInput> {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { valid: false, issues: ['Input must be an object.'] };
      }
      const candidate = value as Record<string, unknown>;
      if (Object.keys(candidate).some((key) => key !== 'value')) {
        return { valid: false, issues: ['Unexpected input property.'] };
      }
      if (typeof candidate.value !== 'number' || !Number.isFinite(candidate.value)) {
        return { valid: false, issues: ['value must be a finite number.'] };
      }
      return { valid: true, value: { value: candidate.value } };
    },
    validateOutput(value: unknown): ValidationResult<DoubleOutput> {
      if (typeof value !== 'object' || value === null || typeof (value as Record<string, unknown>).doubled !== 'number') {
        return { valid: false, issues: ['Output must contain a numeric doubled value.'] };
      }
      return { valid: true, value: value as DoubleOutput };
    },
    execute(input) {
      onExecute();
      return execute(input);
    },
  };
}

function request(message = 'Run a safe analysis') {
  return { requestId: 'request-1', message, timestamp: '2026-11-28T12:00:00.000Z' };
}

test('registry registers, retrieves, lists, and prevents duplicate tools', () => {
  const registry = new AgentToolRegistry();
  const tool = doubleTool();
  registry.register(tool);
  assert.equal(registry.has('double_value'), true);
  assert.equal(registry.get('double_value')?.description, tool.description);
  assert.deepEqual(registry.list().map((item) => item.id), ['double_value']);
  assert.throws(() => registry.register(tool), /already registered/);
});

test('unknown tool is returned as a structured error and does not execute another tool', async () => {
  let executionCount = 0;
  const registry = new AgentToolRegistry();
  registry.register(doubleTool(undefined, () => { executionCount += 1; }));
  const result = await registry.execute('not_registered', { value: 4 });
  assert.equal(result.status, 'UNKNOWN_TOOL');
  assert.equal(executionCount, 0);
});

test('valid arguments execute and invalid arguments do not execute the tool', async () => {
  let executionCount = 0;
  const registry = new AgentToolRegistry();
  registry.register(doubleTool(undefined, () => { executionCount += 1; }));

  const success = await registry.execute('double_value', { value: 4 });
  assert.equal(success.status, 'SUCCESS');
  if (success.status === 'SUCCESS') assert.deepEqual(success.data, { doubled: 8 });
  assert.equal(executionCount, 1);

  const invalid = await registry.execute('double_value', { value: Number.NaN });
  assert.equal(invalid.status, 'INVALID_ARGUMENTS');
  assert.equal(executionCount, 1);
});

test('tool exceptions and malformed output become structured failures', async () => {
  const registry = new AgentToolRegistry();
  registry.register(doubleTool(() => { throw new Error('test tool exception'); }));
  const failure = await registry.execute('double_value', { value: 2 });
  assert.equal(failure.status, 'EXECUTION_FAILED');
  if (failure.status === 'EXECUTION_FAILED') assert.match(failure.error.message, /test tool exception/);

  const invalidOutputRegistry = new AgentToolRegistry();
  invalidOutputRegistry.register(doubleTool(() => ({ doubled: 'wrong' } as unknown as DoubleOutput)));
  const invalidOutput = await invalidOutputRegistry.execute('double_value', { value: 2 });
  assert.equal(invalidOutput.status, 'INVALID_OUTPUT');
});

test('malformed tool validator results fail safely instead of escaping the registry', async () => {
  const malformedInputRegistry = new AgentToolRegistry();
  malformedInputRegistry.register({
    ...doubleTool(),
    validateInput: () => undefined as unknown as ValidationResult<DoubleInput>,
  });
  const badInputValidation = await malformedInputRegistry.execute('double_value', { value: 1 });
  assert.equal(badInputValidation.status, 'INVALID_ARGUMENTS');

  const malformedOutputRegistry = new AgentToolRegistry();
  malformedOutputRegistry.register({
    ...doubleTool(),
    validateOutput: () => ({ valid: false, issues: 'not-an-array' }) as unknown as ValidationResult<DoubleOutput>,
  });
  const badOutputValidation = await malformedOutputRegistry.execute('double_value', { value: 1 });
  assert.equal(badOutputValidation.status, 'INVALID_OUTPUT');
});

test('demo registry exposes two safe informational tools', async () => {
  const registry = createDemoToolRegistry();
  assert.deepEqual(registry.list().map((tool) => tool.id), [
    'planning_foundation_information',
    'system_information',
  ]);
  const system = await registry.execute('system_information', {});
  assert.equal(system.status, 'SUCCESS');
  if (system.status === 'SUCCESS') {
    assert.deepEqual((system.data as { toolNames: string[] }).toolNames, registry.list().map((tool) => tool.id));
  }
  const planning = await registry.execute('planning_foundation_information', {});
  assert.equal(planning.status, 'SUCCESS');
  if (planning.status === 'SUCCESS') assert.equal((planning.data as { readOnly: boolean }).readOnly, true);
});

test('agent can finish without using a tool and records request/status trace', async () => {
  const registry = createDemoToolRegistry();
  const response = await new AgentCore(registry, new SafeMockDecisionProvider()).run(request());
  assert.equal(response.status, 'completed');
  assert.equal(response.toolUsed, false);
  assert.equal(response.trace.requestId, 'request-1');
  assert.equal(response.trace.originalMessage, 'Run a safe analysis');
  assert.equal(response.trace.status, 'completed');
  assert.equal(response.trace.iterationCount, 1);
  assert.equal(response.trace.steps[0].decision?.kind, 'finish');
});

test('agent invokes a registered tool, exposes result to next decision, and finishes', async () => {
  const registry = new AgentToolRegistry();
  registry.register(doubleTool());
  let observedResult: unknown;
  const provider: AgentDecisionProvider = {
    decide(context: AgentDecisionContext) {
      if (context.iteration === 1) return { kind: 'call_tool', toolName: 'double_value', arguments: { value: 9 } };
      observedResult = context.toolHistory[0]?.result;
      return { kind: 'finish', responseText: 'Analysis complete.' };
    },
  };

  const response = await new AgentCore(registry, provider).run(request());
  assert.equal(response.status, 'completed');
  assert.equal(response.toolUsed, true);
  assert.equal(response.trace.steps[0].toolResult?.status, 'SUCCESS');
  assert.deepEqual(observedResult, response.trace.steps[0].toolResult);
  assert.equal(response.trace.iterationCount, 2);
});

test('failed tool ends the loop and records the failure', async () => {
  const registry = new AgentToolRegistry();
  registry.register(doubleTool(() => { throw new Error('failure for trace'); }));
  const provider = new ScriptedMockDecisionProvider([
    { kind: 'call_tool', toolName: 'double_value', arguments: { value: 1 } },
    { kind: 'finish', responseText: 'Must not be reached.' },
  ]);
  const response = await new AgentCore(registry, provider).run(request());
  assert.equal(response.status, 'failed');
  assert.equal(response.trace.steps.length, 1);
  assert.equal(response.trace.steps[0].toolResult?.status, 'EXECUTION_FAILED');
  assert.equal(response.error?.code, 'TOOL_EXECUTION_FAILED');
});

test('invalid tool name and invalid arguments fail safely without execution', async () => {
  let executionCount = 0;
  const registry = new AgentToolRegistry();
  registry.register(doubleTool(undefined, () => { executionCount += 1; }));
  const unknown = await new AgentCore(registry, new ScriptedMockDecisionProvider([
    { kind: 'call_tool', toolName: 'arbitrary_function', arguments: {} },
  ])).run(request());
  assert.equal(unknown.status, 'failed');
  assert.equal(unknown.trace.steps[0].toolResult?.status, 'UNKNOWN_TOOL');
  assert.equal(executionCount, 0);

  const invalid = await new AgentCore(registry, new ScriptedMockDecisionProvider([
    { kind: 'call_tool', toolName: 'double_value', arguments: { value: 'not a number' } },
  ])).run(request());
  assert.equal(invalid.status, 'failed');
  assert.equal(invalid.trace.steps[0].toolResult?.status, 'INVALID_ARGUMENTS');
  assert.equal(executionCount, 0);
});

test('agent terminates at configured iteration limit and does not request another decision', async () => {
  const registry = new AgentToolRegistry();
  registry.register(doubleTool());
  const response = await new AgentCore(registry, new ScriptedMockDecisionProvider([
    { kind: 'call_tool', toolName: 'double_value', arguments: { value: 1 } },
    { kind: 'call_tool', toolName: 'double_value', arguments: { value: 2 } },
    { kind: 'finish', responseText: 'Must not be reached.' },
  ]), { maxIterations: 2 }).run(request());
  assert.equal(response.status, 'max_iterations_reached');
  assert.equal(response.trace.iterationCount, 2);
  assert.equal(response.trace.steps.length, 2);
  assert.equal(response.error?.code, 'MAX_ITERATIONS_REACHED');
});

test('repeated identical tool calls are bounded by the hard iteration cap', async () => {
  let decisionCount = 0;
  const registry = new AgentToolRegistry();
  registry.register(doubleTool());
  const repeatingProvider: AgentDecisionProvider = {
    decide() {
      decisionCount += 1;
      return { kind: 'call_tool', toolName: 'double_value', arguments: { value: 1 } };
    },
  };
  const response = await new AgentCore(registry, repeatingProvider, { maxIterations: 3 }).run(request());
  assert.equal(response.status, 'max_iterations_reached');
  assert.equal(decisionCount, 3);
  assert.equal(response.trace.steps.length, 3);
});

test('provider failures and malformed decisions are traced and returned without throwing', async () => {
  const registry = createDemoToolRegistry();
  const providerFailure: AgentDecisionProvider = { decide: () => { throw new Error('provider offline'); } };
  const failed = await new AgentCore(registry, providerFailure).run(request());
  assert.equal(failed.status, 'failed');
  assert.equal(failed.trace.steps[0].decision, null);
  assert.equal(failed.trace.error?.code, 'DECISION_PROVIDER_FAILED');

  const malformedProvider = { decide: () => ({ kind: 'unknown' }) } as unknown as AgentDecisionProvider;
  const malformed = await new AgentCore(registry, malformedProvider).run(request());
  assert.equal(malformed.status, 'failed');
  assert.equal(malformed.trace.error?.code, 'INVALID_AGENT_DECISION');
});

test('agent validates requests and rejects unsafe iteration configuration', async () => {
  const registry = createDemoToolRegistry();
  const response = await new AgentCore(registry, new SafeMockDecisionProvider()).run(request('   '));
  assert.equal(response.status, 'failed');
  assert.equal(response.error?.code, 'INVALID_AGENT_REQUEST');
  const malformed = await new AgentCore(registry, new SafeMockDecisionProvider())
    .run(null as unknown as ReturnType<typeof request>);
  assert.equal(malformed.status, 'failed');
  assert.equal(malformed.error?.code, 'INVALID_AGENT_REQUEST');
  const emptyFinish = await new AgentCore(registry, new ScriptedMockDecisionProvider([
    { kind: 'finish', responseText: '   ' },
  ])).run(request());
  assert.equal(emptyFinish.status, 'failed');
  assert.equal(emptyFinish.error?.code, 'INVALID_AGENT_DECISION');
  assert.throws(() => new AgentCore(registry, new SafeMockDecisionProvider(), { maxIterations: 0 }), /maxIterations/);
  assert.throws(() => new AgentCore(registry, new SafeMockDecisionProvider(), { maxIterations: 21 }), /maxIterations/);
});
