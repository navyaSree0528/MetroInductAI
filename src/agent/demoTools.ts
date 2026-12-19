import type {
  AgentTool,
  AgentToolMetadata,
  AgentInputSchema,
  ValidationResult,
} from './types';

type EmptyInput = Record<string, never>;

function emptyObjectSchema(description: string): AgentInputSchema {
  return {
    type: 'object',
    description,
    properties: {},
    required: [],
    additionalProperties: false,
  };
}

function validateEmptyObject(value: unknown): ValidationResult<EmptyInput> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { valid: false, issues: ['Arguments must be an empty object.'] };
  }
  if (Object.keys(value).length > 0) {
    return { valid: false, issues: ['This tool does not accept arguments.'] };
  }
  return { valid: true, value: {} };
}

export interface SystemInformation {
  application: string;
  agentMode: 'MOCK_NO_LLM';
  toolNames: string[];
  capabilities: string[];
}

export function createSystemInformationTool(
  listRegisteredTools: () => AgentToolMetadata[]
): AgentTool<EmptyInput, SystemInformation> {
  return {
    id: 'system_information',
    description: 'Returns safe MetroInductAI agent mode and registered tool information.',
    permission: 'READ_ONLY',
    inputSchema: emptyObjectSchema('Provide an empty object.'),
    validateInput: validateEmptyObject,
    execute: () => ({
      application: 'MetroInductAI',
      agentMode: 'MOCK_NO_LLM',
      toolNames: listRegisteredTools().map((tool) => tool.id),
      capabilities: ['bounded mock orchestration', 'approved read-only and analysis tools only'],
    }),
    validateOutput(value: unknown): ValidationResult<SystemInformation> {
      if (typeof value !== 'object' || value === null) {
        return { valid: false, issues: ['System information output must be an object.'] };
      }
      const output = value as Partial<SystemInformation>;
      if (
        output.application !== 'MetroInductAI' ||
        output.agentMode !== 'MOCK_NO_LLM' ||
        !Array.isArray(output.toolNames) ||
        !output.toolNames.every((name) => typeof name === 'string') ||
        !Array.isArray(output.capabilities) ||
        !output.capabilities.every((capability) => typeof capability === 'string')
      ) {
        return { valid: false, issues: ['System information output does not match its contract.'] };
      }
      return { valid: true, value: output as SystemInformation };
    },
  };
}

export interface PlanningFoundationInformation {
  component: string;
  status: 'AVAILABLE_AS_LIBRARY';
  readOnly: true;
  capabilities: string[];
  limitations: string[];
}

export function createPlanningFoundationInformationTool(): AgentTool<EmptyInput, PlanningFoundationInformation> {
  return {
    id: 'planning_foundation_information',
    description: 'Describes the existing deterministic planning foundation without reading fleet or forecast data.',
    permission: 'READ_ONLY',
    inputSchema: emptyObjectSchema('Provide an empty object.'),
    validateInput: validateEmptyObject,
    execute: () => ({
      component: 'Task 18 deterministic demand-to-induction planning foundation',
      status: 'AVAILABLE_AS_LIBRARY',
      readOnly: true,
      capabilities: [
        'validates configurable planning assumptions',
        'calculates a theoretical capacity-equivalent for explicitly compatible demand',
        'reuses the existing train eligibility evaluator',
        'reports feasibility, shortages, warnings, and explanations',
      ],
      limitations: [
        'not connected to this mock Agent Core',
        'does not read fleet or forecast data',
        'does not assign or dispatch trains',
        'station-level hourly boardings are not train onboard load',
        'capacity and service assumptions require project approval',
      ],
    }),
    validateOutput(value: unknown): ValidationResult<PlanningFoundationInformation> {
      if (typeof value !== 'object' || value === null) {
        return { valid: false, issues: ['Planning information output must be an object.'] };
      }
      const output = value as Partial<PlanningFoundationInformation>;
      if (
        typeof output.component !== 'string' ||
        output.status !== 'AVAILABLE_AS_LIBRARY' ||
        output.readOnly !== true ||
        !Array.isArray(output.capabilities) ||
        !output.capabilities.every((item) => typeof item === 'string') ||
        !Array.isArray(output.limitations) ||
        !output.limitations.every((item) => typeof item === 'string')
      ) {
        return { valid: false, issues: ['Planning information output does not match its contract.'] };
      }
      return { valid: true, value: output as PlanningFoundationInformation };
    },
  };
}
