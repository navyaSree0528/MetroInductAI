import type { HourlyDemandCycle, InductionDecisionPlan, OperatingPeriod } from '../types';
import type { SimulationStepResult, SimulationRewardResult } from './marlSimulationEnvironment';
import { METROINDUCT_API_URL } from './agentApi';

export interface MappoInferenceResult {
  status: 'COMPLETED';
  algorithm: 'MAPPO';
  simulated: true;
  operationalValidation: false;
  checkpoint: {
    runId: string;
    episode: number;
    environmentVersion: string;
    policyContractVersion: string;
    sha256: string;
  };
  serviceAction: string;
  fleetActions: Array<{ phase: 'DEPLOYMENT' | 'STANDBY'; trainId: string | null }>;
  completedStep: SimulationStepResult;
  reward: SimulationRewardResult | null;
  excludedMaintenanceTrainIds: string[];
  eligibilityViolations: 0;
  xgboostUsed: false;
  demandIntegration: {
    sourceDatasetId: 'DATASET_03';
    sourceFile: string;
    sourceSha256: string;
    routeSectionsSha256: string;
    provenance: 'SYNTHETIC';
    measurement: 'PASSENGERS_PER_TRAIN_LOAD_WINDOW';
    sourceMeasure: 'OD_JOURNEYS_SIMULATED';
    selectedOperatingDate: string;
    selectedHour: number;
    matchingSyntheticDayCount: number;
    peakConcurrentSyntheticPassengerCount: number;
    peakRouteId: string;
    peakSectionId: string;
    peakSectionMeanPassengerCount: number;
    routeSectionLoads: Array<{
      routeId: string;
      sectionId: string;
      sequenceNumber: number;
      fromStationId: string;
      toStationId: string;
      meanConcurrentSyntheticPassengers: number;
      sourceDaysWithSectionRecords: number;
    }>;
    aggregationMethod: string;
    assumption: string;
    sourceRows: number;
    operationalValidation: false;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSimulationStep(value: unknown): value is SimulationStepResult {
  if (!isRecord(value)) return false;
  return typeof value.simulationId === 'string'
    && typeof value.periodIndex === 'number'
    && Array.isArray(value.deployedTrainIds)
    && Array.isArray(value.standbyTrainIds)
    && Array.isArray(value.maintenanceTrainIds)
    && Array.isArray(value.eligibilityResults)
    && value.simulated === true;
}

export async function runMappoInference(episodeInput: Record<string, unknown>): Promise<MappoInferenceResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 65_000);
  try {
    const response = await fetch(`${METROINDUCT_API_URL}/api/v1/marl/inference`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulator_version: '1.3.0', episode_input: episodeInput }),
      signal: controller.signal,
    });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error(`MAPPO inference returned an unreadable response (HTTP ${response.status}).`);
    }
    if (!response.ok) {
      const message = isRecord(body) && typeof body.detail === 'string' ? body.detail : `HTTP ${response.status}`;
      throw new Error(`MAPPO inference failed: ${message}`);
    }
    if (!isRecord(body) || body.status !== 'COMPLETED' || body.algorithm !== 'MAPPO'
      || body.simulated !== true || body.operationalValidation !== false
      || body.xgboostUsed !== false || !isRecord(body.demandIntegration)
      || body.demandIntegration.provenance !== 'SYNTHETIC'
      || body.demandIntegration.measurement !== 'PASSENGERS_PER_TRAIN_LOAD_WINDOW'
      || body.demandIntegration.sourceMeasure !== 'OD_JOURNEYS_SIMULATED'
      || !Array.isArray(body.demandIntegration.routeSectionLoads)
      || !isRecord(body.checkpoint) || typeof body.checkpoint.runId !== 'string'
      || typeof body.checkpoint.sha256 !== 'string' || !isSimulationStep(body.completedStep)
      || !Array.isArray(body.excludedMaintenanceTrainIds) || body.eligibilityViolations !== 0) {
      throw new Error('MAPPO inference response did not satisfy the expected allocation contract.');
    }
    const selected = [...body.completedStep.deployedTrainIds, ...body.completedStep.standbyTrainIds];
    const eligible = new Set([...body.completedStep.eligibleDeploymentCandidateIds, ...body.completedStep.eligibleStandbyCandidateIds]);
    if (new Set(selected).size !== selected.length || selected.some((trainId) => !eligible.has(trainId))) {
      throw new Error('MAPPO inference included duplicate or ineligible train selections.');
    }
    return body as unknown as MappoInferenceResult;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new Error('MAPPO inference timed out. Check that the ML API and local simulator are running.');
    if (error instanceof TypeError) throw new Error('MAPPO inference service is unavailable. Start the ML API and try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function createMappoDecisionPlan(base: InductionDecisionPlan, result: MappoInferenceResult): InductionDecisionPlan {
  const step = result.completedStep;
  const period: OperatingPeriod = step.operatingPeriod;
  const demand = step.forecastedDemand ?? base.predictedDemand;
  const deployment = [...step.deployedTrainIds];
  const standby = [...step.standbyTrainIds];
  const deployedIds = new Set(deployment);
  const standbyIds = new Set(standby);
  const rationale = Object.fromEntries(step.eligibilityResults.map((eligibility) => {
    if (deployedIds.has(eligibility.trainId)) return [eligibility.trainId, 'Selected by the loaded MAPPO policy after TypeScript eligibility masking.'];
    if (standbyIds.has(eligibility.trainId)) return [eligibility.trainId, 'Selected for standby by the loaded MAPPO policy after TypeScript eligibility masking.'];
    if (!eligibility.eligibleForDeployment || !eligibility.eligibleForStandby) {
      return [eligibility.trainId, eligibility.rejectionReasons.map((reason) => reason.message).join(' ') || 'Excluded by the existing train eligibility evaluator.'];
    }
    return [eligibility.trainId, 'Eligible under the existing evaluator; not selected in this MAPPO proposal.'];
  }));
  return {
    ...base,
    id: `mappo:${result.checkpoint.runId}:${step.simulationId}:${step.periodIndex}`,
    timePeriod: base.timePeriod,
    timestamp: new Date().toISOString(),
    predictedDemand: demand,
    requiredTrains: step.requestedDeploymentTrainCount,
    deployedTrainIds: deployment,
    standbyTrainIds: standby,
    maintenanceTrainIds: [...step.maintenanceTrainIds],
    reward: result.reward?.sharedReward ?? base.reward,
    rationale,
    eligibilityResults: [...step.eligibilityResults],
    unassignedTrainIds: [...step.unassignedTrainIds],
    allocationShortage: {
      requiredTrains: step.requestedDeploymentTrainCount,
      deployedTrains: step.actualDeploymentTrainCount,
      missingDeploymentTrains: step.deploymentShortage,
      standbyTarget: step.requestedStandbyCount,
      standbyAssigned: step.actualStandbyCount,
      missingStandbyTrains: step.standbyShortage,
      status: step.deploymentShortage > 0 || step.standbyShortage > 0 ? 'SHORTAGE' : 'FEASIBLE',
    },
    operatingPeriod: period,
  };
}

export function createMappoDemandCycle(base: HourlyDemandCycle, result: MappoInferenceResult): HourlyDemandCycle {
  const step = result.completedStep;
  return {
    ...base,
    predictedDemand: step.forecastedDemand ?? base.predictedDemand,
    requiredTrains: step.requestedDeploymentTrainCount,
    deployedTrains: step.actualDeploymentTrainCount,
    standbyTrains: step.actualStandbyCount,
    maintenanceTrains: step.maintenanceTrainIds.length,
    carryingCapacity: step.actualDeploymentTrainCount * step.effectivePassengerCapacityPerTrain,
    satisfactionRate: step.demandCoverageRatio === null ? 0 : step.demandCoverageRatio * 100,
    deploymentShortage: step.deploymentShortage,
    standbyShortage: step.standbyShortage,
  };
}
