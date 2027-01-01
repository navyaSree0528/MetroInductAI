import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TrainSet } from '../types';
import { DEFAULT_DEPOT, DEMO_OPERATING_DATE, INITIAL_DEMO_FLEET } from '../services/aiInductionEngine';
import { runPlanningCoordinator } from '../services/planningCoordinator';
import { FleetReadinessWorkspace } from './FleetReadinessWorkspace';

function makeTrain(trainId: string, changes: Partial<TrainSet> = {}): TrainSet {
  return {
    ...INITIAL_DEMO_FLEET[0],
    id: trainId,
    trainId,
    depotId: DEFAULT_DEPOT.id,
    operationalStatus: 'AVAILABLE',
    maintenanceStatus: 'OK',
    maintenanceDueDate: '2027-01-01T00:00:00.000Z',
    mileage: 25_000,
    mileageLimitKm: 50_000,
    cleaningStatus: 'CLEAN',
    operationalReadiness: true,
    currentAssignment: null,
    activeRestrictions: [],
    fitnessCertificate: {
      status: 'VALID',
      validFrom: '2026-01-01T00:00:00.000Z',
      validUntil: '2027-01-01T00:00:00.000Z',
    },
    dataProvenance: 'SYNTHETIC_DEMO',
    verificationStatus: 'UNVERIFIED',
    ...changes,
  };
}

test('readiness workspace renders one compact row per train with expandable evidence and compact simulation controls', () => {
  const fleet = [
    makeTrain('UI-READY'),
    makeTrain('UI-BLOCKED', { operationalStatus: 'UNAVAILABLE', maintenanceStatus: 'IN_PROGRESS', activeRestrictions: [{ code: 'TEST-HOLD', description: 'Active synthetic maintenance hold.', active: true, blocksDeployment: true, criticalMaintenance: true }] }),
    makeTrain('UI-NEEDS-DATA', { fitnessCertificate: null }),
    makeTrain('UI-DEADLINE', { maintenanceDueDate: '2026-12-01T02:30:00.000Z' }),
  ];
  const planningResult = runPlanningCoordinator({
    snapshotId: 'fleet-ui-test',
    fleet,
    depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE,
    selectedHour: 8,
    scenario: 'BASELINE',
  });
  const original = structuredClone(fleet);
  const markup = renderToStaticMarkup(React.createElement(FleetReadinessWorkspace, { fleet, depot: DEFAULT_DEPOT, planningResult, onOpenSchedulePlanning: () => {}, onOpenDocumentScanner: () => {} }));

  assert.match(markup, /Fleet Readiness/);
  assert.match(markup, /Main maintenance \/ readiness issue/);
  assert.match(markup, /What-if Availability Simulation/);
  assert.match(markup, /Review Required/);
  assert.match(markup, /Allocation eligibility/);
  assert.match(markup, /UI-BLOCKED/);
  assert.match(markup, /UI-NEEDS-DATA/);
  assert.match(markup, /Maintenance due:/);
  assert.match(markup, /2027-01-01T00:00:00.000Z/);
  assert.match(markup, /Active synthetic maintenance hold\./);
  assert.match(markup, /Not eligible/);
  assert.match(markup, /Synthetic demonstration data — not verified railway operational records\./);
  const renderedTrainRows = [...markup.matchAll(/data-readiness-train-id="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(renderedTrainRows, ['UI-READY', 'UI-BLOCKED', 'UI-NEEDS-DATA', 'UI-DEADLINE']);
  assert.equal(new Set(renderedTrainRows).size, renderedTrainRows.length);
  assert.match(markup, /<details>/);
  assert.match(markup, /1 day/);
  assert.match(markup, /7 days/);
  assert.match(markup, /30 days/);
  assert.match(markup, /Temporary unavailability/);
  assert.match(markup, /Maintenance hold/);
  assert.match(markup, /Cleaning restriction/);
  assert.match(markup, /Operational-readiness restriction/);
  assert.match(markup, /Restore baseline/);
  assert.match(markup, /Preparation recommendations/);
  assert.deepEqual(fleet, original);
});

test('empty fleet renders an explicit simulation empty state without hiding page sections', () => {
  const planningResult = runPlanningCoordinator({
    snapshotId: 'empty-fleet-ui-test',
    fleet: [],
    depot: DEFAULT_DEPOT,
    operatingDate: DEMO_OPERATING_DATE,
    selectedHour: 8,
    scenario: 'BASELINE',
  });
  const markup = renderToStaticMarkup(React.createElement(FleetReadinessWorkspace, { fleet: [], depot: DEFAULT_DEPOT, planningResult, onOpenSchedulePlanning: () => {}, onOpenDocumentScanner: () => {} }));
  assert.match(markup, /Fleet Readiness/);
  assert.match(markup, /Synthetic demonstration data — not verified railway operational records\./);
  assert.match(markup, /What-if Availability Simulation/);
  assert.match(markup, /No fleet records are available for simulation/);
  assert.match(markup, /select a train|Select train/i);
});
