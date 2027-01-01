import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_DEPOT, INITIAL_DEMO_FLEET } from '../services/aiInductionEngine';
import { runPlanningCoordinator } from '../services/planningCoordinator';
import { DashboardOverview } from './DashboardOverview';

test('dashboard readiness distinguishes simulated planning, schedule, and source availability', () => {
  const plan = runPlanningCoordinator({ snapshotId: 'dashboard-test', fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT, operatingDate: '2026-11-30', selectedHour: 8, scenario: 'BASELINE' });
  const markup = renderToStaticMarkup(React.createElement(DashboardOverview, {
    fleet: INITIAL_DEMO_FLEET, demandCycles: plan.demandCycles, decision: plan.plan,
    maintenanceMetrics: plan.maintenanceMetrics, planningSummary: plan.planningSummary,
    depot: DEFAULT_DEPOT, selectedHour: 8, schedule: null,
    onSelectHour: () => undefined, onOpenFleet: () => undefined,
    onOpenDemandForecast: () => undefined, onOpenSchedulePlanning: () => undefined,
    onOpenRouteAnalysis: () => undefined, onOpenModelEvaluation: () => undefined,
    canUpdateFleet: false, onUpdateTrainState: async () => undefined,
    onOpenChatbotWithQuery: () => undefined,
  }));

  assert.match(markup, /Planning &amp; Data Readiness/);
  assert.match(markup, /Deterministic rule-based allocator/);
  assert.match(markup, /Deployment &amp; Standby/);
  assert.match(markup, /No saved schedule/);
  assert.match(markup, /Verified MMTS passenger observations: not loaded/);
  assert.doesNotMatch(markup, /HMRL GTFS is a separate metro network/);
});
