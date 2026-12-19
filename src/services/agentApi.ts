export type AgentErrorCategory = 'VALIDATION' | 'AGENT' | 'TOOL' | 'LIMIT';

export interface AgentApiErrorDetail {
  code: string;
  category: AgentErrorCategory;
  message: string;
}

export interface AgentToolSuccess {
  toolId: string;
  status: 'SUCCESS';
  durationMs: number;
  result: unknown;
}

export interface AgentToolFailure {
  toolId: string;
  status: 'UNKNOWN_TOOL' | 'INVALID_ARGUMENTS' | 'INVALID_OUTPUT' | 'EXECUTION_FAILED';
  durationMs: number;
  error: AgentApiErrorDetail;
}

export type AgentToolResult = AgentToolSuccess | AgentToolFailure;

export interface AgentApiResponse {
  apiVersion: 'v1';
  requestId: string;
  status: 'completed' | 'failed' | 'max_iterations_reached';
  message: string;
  toolUsed: boolean;
  toolResults: AgentToolResult[];
  execution: {
    iterationCount: number;
    toolCount: number;
    toolIds: string[];
    reachedIterationLimit: boolean;
  };
  error: AgentApiErrorDetail | null;
}

export interface AgentHealthResponse {
  status: 'healthy';
  service: string;
  apiVersion: 'v1';
  mode: 'GEMINI_LLM' | 'LLM_NOT_CONFIGURED' | 'INVALID_CONFIGURATION';
}

export type AgentApiFailureKind = 'TIMEOUT' | 'NETWORK' | 'INVALID_RESPONSE' | 'HTTP';

export class AgentApiError extends Error {
  readonly kind: AgentApiFailureKind;
  readonly statusCode?: number;

  constructor(kind: AgentApiFailureKind, message: string, statusCode?: number) {
    super(message);
    this.name = 'AgentApiError';
    this.kind = kind;
    this.statusCode = statusCode;
  }
}

const viteEnvironment = (import.meta as ImportMeta & {
  env?: Record<string, string | undefined>;
}).env;

const configuredApiUrl = viteEnvironment?.VITE_METROINDUCT_API_URL?.trim();
export const METROINDUCT_API_URL = (configuredApiUrl || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const REQUEST_TIMEOUT_MS = 65_000;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isErrorDetail(value: unknown): value is AgentApiErrorDetail {
  if (!isRecord(value)) return false;
  return typeof value.code === 'string' &&
    typeof value.message === 'string' &&
    ['VALIDATION', 'AGENT', 'TOOL', 'LIMIT'].includes(String(value.category));
}

function isToolResult(value: unknown): value is AgentToolResult {
  if (!isRecord(value) || typeof value.toolId !== 'string' || typeof value.durationMs !== 'number' || !Number.isFinite(value.durationMs) || value.durationMs < 0) {
    return false;
  }
  if (value.status === 'SUCCESS') return Object.prototype.hasOwnProperty.call(value, 'result');
  return ['UNKNOWN_TOOL', 'INVALID_ARGUMENTS', 'INVALID_OUTPUT', 'EXECUTION_FAILED'].includes(String(value.status)) &&
    isErrorDetail(value.error);
}

export function parseAgentApiResponse(value: unknown, expectedRequestId: string): AgentApiResponse {
  if (!isRecord(value) || value.apiVersion !== 'v1' || value.requestId !== expectedRequestId) {
    throw new AgentApiError('INVALID_RESPONSE', 'The local agent returned an invalid response.');
  }
  const toolResults = value.toolResults;
  const execution = value.execution;
  const error = value.error == null ? null : value.error;
  if (
    !['completed', 'failed', 'max_iterations_reached'].includes(String(value.status)) ||
    typeof value.message !== 'string' ||
    !value.message.trim() ||
    typeof value.toolUsed !== 'boolean' ||
    !Array.isArray(toolResults) ||
    !toolResults.every(isToolResult) ||
    !isRecord(execution) ||
    typeof execution.iterationCount !== 'number' ||
    !Number.isInteger(execution.iterationCount) ||
    typeof execution.toolCount !== 'number' ||
    !Number.isInteger(execution.toolCount) ||
    !Array.isArray(execution.toolIds) ||
    !execution.toolIds.every((toolId) => typeof toolId === 'string') ||
    typeof execution.reachedIterationLimit !== 'boolean' ||
    (error !== null && !isErrorDetail(error))
  ) {
    throw new AgentApiError('INVALID_RESPONSE', 'The local agent returned an invalid response.');
  }

  if (
    execution.toolCount !== toolResults.length ||
    execution.iterationCount < 0 || execution.iterationCount > 20 ||
    execution.toolCount < 0 || execution.toolCount > 20 ||
    JSON.stringify(execution.toolIds) !== JSON.stringify(toolResults.map((result) => result.toolId)) ||
    value.toolUsed !== (toolResults.length > 0) ||
    execution.toolCount > execution.iterationCount ||
    execution.reachedIterationLimit !== (value.status === 'max_iterations_reached') ||
    (value.status === 'completed') !== (error === null)
  ) {
    throw new AgentApiError('INVALID_RESPONSE', 'The local agent returned inconsistent response metadata.');
  }

  return value as unknown as AgentApiResponse;
}

function friendlyHttpError(status: number): AgentApiError {
  if (status === 429) return new AgentApiError('HTTP', 'The agent is busy right now. Please wait a moment and try again.', status);
  if (status === 503) return new AgentApiError('HTTP', 'The local agent is unavailable or Gemini is not configured.', status);
  if (status === 504) return new AgentApiError('HTTP', 'The agent request timed out. Please try again.', status);
  if (status === 502) return new AgentApiError('HTTP', 'The agent received an invalid response from its AI provider.', status);
  if (status === 403) return new AgentApiError('HTTP', 'The local agent accepts requests only from this computer.', status);
  return new AgentApiError('HTTP', 'The local agent could not complete the request.', status);
}

export function createAgentRequestId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  return 'agent-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}

export function createAgentSessionId(): string {
  return 'session-' + createAgentRequestId();
}

export interface SendAgentMessageOptions {
  message: string;
  sessionId: string;
  requestId?: string;
  timeoutMs?: number;
}

export async function sendAgentMessage({
  message,
  sessionId,
  requestId = createAgentRequestId(),
  timeoutMs = REQUEST_TIMEOUT_MS,
}: SendAgentMessageOptions): Promise<AgentApiResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(METROINDUCT_API_URL + '/api/v1/agent/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiVersion: 'v1', requestId, sessionId, message }),
        signal: controller.signal,
        credentials: 'omit',
      });
    } catch {
      if (controller.signal.aborted) {
        throw new AgentApiError('TIMEOUT', 'The agent request timed out. Please try again.');
      }
      throw new AgentApiError('NETWORK', 'Could not reach the local agent. Check the configured local backend URL and service status.');
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      if (!response.ok) throw friendlyHttpError(response.status);
      throw new AgentApiError('INVALID_RESPONSE', 'The local agent returned an unreadable response.');
    }
    const parsed = parseAgentApiResponse(payload, requestId);
    if (!response.ok && parsed.status === 'completed') throw friendlyHttpError(response.status);
    return parsed;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getAgentHealth(timeoutMs = 5_000): Promise<AgentHealthResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(METROINDUCT_API_URL + '/api/v1/agent/health', {
        method: 'GET',
        signal: controller.signal,
        credentials: 'omit',
      });
    } catch {
      throw new AgentApiError(
        controller.signal.aborted ? 'TIMEOUT' : 'NETWORK',
        controller.signal.aborted
          ? 'The local agent health check timed out.'
          : 'Could not reach the local agent backend.',
      );
    }
    if (!response.ok) throw friendlyHttpError(response.status);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new AgentApiError('INVALID_RESPONSE', 'The local agent health response was unreadable.');
    }
    if (
      !isRecord(payload) ||
      payload.status !== 'healthy' ||
      typeof payload.service !== 'string' ||
      payload.apiVersion !== 'v1' ||
      !['GEMINI_LLM', 'LLM_NOT_CONFIGURED', 'INVALID_CONFIGURATION'].includes(String(payload.mode))
    ) {
      throw new AgentApiError('INVALID_RESPONSE', 'The local agent health response was invalid.');
    }
    return payload as unknown as AgentHealthResponse;
  } finally {
    clearTimeout(timeout);
  }
}

export function agentErrorMessage(error: AgentApiErrorDetail | null): string {
  if (!error) return 'The agent could not complete this request. Please try again.';
  const knownMessages: Record<string, string> = {
    LLM_NOT_CONFIGURED: 'The local backend is running, but its server-side Gemini key is not configured.',
    LLM_TIMEOUT: 'The AI provider timed out. Please retry in a moment.',
    LLM_RATE_LIMITED: 'The AI provider is rate limited. Please wait and retry.',
    LLM_UNAVAILABLE: 'The AI provider is temporarily unavailable.',
    LLM_INVALID_RESPONSE: 'The AI provider returned an invalid response.',
    UNKNOWN_STATION: 'No saved forecast result was found for that station.',
    FORECAST_TIMESTAMP_UNAVAILABLE: 'No saved forecast result exists for that timestamp.',
    NO_FORECAST_AVAILABLE: 'There is no completed saved forecast available to retrieve.',
    INVALID_ARGUMENTS: 'The request needs compatible planning inputs. No calculation was run.',
    INCOMPATIBLE_TOOL_SEQUENCE: 'A station forecast cannot be passed directly into the induction planner.',
    PLANNER_UNAVAILABLE: 'The local deterministic planner could not be started.',
    PLANNER_TIMEOUT: 'The local planning calculation timed out.',
  };
  if (knownMessages[error.code]) return knownMessages[error.code];
  if (error.category === 'VALIDATION') return 'The request needs supported inputs. Please review it and try again.';
  if (error.category === 'TOOL') return 'The requested project tool did not complete successfully.';
  if (error.category === 'LIMIT') return 'The agent reached a configured limit. Try a shorter or simpler request.';
  return 'The local agent could not complete this request. Please try again.';
}
