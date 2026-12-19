import type { DemandIngestionOptions, DemandIngestionReport, DemandQualityReport, HistoricalDemandRecord } from '../types';
import type { DemandDatasetAnalysis, DatasetSuitabilityCriteria } from './demandDatasetAnalysis';

interface WorkerResponse {
  report?: DemandIngestionReport;
  quality?: DemandQualityReport;
  analysis?: DemandDatasetAnalysis;
  error?: string;
}

function runWorker<T>(message: unknown, selectResult: (response: WorkerResponse) => T | undefined): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/historicalDemand.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      worker.terminate();
      if (event.data.error) reject(new Error(event.data.error));
      else {
        const result = selectResult(event.data);
        if (result === undefined) reject(new Error('Background processing returned no result.'));
        else resolve(result);
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || 'Background processing failed.'));
    };
    worker.postMessage(message);
  });
}

export interface HistoricalDemandValidationResult {
  report: DemandIngestionReport;
  quality: DemandQualityReport;
  analysis: DemandDatasetAnalysis;
}

/** Parse, validate, and profile a CSV away from the browser's main/UI thread. */
export function validateHistoricalDemandInWorker(
  csvText: string,
  options: DemandIngestionOptions
): Promise<HistoricalDemandValidationResult> {
  return runWorker({ type: 'VALIDATE', csvText, options }, (result) =>
    result.report && result.quality && result.analysis
      ? { report: result.report, quality: result.quality, analysis: result.analysis }
      : undefined
  );
}

/** Recalculate editable dataset readiness assumptions away from the UI thread. */
export function analyzeHistoricalDemandInWorker(
  records: HistoricalDemandRecord[],
  ingestion: DemandIngestionReport,
  criteria: DatasetSuitabilityCriteria
): Promise<DemandDatasetAnalysis> {
  return runWorker({ type: 'ANALYZE', records, ingestion, criteria }, (result) => result.analysis);
}
