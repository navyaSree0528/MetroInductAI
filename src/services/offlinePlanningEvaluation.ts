export interface OfflinePlanningMetric {
  metric: string;
  unit: string;
  ruleBased: number;
  deterministicAgents: number;
  mappo: number;
  direction: 'higher' | 'lower' | 'zero';
}

/** Values copied from the versioned Task 4B v2 held-out report; not operational results. */
export const latestOfflinePlanningEvaluation = {
  source: 'ml/experiments/marl_task17_eval/evaluation_task4b_v2/report.md',
  provenance: 'Offline synthetic simulator · 3 MAPPO policy seeds (10001, 20001, 30001) · 2 demand scenarios × 3 simulator seed IDs × 24 periods per policy seed',
  simulatorSeedNote: 'The TypeScript simulator uses no random draws; seed IDs are repeatability cases, not independent stochastic scenarios.',
  metrics: [
    { metric: 'Demand coverage · compatible periods', unit: '%', ruleBased: 79.63, deterministicAgents: 79.63, mappo: 52.39, direction: 'higher' },
    { metric: 'Mean demand shortfall · compatible periods', unit: 'passengers / train-load window', ruleBased: 2638.83, deterministicAgents: 2638.83, mappo: 3722.98, direction: 'lower' },
    { metric: 'Deployment shortage total', unit: 'train-periods', ruleBased: 78, deterministicAgents: 78, mappo: 104.67, direction: 'lower' },
    { metric: 'Standby shortage total', unit: 'train-periods', ruleBased: 24.5, deterministicAgents: 24.5, mappo: 28.33, direction: 'lower' },
    { metric: 'Deployment utilization · eligible deployment fleet', unit: '%', ruleBased: 67.01, deterministicAgents: 67.01, mappo: 44.56, direction: 'higher' },
    { metric: 'Standby utilization · eligible standby fleet', unit: '%', ruleBased: 16.32, deterministicAgents: 16.32, mappo: 13.66, direction: 'higher' },
    { metric: 'Total selected fleet utilization · eligible fleet union', unit: '%', ruleBased: 83.33, deterministicAgents: 83.33, mappo: 58.22, direction: 'higher' },
    { metric: 'Feasible period rate', unit: '%', ruleBased: 43.75, deterministicAgents: 43.75, mappo: 29.17, direction: 'higher' },
    { metric: 'Eligibility violations', unit: 'count', ruleBased: 0, deterministicAgents: 0, mappo: 0, direction: 'zero' },
    { metric: 'Mean shared reward', unit: 'normalized score', ruleBased: 0.7685, deterministicAgents: 0.7685, mappo: 0.6171, direction: 'higher' },
    { metric: 'Mean Service-agent reward', unit: 'normalized score', ruleBased: 0.7922, deterministicAgents: 0.7922, mappo: 0.5293, direction: 'higher' },
    { metric: 'Mean Fleet-agent reward', unit: 'normalized score', ruleBased: 0.6388, deterministicAgents: 0.6388, mappo: 0.4722, direction: 'higher' },
  ],
} as const satisfies {
  source: string;
  provenance: string;
  simulatorSeedNote: string;
  metrics: readonly OfflinePlanningMetric[];
};
