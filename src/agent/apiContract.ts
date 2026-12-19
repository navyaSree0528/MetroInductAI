import type { AgentRequest, AgentResponse, ValidationResult } from './types';

export const AGENT_API_VERSION = 'v1' as const;
export type AgentApiVersion = typeof AGENT_API_VERSION;

export type AgentApiExecutionStatus = 'completed' | 'failed' | 'max_iterations_reached';
export type AgentApiToolStatus = 'SUCCESS' | 'UNKNOWN_TOOL' | 'INVALID_ARGUMENTS' | 'INVALID_OUTPUT' | 'EXECUTION_FAILED';
export type AgentApiErrorCategory = 'VALIDATION' | 'AGENT' | 'TOOL' | 'LIMIT';

export type AgentApiJsonValue =
  | null
  | boolean
  | number
  | string
  | AgentApiJsonValue[]
  | { [key: string]: AgentApiJsonValue };

/** Public request contract. Context is non-sensitive, flat metadata only. */
export interface AgentApiRequest {
  apiVersion: AgentApiVersion;
  requestId: string;
  message: string;
  sessionId?: string;
  context?: Record<string, string | number | boolean | null>;
}

export interface AgentApiError {
  code: string;
  category: AgentApiErrorCategory;
  message: string;
}

export type AgentApiToolResult =
  | {
    toolId: string;
    status: 'SUCCESS';
    durationMs: number;
    result: AgentApiJsonValue;
  }
  | {
    toolId: string;
    status: Exclude<AgentApiToolStatus, 'SUCCESS'>;
    durationMs: number;
    error: AgentApiError;
  };

export interface AgentApiExecutionMetadata {
  iterationCount: number;
  toolCount: number;
  toolIds: string[];
  reachedIterationLimit: boolean;
}

/** Synchronous contract response; the internal raw tool-call trace is not exposed. */
export interface AgentApiResponse {
  apiVersion: AgentApiVersion;
  requestId: string;
  status: AgentApiExecutionStatus;
  message: string;
  toolUsed: boolean;
  toolResults: AgentApiToolResult[];
  execution: AgentApiExecutionMetadata;
  error?: AgentApiError;
}

const REQUEST_KEYS = ['apiVersion', 'requestId', 'message', 'sessionId', 'context'] as const;
const RESPONSE_KEYS = ['apiVersion', 'requestId', 'status', 'message', 'toolUsed', 'toolResults', 'execution', 'error'] as const;
const TOOL_RESULT_KEYS: Record<AgentApiToolStatus, readonly string[]> = {
  SUCCESS: ['toolId', 'status', 'durationMs', 'result'],
  UNKNOWN_TOOL: ['toolId', 'status', 'durationMs', 'error'],
  INVALID_ARGUMENTS: ['toolId', 'status', 'durationMs', 'error'],
  INVALID_OUTPUT: ['toolId', 'status', 'durationMs', 'error'],
  EXECUTION_FAILED: ['toolId', 'status', 'durationMs', 'error'],
};
const ERROR_KEYS = ['code', 'category', 'message'] as const;
const EXECUTION_KEYS = ['iterationCount', 'toolCount', 'toolIds', 'reachedIterationLimit'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, allowed: readonly string[], required: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(value, key));
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isJsonValue(value: unknown, ancestors = new Set<object>(), depth = 0): value is AgentApiJsonValue {
  if (depth > 40) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object') return false;
  if (ancestors.has(value)) return false;

  ancestors.add(value);
  let valid: boolean;
  if (Array.isArray(value)) {
    valid = value.every((item) => isJsonValue(item, ancestors, depth + 1));
  } else {
    const prototype = Object.getPrototypeOf(value);
    valid = (prototype === Object.prototype || prototype === null) &&
      Object.entries(value).every(([key, item]) => typeof key === 'string' && isJsonValue(item, ancestors, depth + 1));
  }
  ancestors.delete(value);
  return valid;
}

function validateError(value: unknown): ValidationResult<AgentApiError> {
  if (!isRecord(value) || !hasExactKeys(value, ERROR_KEYS, ERROR_KEYS)) {
    return { valid: false, issues: ['Error must contain only code, category, and message.'] };
  }
  const categories: readonly string[] = ['VALIDATION', 'AGENT', 'TOOL', 'LIMIT'];
  if (!isNonEmptyString(value.code) || !/^[A-Z0-9_]+$/.test(value.code)) {
    return { valid: false, issues: ['Error code must use uppercase letters, numbers, and underscores.'] };
  }
  if (typeof value.category !== 'string' || !categories.includes(value.category)) {
    return { valid: false, issues: ['Error category is invalid.'] };
  }
  if (!isNonEmptyString(value.message)) return { valid: false, issues: ['Error message must not be blank.'] };
  return { valid: true, value: value as unknown as AgentApiError };
}

function validateToolResult(value: unknown): ValidationResult<AgentApiToolResult> {
  if (!isRecord(value) || typeof value.status !== 'string' || !Object.hasOwn(TOOL_RESULT_KEYS, value.status)) {
    return { valid: false, issues: ['Tool result has an unknown status or is not an object.'] };
  }
  const status = value.status as AgentApiToolStatus;
  if (!hasExactKeys(value, TOOL_RESULT_KEYS[status], TOOL_RESULT_KEYS[status])) {
    return { valid: false, issues: ['Tool result fields do not match its status.'] };
  }
  if (!isNonEmptyString(value.toolId)) return { valid: false, issues: ['Tool ID must not be blank.'] };
  if (typeof value.durationMs !== 'number' || !Number.isFinite(value.durationMs) || value.durationMs < 0) {
    return { valid: false, issues: ['Tool duration must be a finite non-negative number.'] };
  }
  if (status === 'SUCCESS') {
    if (!isJsonValue(value.result)) return { valid: false, issues: ['Tool result payload must contain JSON-safe values.'] };
  } else {
    const error = validateError(value.error);
    if (!error.valid) return { valid: false, issues: error.issues.map((issue) => `Tool ${issue.toLowerCase()}`) };
  }
  return { valid: true, value: value as unknown as AgentApiToolResult };
}

export function validateAgentApiRequest(value: unknown): ValidationResult<AgentApiRequest> {
  if (!isRecord(value) || !hasExactKeys(value, REQUEST_KEYS, ['apiVersion', 'requestId', 'message'])) {
    return { valid: false, issues: ['Request must contain apiVersion, requestId, and message, with no unknown fields.'] };
  }
  if (value.apiVersion !== AGENT_API_VERSION) return { valid: false, issues: [`apiVersion must be ${AGENT_API_VERSION}.`] };
  if (!isNonEmptyString(value.requestId)) return { valid: false, issues: ['requestId must not be blank.'] };
  if (!isNonEmptyString(value.message)) return { valid: false, issues: ['message must not be blank.'] };
  if (value.sessionId !== undefined && !isNonEmptyString(value.sessionId)) {
    return { valid: false, issues: ['sessionId must be a non-empty string when provided.'] };
  }
  if (value.context !== undefined) {
    if (!isRecord(value.context)) return { valid: false, issues: ['context must be a flat object of scalar metadata.'] };
    const contextValuesAreSafe = Object.values(value.context).every((item) =>
      item === null || typeof item === 'string' || typeof item === 'boolean' ||
      (typeof item === 'number' && Number.isFinite(item))
    );
    if (!contextValuesAreSafe) return { valid: false, issues: ['context values must be finite JSON scalar values.'] };
  }
  return { valid: true, value: value as unknown as AgentApiRequest };
}

export function validateAgentApiResponse(value: unknown): ValidationResult<AgentApiResponse> {
  if (!isRecord(value) || !hasExactKeys(value, RESPONSE_KEYS, ['apiVersion', 'requestId', 'status', 'message', 'toolUsed', 'toolResults', 'execution'])) {
    return { valid: false, issues: ['Response is missing required fields or contains unknown fields.'] };
  }
  if (value.apiVersion !== AGENT_API_VERSION) return { valid: false, issues: [`apiVersion must be ${AGENT_API_VERSION}.`] };
  const statuses: readonly string[] = ['completed', 'failed', 'max_iterations_reached'];
  if (typeof value.status !== 'string' || !statuses.includes(value.status)) {
    return { valid: false, issues: ['Response status is invalid.'] };
  }
  if (!isNonEmptyString(value.requestId) || !isNonEmptyString(value.message)) {
    return { valid: false, issues: ['Response requestId and message must be strings; requestId cannot be blank.'] };
  }
  if (typeof value.toolUsed !== 'boolean' || !Array.isArray(value.toolResults)) {
    return { valid: false, issues: ['toolUsed must be boolean and toolResults must be an array.'] };
  }
  for (const [index, toolResult] of value.toolResults.entries()) {
    const resultValidation = validateToolResult(toolResult);
    if (!resultValidation.valid) return { valid: false, issues: resultValidation.issues.map((issue) => `toolResults[${index}]: ${issue}`) };
  }

  if (!isRecord(value.execution) || !hasExactKeys(value.execution, EXECUTION_KEYS, EXECUTION_KEYS)) {
    return { valid: false, issues: ['execution metadata does not match its schema.'] };
  }
  const toolResults = value.toolResults as unknown[];
  const execution = value.execution;
  if (!Number.isInteger(execution.iterationCount) || (execution.iterationCount as number) < 0 ||
    !Number.isInteger(execution.toolCount) || (execution.toolCount as number) < 0 ||
    typeof execution.reachedIterationLimit !== 'boolean' ||
    !Array.isArray(execution.toolIds) || !execution.toolIds.every(isNonEmptyString)) {
    return { valid: false, issues: ['execution metadata contains invalid values.'] };
  }
  if (execution.toolCount !== toolResults.length || execution.toolIds.length !== toolResults.length ||
    execution.toolIds.some((toolId, index) => toolId !== (toolResults[index] as Record<string, unknown>).toolId)) {
    return { valid: false, issues: ['execution tool metadata must match toolResults in order.'] };
  }
  if (value.toolUsed !== (execution.toolCount > 0) || execution.toolCount > (execution.iterationCount as number)) {
    return { valid: false, issues: ['toolUsed and tool counts must agree with the recorded iterations.'] };
  }
  if ((execution.iterationCount as number) > 20) {
    return { valid: false, issues: ['iterationCount exceeds the current Agent Core hard limit.'] };
  }
  if (execution.reachedIterationLimit !== (value.status === 'max_iterations_reached')) {
    return { valid: false, issues: ['reachedIterationLimit must match the execution status.'] };
  }
  if (value.status === 'completed' && Object.hasOwn(value, 'error')) {
    return { valid: false, issues: ['Completed responses cannot include an error.'] };
  }
  if (value.status !== 'completed' && !Object.hasOwn(value, 'error')) {
    return { valid: false, issues: ['Failed responses must include a structured error.'] };
  }
  if (Object.hasOwn(value, 'error')) {
    const error = validateError(value.error);
    if (!error.valid) return { valid: false, issues: error.issues.map((issue) => `error: ${issue}`) };
  }

  return { valid: true, value: value as unknown as AgentApiResponse };
}

/** Converts a validated external request to the existing internal Agent Core request. */
export function toAgentCoreRequest(request: AgentApiRequest): AgentRequest {
  const validation = validateAgentApiRequest(request);
  if (!validation.valid) throw new TypeError(validation.issues.join(' '));
  return {
    requestId: request.requestId,
    message: request.message,
    ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
    ...(request.context === undefined ? {} : { context: { ...request.context } }),
  };
}

function publicError(code: string, category: AgentApiErrorCategory, message: string): AgentApiError {
  return { code, category, message };
}

function mapAgentError(code: string): AgentApiError {
  if (code === 'INVALID_AGENT_REQUEST') return publicError(code, 'VALIDATION', 'The agent request could not be processed.');
  if (code === 'MAX_ITERATIONS_REACHED') return publicError(code, 'LIMIT', 'The agent reached its configured iteration limit.');
  if (code === 'UNKNOWN_TOOL' || code.includes('TOOL') || code.includes('ARGUMENTS') || code.includes('OUTPUT')) {
    return publicError(code, 'TOOL', 'A registered tool could not complete successfully.');
  }
  return publicError(code, 'AGENT', 'The agent could not complete this request.');
}

/** Adapts an internal result without returning raw trace arguments or error messages. */
export function toAgentApiResponse(value: AgentResponse): ValidationResult<AgentApiResponse> {
  if (!isRecord(value) || !isRecord(value.trace) || !Array.isArray(value.trace.steps)) {
    return { valid: false, issues: ['Agent Core response is malformed.'] };
  }
  const status = value.status;
  if (!['completed', 'failed', 'max_iterations_reached'].includes(status)) {
    return { valid: false, issues: ['Agent Core returned an unsupported execution status.'] };
  }

  const toolResults: AgentApiToolResult[] = [];
  for (const step of value.trace.steps) {
    if (!isRecord(step) || step.toolResult === undefined) continue;
    const result = step.toolResult;
    if (!isRecord(result) || typeof result.status !== 'string' || typeof result.toolName !== 'string' ||
      typeof result.durationMs !== 'number') {
      return { valid: false, issues: ['Agent Core returned a malformed tool result.'] };
    }
    if (result.status === 'SUCCESS') {
      toolResults.push({
        toolId: result.toolName,
        status: 'SUCCESS',
        durationMs: result.durationMs,
        result: result.data as AgentApiJsonValue,
      });
      continue;
    }
    if (!['UNKNOWN_TOOL', 'INVALID_ARGUMENTS', 'INVALID_OUTPUT', 'EXECUTION_FAILED'].includes(result.status)) {
      return { valid: false, issues: ['Agent Core returned an unknown tool execution status.'] };
    }
    const internalError = isRecord(result.error) && typeof result.error.code === 'string'
      ? result.error.code
      : 'TOOL_EXECUTION_FAILED';
    toolResults.push({
      toolId: result.toolName,
      status: result.status as Exclude<AgentApiToolStatus, 'SUCCESS'>,
      durationMs: result.durationMs,
      error: mapAgentError(internalError),
    });
  }

  const iterationCount = value.trace.iterationCount;
  const execution: AgentApiExecutionMetadata = {
    iterationCount: typeof iterationCount === 'number' ? iterationCount : Number.NaN,
    toolCount: toolResults.length,
    toolIds: toolResults.map((result) => result.toolId),
    reachedIterationLimit: status === 'max_iterations_reached',
  };
  const errorCode = isRecord(value.error) && typeof value.error.code === 'string' ? value.error.code : undefined;
  const response: AgentApiResponse = {
    apiVersion: AGENT_API_VERSION,
    requestId: value.requestId,
    status,
    message: status === 'completed'
      ? value.text
      : mapAgentError(errorCode ?? (status === 'max_iterations_reached' ? 'MAX_ITERATIONS_REACHED' : 'AGENT_FAILED')).message,
    toolUsed: value.toolUsed,
    toolResults,
    execution,
    ...(status === 'completed' ? {} : {
      error: mapAgentError(errorCode ?? (status === 'max_iterations_reached' ? 'MAX_ITERATIONS_REACHED' : 'AGENT_FAILED')),
    }),
  };
  return validateAgentApiResponse(response);
}

/** Validates and serializes a response as JSON; non-JSON payloads are rejected. */
export function serializeAgentApiResponse(value: unknown): ValidationResult<string> {
  const validation = validateAgentApiResponse(value);
  if (!validation.valid) return validation;
  try {
    const serialized = JSON.stringify(validation.value);
    if (serialized === undefined) return { valid: false, issues: ['Response could not be serialized as JSON.'] };
    return { valid: true, value: serialized };
  } catch {
    return { valid: false, issues: ['Response could not be serialized as JSON.'] };
  }
}
