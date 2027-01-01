import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_DEPOT, INITIAL_DEMO_FLEET } from '../services/aiInductionEngine';
import { runPlanningCoordinator } from '../services/planningCoordinator';
import { ReportsView } from './ReportsView';

test('reports expose categories, a schedule empty state, provenance and simulated status', () => {
  const plan = runPlanningCoordinator({ snapshotId: 'reports-test', fleet: INITIAL_DEMO_FLEET, depot: DEFAULT_DEPOT, operatingDate: '2026-11-30', selectedHour: 8, scenario: 'BASELINE' });
  const markup = renderToStaticMarkup(React.createElement(ReportsView, {
    depot: DEFAULT_DEPOT, fleet: INITIAL_DEMO_FLEET, decision: plan.plan,
    currentCycle: plan.activeCycle, maintenanceMetrics: plan.maintenanceMetrics,
    planningSummary: plan.planningSummary,
    currentUser: { uid: 'demo-user', email: 'demo@example.test', displayName: 'Demo User', role: 'ROLE_DEPOT_MANAGER', depotId: DEFAULT_DEPOT.id, firstLogin: false, createdAt: '2026-11-30T00:00:00Z' },
    canPersistAudit: false, schedule: null, scheduleVersions: [],
    onOpenRouteAnalysis: () => undefined, onOpenModelEvaluation: () => undefined,
  }));

  for (const category of ['Fleet', 'Depot', 'Demand', 'Route Analysis', 'Allocation', 'Schedule', 'Model Evaluation']) assert.ok(markup.includes(category));
  assert.match(markup, /No saved schedule record is available/);
  assert.match(markup, /NOT AN OPERATIONAL OR REGULATORY RECORD/);
  assert.match(markup, /effective passengers\/train/);
  assert.match(markup, /dispatch authorization/i);
});
