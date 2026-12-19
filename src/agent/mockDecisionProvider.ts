import type { AgentDecision, AgentDecisionContext, AgentDecisionProvider } from './types';

/** Default provider finishes safely and makes no tool call. */
export class SafeMockDecisionProvider implements AgentDecisionProvider {
  decide(_context: AgentDecisionContext): AgentDecision {
    return {
      kind: 'finish',
      responseText: 'Mock Agent Core is available for infrastructure testing. No language model or operational action is connected.',
    };
  }
}

/** Scripted decisions make tool orchestration independently testable without an LLM. */
export class ScriptedMockDecisionProvider implements AgentDecisionProvider {
  private nextDecisionIndex = 0;

  constructor(private readonly decisions: readonly AgentDecision[]) {}

  decide(_context: AgentDecisionContext): AgentDecision {
    const decision = this.decisions[this.nextDecisionIndex];
    this.nextDecisionIndex += 1;
    if (!decision) {
      throw new Error('Scripted mock decision sequence was exhausted.');
    }
    return decision;
  }
}
