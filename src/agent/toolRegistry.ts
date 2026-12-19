import type {
  AgentTool,
  AgentToolMetadata,
  ToolExecutionResult,
  ValidationResult,
} from './types';

interface RegisteredTool {
  metadata: AgentToolMetadata;
  execute(input: unknown): Promise<ToolExecutionResult>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The tool failed with a non-error value.';
}

function elapsedMs(startedAt: number): number {
  return Math.max(0, performance.now() - startedAt);
}

function isValidationFailure(value: unknown): value is { valid: false; issues: string[] } {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return candidate.valid === false && Array.isArray(candidate.issues) &&
    candidate.issues.every((issue) => typeof issue === 'string');
}

function isValidationSuccess(value: unknown): value is { valid: true; value: unknown } {
  return typeof value === 'object' && value !== null &&
    (value as Record<string, unknown>).valid === true &&
    Object.hasOwn(value, 'value');
}

/** Only explicitly registered read-only or analysis tools can be executed. */
export class AgentToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  register<I, O>(tool: AgentTool<I, O>): void {
    if (!tool.id.trim()) throw new TypeError('Tool ID must not be blank.');
    if (!tool.description.trim()) throw new TypeError(`Tool ${tool.id} must have a description.`);
    if (tool.permission !== 'READ_ONLY' && tool.permission !== 'ANALYSIS') {
      throw new TypeError(`Tool ${tool.id} has a permission level that is not allowed in Agent Core.`);
    }
    if (this.tools.has(tool.id)) throw new Error(`Tool is already registered: ${tool.id}`);

    const metadata: AgentToolMetadata = {
      id: tool.id,
      description: tool.description,
      inputSchema: tool.inputSchema,
      permission: tool.permission,
    };
    const registered: RegisteredTool = {
      metadata,
      execute: async (input: unknown): Promise<ToolExecutionResult> => {
        const startedAt = performance.now();
        let validatedInput: ValidationResult<I>;
        try {
          validatedInput = tool.validateInput(input);
        } catch (error) {
          return {
            status: 'INVALID_ARGUMENTS',
            toolName: tool.id,
            error: { code: 'INPUT_VALIDATION_FAILED', message: errorMessage(error), toolName: tool.id },
            durationMs: elapsedMs(startedAt),
          };
        }

        if (isValidationFailure(validatedInput)) {
          return {
            status: 'INVALID_ARGUMENTS',
            toolName: tool.id,
            error: {
              code: 'INVALID_TOOL_ARGUMENTS',
              message: validatedInput.issues.join(' '),
              toolName: tool.id,
            },
            durationMs: elapsedMs(startedAt),
          };
        }
        if (!isValidationSuccess(validatedInput)) {
          return {
            status: 'INVALID_ARGUMENTS',
            toolName: tool.id,
            error: {
              code: 'INPUT_VALIDATION_FAILED',
              message: 'Tool input validator returned an invalid result.',
              toolName: tool.id,
            },
            durationMs: elapsedMs(startedAt),
          };
        }

        try {
          const output = await tool.execute(validatedInput.value as I);
          const validatedOutput: unknown = tool.validateOutput(output);
          if (isValidationFailure(validatedOutput)) {
            return {
              status: 'INVALID_OUTPUT',
              toolName: tool.id,
              error: {
                code: 'INVALID_TOOL_OUTPUT',
                message: validatedOutput.issues.join(' '),
                toolName: tool.id,
              },
              durationMs: elapsedMs(startedAt),
            };
          }
          if (!isValidationSuccess(validatedOutput)) {
            return {
              status: 'INVALID_OUTPUT',
              toolName: tool.id,
              error: {
                code: 'INVALID_TOOL_OUTPUT',
                message: 'Tool output validator returned an invalid result.',
                toolName: tool.id,
              },
              durationMs: elapsedMs(startedAt),
            };
          }
          return {
            status: 'SUCCESS',
            toolName: tool.id,
            data: validatedOutput.value,
            durationMs: elapsedMs(startedAt),
          };
        } catch (error) {
          return {
            status: 'EXECUTION_FAILED',
            toolName: tool.id,
            error: { code: 'TOOL_EXECUTION_FAILED', message: errorMessage(error), toolName: tool.id },
            durationMs: elapsedMs(startedAt),
          };
        }
      },
    };

    this.tools.set(tool.id, registered);
  }

  get(name: string): AgentToolMetadata | undefined {
    return this.tools.get(name)?.metadata;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  list(): AgentToolMetadata[] {
    return [...this.tools.values()]
      .map(({ metadata }) => metadata)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async execute(name: string, input: unknown): Promise<ToolExecutionResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        status: 'UNKNOWN_TOOL',
        toolName: name,
        error: { code: 'UNKNOWN_TOOL', message: `Tool is not registered: ${name}`, toolName: name },
        durationMs: 0,
      };
    }
    return tool.execute(input);
  }
}
