import { AgentToolRegistry } from './toolRegistry';
import type {
  AgentDecision,
  AgentDecisionContext,
  AgentDecisionProvider,
  AgentError,
  AgentExecutionOptions,
  AgentExecutionTrace,
  AgentRequest,
  AgentResponse,
  AgentTraceStep,
  ToolExecutionResult,
} from './types';

export const DEFAULT_AGENT_MAX_ITERATIONS = 3;
export const HARD_AGENT_MAX_ITERATIONS = 20;

function asErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The decision provider failed with a non-error value.';
}

function isDecision(value: unknown): value is AgentDecision {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.kind === 'finish') return typeof candidate.responseText === 'string' && candidate.responseText.trim().length > 0;
  return candidate.kind === 'call_tool' &&
    typeof candidate.toolName === 'string' &&
    Object.hasOwn(candidate, 'arguments');
}

function validateRequest(value: unknown): value is AgentRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const request = value as Record<string, unknown>;
  if (typeof request.requestId !== 'string' || !request.requestId.trim()) return false;
  if (typeof request.message !== 'string' || !request.message.trim()) return false;
  if (request.sessionId !== undefined && typeof request.sessionId !== 'string') return false;
  if (request.timestamp !== undefined &&
    (typeof request.timestamp !== 'string' || !Number.isFinite(Date.parse(request.timestamp)))) {
    return false;
  }
  if (request.context !== undefined) {
    if (typeof request.context !== 'object' || request.context === null || Array.isArray(request.context)) return false;
    const validContext = Object.values(request.context as Record<string, unknown>).every((item) =>
      item === null || ['string', 'number', 'boolean'].includes(typeof item)
    );
    if (!validContext) return false;
  }
  return true;
}

function requestValidationMessage(value: unknown): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'Request must be an object.';
  }
  const request = value as Record<string, unknown>;
  if (typeof request.requestId !== 'string' || !request.requestId.trim()) return 'Request ID must not be blank.';
  if (typeof request.message !== 'string' || !request.message.trim()) return 'User message must not be blank.';
  if (request.timestamp !== undefined &&
    (typeof request.timestamp !== 'string' || !Number.isFinite(Date.parse(request.timestamp)))) {
    return 'Request timestamp must be a valid date-time string.';
  }
  if (request.sessionId !== undefined && typeof request.sessionId !== 'string') return 'Session ID must be a string.';
  if (request.context !== undefined && (typeof request.context !== 'object' || request.context === null || Array.isArray(request.context))) {
    return 'Context must be a flat object of scalar values.';
  }
  return 'Context values must be strings, numbers, booleans, or null.';
}

export class AgentCore {
  private readonly maxIterations: number;
  private readonly now: () => string;

  constructor(
    private readonly registry: AgentToolRegistry,
    private readonly decisionProvider: AgentDecisionProvider,
    options: AgentExecutionOptions = {},
    now: () => string = () => new Date().toISOString(),
  ) {
    this.maxIterations = options.maxIterations ?? DEFAULT_AGENT_MAX_ITERATIONS;
    if (
      !Number.isInteger(this.maxIterations) ||
      this.maxIterations < 1 ||
      this.maxIterations > HARD_AGENT_MAX_ITERATIONS
    ) {
      throw new RangeError(`maxIterations must be an integer from 1 to ${HARD_AGENT_MAX_ITERATIONS}.`);
    }
    this.now = now;
  }

  async run(input: AgentRequest): Promise<AgentResponse> {
    const startedAt = this.now();
    const request = validateRequest(input) ? input : null;
    const trace: AgentExecutionTrace = {
      requestId: request?.requestId ?? '',
      originalMessage: request?.message ?? '',
      startedAt,
      status: 'running',
      iterationCount: 0,
      steps: [],
    };
    if (!request) {
      const requestError = requestValidationMessage(input);
      return this.finish(trace, 'failed', `Request rejected: ${requestError}`, {
        code: 'INVALID_AGENT_REQUEST',
        message: requestError,
      });
    }

    const toolHistory: AgentDecisionContext['toolHistory'] = [];
    let usedTool = false;

    for (let iteration = 1; iteration <= this.maxIterations; iteration += 1) {
      trace.iterationCount = iteration;
      const stepStarted = performance.now();
      const stepStartedAt = this.now();
      let decision: unknown;
      try {
        decision = await this.decisionProvider.decide({
          request,
          iteration,
          availableTools: this.registry.list(),
          toolHistory: [...toolHistory],
        });
      } catch (error) {
        const failure: AgentError = { code: 'DECISION_PROVIDER_FAILED', message: asErrorMessage(error) };
        trace.error = failure;
        trace.steps.push(this.createStep(iteration, null, stepStartedAt, stepStarted));
        return this.finish(trace, 'failed', `Agent could not continue: ${failure.message}`, failure, usedTool);
      }

      if (!isDecision(decision)) {
        const failure: AgentError = { code: 'INVALID_AGENT_DECISION', message: 'Decision provider returned an invalid decision.' };
        trace.error = failure;
        trace.steps.push(this.createStep(iteration, null, stepStartedAt, stepStarted));
        return this.finish(trace, 'failed', failure.message, failure, usedTool);
      }

      if (decision.kind === 'finish') {
        trace.steps.push(this.createStep(iteration, decision, stepStartedAt, stepStarted));
        return this.finish(trace, 'completed', decision.responseText, undefined, usedTool);
      }

      usedTool = true;
      const toolResult = await this.registry.execute(decision.toolName, decision.arguments);
      const step = this.createStep(iteration, decision, stepStartedAt, stepStarted, toolResult);
      trace.steps.push(step);
      toolHistory.push({ iteration, result: toolResult });

      if (toolResult.status !== 'SUCCESS') {
        const failure = toolResult.error;
        trace.error = failure;
        return this.finish(
          trace,
          'failed',
          `Agent stopped because tool ${toolResult.toolName} did not complete: ${failure.message}`,
          failure,
          usedTool,
        );
      }
    }

    const failure: AgentError = {
      code: 'MAX_ITERATIONS_REACHED',
      message: `Agent reached the configured limit of ${this.maxIterations} iteration(s).`,
    };
    trace.error = failure;
    return this.finish(
      trace,
      'max_iterations_reached',
      `${failure.message} No operational action was taken.`,
      failure,
      usedTool,
    );
  }

  private createStep(
    iteration: number,
    decision: AgentDecision | null,
    startedAt: string,
    monotonicStart: number,
    toolResult?: ToolExecutionResult,
  ): AgentTraceStep {
    return {
      iteration,
      decision,
      startedAt,
      finishedAt: this.now(),
      durationMs: Math.max(0, performance.now() - monotonicStart),
      ...(toolResult === undefined ? {} : { toolResult }),
    };
  }

  private finish(
    trace: AgentExecutionTrace,
    status: Exclude<AgentExecutionTrace['status'], 'idle' | 'running'>,
    text: string,
    error?: AgentError,
    toolUsed = trace.steps.some((step) => step.decision?.kind === 'call_tool'),
  ): AgentResponse {
    trace.status = status;
    trace.finishedAt = this.now();
    if (error) trace.error = error;
    return {
      requestId: trace.requestId,
      text,
      status,
      toolUsed,
      trace,
      ...(error === undefined ? {} : { error }),
    };
  }
}
