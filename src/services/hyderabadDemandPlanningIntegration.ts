import type { HyderabadForecastRun, HyderabadForecastStatus } from './hyderabadForecastApi';

export type HyderabadForecastIntegrationState =
  | 'FORECAST_AVAILABLE'
  | 'INSUFFICIENT_DATA'
  | 'NOT_TRAINED'
  | 'NOT_EVALUATED'
  | 'NEEDS_REVIEW'
  | 'VALIDATED'
  | 'INTEGRATION_BLOCKED';

export interface HyderabadStationEntryForecastContract {
  forecastId: string;
  modelId: string;
  sourceDatasetId: string;
  sourceSha256: string | null;
  networkSnapshotReference: string;
  forecastedAtUtc: string | null;
  forecastHorizon: 'one hour ahead per station/route series; no recursion';
  measurement: 'STATION_ENTRIES';
  unit: 'passenger entries per station/route series per hour';
  provenance: {
    verificationStatus: 'VERIFIED' | 'UNVERIFIED';
    sourceFilename: string | null;
  };
  modelValidationStatus: HyderabadForecastStatus['evaluation_status'];
  confidence: null;
  series: Array<{
    stationId: string;
    routeId: string | null;
    directionId: null;
    predictedAtUtc: string;
    predictedStationEntries: number;
  }>;
}

export interface HyderabadDemandPlanningIntegration {
  forecastState: HyderabadForecastIntegrationState;
  integrationState: 'INTEGRATION_BLOCKED';
  activePlanningSource: 'EXISTING_SYNTHETIC_BASELINE';
  contract: HyderabadStationEntryForecastContract | null;
  reasons: string[];
}

const BLOCK_REASON = 'Station-entry predictions are not train-load-window passenger demand. No verified conversion to onboard load is available, so this forecast cannot change fleet allocation or schedule requirements.';

function validTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

/**
 * Maps Hyderabad inference metadata into a reviewable contract. It intentionally
 * never creates the train-load demand type accepted by the allocation planner.
 */
export function assessHyderabadDemandPlanningIntegration(
  status: HyderabadForecastStatus | null,
  run: HyderabadForecastRun | null,
  expectedNetworkSnapshotReference: string,
): HyderabadDemandPlanningIntegration {
  const blocked = (forecastState: HyderabadForecastIntegrationState, reasons: string[] = []): HyderabadDemandPlanningIntegration => ({
    forecastState,
    integrationState: 'INTEGRATION_BLOCKED',
    activePlanningSource: 'EXISTING_SYNTHETIC_BASELINE',
    contract: null,
    reasons: [...reasons, BLOCK_REASON],
  });

  if (!status) return blocked('NEEDS_REVIEW', ['Hyderabad forecast status is unavailable.']);
  if (status.status === 'INSUFFICIENT_DATA') return blocked('INSUFFICIENT_DATA', [status.message]);
  if (status.training_status !== 'TRAINED' || status.status === 'NOT_TRAINED') return blocked('NOT_TRAINED', [status.message]);
  if (status.evaluation_status === 'NOT_EVALUATED') return blocked('NOT_EVALUATED', [status.message]);
  if (status.status !== 'TRAINED' || status.evaluation_status !== 'VALIDATED'
    || status.source_verification_status !== 'VERIFIED' || status.quality_gate_status !== 'QUALITY_CHECKS_PASSED') {
    return blocked('NEEDS_REVIEW', [status.message, ...status.quality_gate_reasons]);
  }
  if (!run) return blocked('VALIDATED', ['A validated Hyderabad model is available; no forecast run has been supplied yet.']);
  if (run.status === 'NO_PREDICTIONS' || run.forecasts.length === 0) return blocked('INSUFFICIENT_DATA', ['The inference run returned no station-series forecasts.']);
  if (run.status !== 'FORECASTED' || run.validation_status !== 'VALID'
    || run.target_measurement !== 'PREDICTED_STATION_ENTRIES'
    || run.timezone !== 'Asia/Kolkata'
    || run.model_run_id !== status.model_run_id
    || status.network_snapshot_reference !== expectedNetworkSnapshotReference
    || !status.source_dataset_id || !status.source_sha256
    || run.forecasts.some((row) => !row.station_id.trim() || !validTimestamp(row.predicted_timestamp_utc)
      || !Number.isFinite(row.predicted_station_entries) || row.predicted_station_entries < 0)) {
    return blocked('NEEDS_REVIEW', ['Forecast result, model status, provenance, quality, or GTFS snapshot does not satisfy the validated Hyderabad contract.']);
  }

  const contract: HyderabadStationEntryForecastContract = {
    forecastId: run.prediction_run_id,
    modelId: run.model_run_id,
    sourceDatasetId: status.source_dataset_id,
    sourceSha256: status.source_sha256,
    networkSnapshotReference: status.network_snapshot_reference,
    forecastedAtUtc: null, // The inference API does not currently return a generation timestamp.
    forecastHorizon: run.forecast_horizon,
    measurement: 'STATION_ENTRIES',
    unit: run.unit,
    provenance: { verificationStatus: status.source_verification_status, sourceFilename: status.source_filename },
    modelValidationStatus: status.evaluation_status,
    confidence: null, // The existing XGBoost response does not provide calibrated uncertainty.
    series: run.forecasts.map((row) => ({
      stationId: row.station_id,
      routeId: row.route_id,
      directionId: null, // Direction is not part of the current Hyderabad inference response.
      predictedAtUtc: row.predicted_timestamp_utc,
      predictedStationEntries: row.predicted_station_entries,
    })),
  };
  return {
    forecastState: 'FORECAST_AVAILABLE',
    integrationState: 'INTEGRATION_BLOCKED',
    activePlanningSource: 'EXISTING_SYNTHETIC_BASELINE',
    contract,
    reasons: [BLOCK_REASON],
  };
}
