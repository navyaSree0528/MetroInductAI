export type AgentExecutionStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'failed'
  | 'max_iterations_reached';

export interface AgentRequest {
  requestId: string;
  message: string;
  sessionId?: string;
  context?: Record<string, string | number | boolean | null>;
  timestamp?: string;
}

export interface AgentError {
  code: string;
  message: string;
  toolName?: string;
}

export interface AgentResponse {
  requestId: string;
  text: string;
  status: Exclude<AgentExecutionStatus, 'idle' | 'running'>;
  toolUsed: boolean;
  trace: AgentExecutionTrace;
  error?: AgentError;
}

export interface AgentInputSchema {
  type: 'object';
  description: string;
  properties: Record<string, { type: string; description: string }>;
  required: string[];
  additionalProperties: false;
}

export type ValidationResult<T> =
  | { valid: true; value: T }
  | { valid: false; issues: string[] };

export type AgentToolPermission = 'READ_ONLY' | 'ANALYSIS';

export interface AgentToolMetadata {
  id: string;
  description: string;
  inputSchema: AgentInputSchema;
  permission: AgentToolPermission;
}

export interface AgentTool<I, O> extends AgentToolMetadata {
  validateInput(input: unknown): ValidationResult<I>;
  validateOutput(output: unknown): ValidationResult<O>;
  execute(input: I): O | Promise<O>;
}

export type ToolExecutionResult =
  | {
    status: 'SUCCESS';
    toolName: string;
    data: unknown;
    durationMs: number;
  }
  | {
    status: 'UNKNOWN_TOOL' | 'INVALID_ARGUMENTS' | 'INVALID_OUTPUT' | 'EXECUTION_FAILED';
    toolName: string;
    error: AgentError;
    durationMs: number;
  };

export type AgentDecision =
  | { kind: 'call_tool'; toolName: string; arguments: unknown }
  | { kind: 'finish'; responseText: string };

export interface AgentToolHistoryEntry {
  iteration: number;
  result: ToolExecutionResult;
}

export interface AgentDecisionContext {
  request: AgentRequest;
  iteration: number;
  availableTools: AgentToolMetadata[];
  toolHistory: AgentToolHistoryEntry[];
}

export interface AgentDecisionProvider {
  decide(context: AgentDecisionContext): AgentDecision | Promise<AgentDecision>;
}

export interface AgentTraceStep {
  iteration: number;
  decision: AgentDecision | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  toolResult?: ToolExecutionResult;
}

export interface AgentExecutionTrace {
  requestId: string;
  originalMessage: string;
  startedAt: string;
  finishedAt?: string;
  status: AgentExecutionStatus;
  iterationCount: number;
  steps: AgentTraceStep[];
  error?: AgentError;
}

export interface AgentExecutionOptions {
  maxIterations?: number;
}
