import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_DEPOT, DEMO_OPERATING_DATE, INITIAL_DEMO_FLEET } from '../services/aiInductionEngine';
import { runPlanningCoordinator } from '../services/planningCoordinator';
import { calculateFleetMaintenanceMetrics } from '../services/fleetMaintenanceMetrics';
import { DepotManagementWorkspace } from './DepotManagementWorkspace';

function renderWorkspace(fleet = INITIAL_DEMO_FLEET): string {
  const planning = runPlanningCoordinator({ snapshotId: 'depot-management-test', fleet, depot: DEFAULT_DEPOT, operatingDate: DEMO_OPERATING_DATE, selectedHour: 8, scenario: 'BASELINE' });
  return renderToStaticMarkup(React.createElement(DepotManagementWorkspace, {
    depot: DEFAULT_DEPOT,
    fleet: [...fleet],
    decision: planning.plan,
    planningSummary: planning.planningSummary,
    maintenanceMetrics: planning.maintenanceMetrics ?? calculateFleetMaintenanceMetrics(fleet),
    eligibilityResults: planning.plan.eligibilityResults ?? [],
    canUpdateFleet: false,
    maintenanceHistory: [],
    onOpenDocumentScanner: () => undefined,
    onOpenSchedulePlanning: () => undefined,
    onOpenReports: () => undefined,
  }));
}

test('Depot Management renders derived overview, searchable register, detail, limitations and MMTS preview', () => {
  const original = structuredClone(INITIAL_DEMO_FLEET);
  const markup = renderWorkspace();
  assert.match(markup, /Depot Management/);
  assert.match(markup, /Depot register/);
  assert.match(markup, /Recorded physical occupancy/);
  assert.match(markup, /Unavailable/);
  assert.match(markup, /Planning snapshot/);
  assert.match(markup, /Maintenance and preparation/);
  assert.match(markup, /Inspections and maintenance events/);
  assert.match(markup, /No depot inspection or work-order records are available/);
  assert.match(markup, /MMTS data validation preview/);
  assert.match(markup, /LOCAL PREVIEW/);
  assert.match(markup, /Trusted depot-write access saves provenance and validation counts only/);
  assert.match(markup, /SYNTHETIC DEMO/);
  assert.match(markup, /Depot editing, cross-depot assignments, inspections and work orders/i);
  const t101Row = markup.match(/<tr[^>]*>[\s\S]*?T-101[\s\S]*?<\/tr>/)?.[0] ?? '';
  assert.match(t101Row, /T-101[\s\S]*?DEPLOYED/);
  assert.doesNotMatch(t101Row, /AVAILABLE/);
  assert.deepEqual(INITIAL_DEMO_FLEET, original);
});

test('empty fleet remains an explicit empty state and does not imply physical capacity availability', () => {
  const markup = renderWorkspace([]);
  assert.match(markup, /No trainset documents are associated with this depot/);
  assert.match(markup, /Recorded physical occupancy/);
  assert.match(markup, /No fleet maintenance attention is recorded/);
});
