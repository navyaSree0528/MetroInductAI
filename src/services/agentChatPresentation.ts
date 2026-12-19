import type { AgentToolResult } from './agentApi';

export interface ChatTranscriptEntry {
  sender: 'user' | 'assistant';
  text: string;
  failed?: boolean;
}

export interface AgentToolActivity {
  toolId: string;
  label: string;
  status: 'SUCCESS' | 'FAILED';
  note: string;
}

const MAX_AGENT_MESSAGE_LENGTH = 2_000;

/** Keeps visible chat history useful to the stateless v1 backend without exceeding its message limit. */
export function buildAgentConversationMessage(
  history: readonly ChatTranscriptEntry[],
  latestMessage: string,
): string {
  const latest = latestMessage.trim();
  if (!latest) return '';
  const earlier = history
    .filter((entry) => !entry.failed && entry.text.trim())
    .slice(-6)
    .map((entry) => ({
      sender: entry.sender === 'user' ? 'User' : 'Assistant',
      text: entry.text.trim().slice(-420),
    }));

  while (earlier.length) {
    const transcript = earlier.map((entry) => entry.sender + ': ' + entry.text).join('\n');
    const combined = 'Earlier conversation (context only):\n' + transcript +
      '\n\nLatest user message:\n' + latest;
    if (combined.length <= MAX_AGENT_MESSAGE_LENGTH) return combined;
    earlier.shift();
  }

  return latest.slice(0, MAX_AGENT_MESSAGE_LENGTH);
}

export function getAgentToolActivities(toolResults: readonly AgentToolResult[]): AgentToolActivity[] {
  return toolResults.map((result) => {
    if (result.toolId === 'get_available_demand_forecast') {
      return result.status === 'SUCCESS'
        ? { toolId: result.toolId, label: 'Retrieved saved forecast data', status: 'SUCCESS', note: 'Read-only saved forecast lookup' }
        : { toolId: result.toolId, label: 'Forecast retrieval did not complete', status: 'FAILED', note: 'No successful forecast result was returned' };
    }
    if (result.toolId === 'calculate_demand_to_induction_plan') {
      return result.status === 'SUCCESS'
        ? { toolId: result.toolId, label: 'Ran deterministic planning calculation', status: 'SUCCESS', note: 'Illustrative calculation only; no operational action' }
        : { toolId: result.toolId, label: 'Planning calculation did not complete', status: 'FAILED', note: 'No successful planning result was returned' };
    }
    if (result.toolId === 'get_model_evaluation_benchmarks') {
      return result.status === 'SUCCESS'
        ? { toolId: result.toolId, label: 'Retrieved saved model evaluation', status: 'SUCCESS', note: 'Read-only historical benchmark artifact lookup' }
        : { toolId: result.toolId, label: 'Model evaluation retrieval did not complete', status: 'FAILED', note: 'No successful evaluation artifact was returned' };
    }
    if (result.status === 'UNKNOWN_TOOL') {
      return { toolId: result.toolId, label: 'Unsupported tool request blocked', status: 'FAILED', note: 'No operation was run' };
    }
    return { toolId: result.toolId, label: 'Tool request did not complete', status: 'FAILED', note: 'No successful tool result was returned' };
  });
}
