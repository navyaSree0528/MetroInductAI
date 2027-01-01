import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAgentConversationMessage, getAgentToolActivities } from './agentChatPresentation';

test('conversation context includes recent turns and stays within backend message limit', () => {
  const context = buildAgentConversationMessage([
    { sender: 'user', text: 'What does the planner calculate?' },
    { sender: 'assistant', text: 'It calculates illustrative train equivalents.' },
    { sender: 'assistant', text: 'A network error', failed: true },
  ], 'Can you give an example?');

  assert.match(context, /What does the planner calculate/);
  assert.match(context, /Can you give an example/);
  assert.doesNotMatch(context, /network error/);
  assert.ok(context.length <= 2_000);
});

test('long history is trimmed while the latest message remains intact', () => {
  const context = buildAgentConversationMessage(
    Array.from({ length: 20 }, (_, index) => ({
      sender: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: String(index) + 'x'.repeat(2_000),
    })),
    'Newest request',
  );

  assert.ok(context.length <= 2_000);
  assert.ok(context.endsWith('Newest request'));
});

test('tool activity is shown only from returned tool IDs and statuses', () => {
  const activities = getAgentToolActivities([
    {
      toolId: 'get_available_demand_forecast',
      status: 'SUCCESS',
      durationMs: 15,
      result: {},
    },
    {
      toolId: 'calculate_demand_to_induction_plan',
      status: 'SUCCESS',
      durationMs: 30,
      result: {},
    },
    {
      toolId: 'get_model_evaluation_benchmarks',
      status: 'SUCCESS',
      durationMs: 12,
      result: { historical_evaluation: {} },
    },
    {
      toolId: 'dispatch_train',
      status: 'UNKNOWN_TOOL',
      durationMs: 0,
      error: { code: 'UNKNOWN_TOOL', category: 'TOOL', message: 'No operation was run.' },
    },
  ]);

  assert.equal(activities[0].label, 'Retrieved saved forecast data');
  assert.equal(activities[1].label, 'Ran deterministic planning calculation');
  assert.equal(activities[2].label, 'Retrieved saved model evaluation');
  assert.equal(activities[3].status, 'FAILED');
  assert.match(activities[3].note, /No operation was run/);
});
