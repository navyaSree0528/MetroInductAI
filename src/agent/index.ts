export * from './types';
export * from './toolRegistry';
export * from './agentCore';
export * from './mockDecisionProvider';
export * from './demoTools';
export * from './apiContract';

import { AgentToolRegistry } from './toolRegistry';
import { createPlanningFoundationInformationTool, createSystemInformationTool } from './demoTools';

/** Creates the explicitly allowlisted, read-only demonstration registry. */
export function createDemoToolRegistry(): AgentToolRegistry {
  const registry = new AgentToolRegistry();
  registry.register(createPlanningFoundationInformationTool());
  registry.register(createSystemInformationTool(() => registry.list()));
  return registry;
}
