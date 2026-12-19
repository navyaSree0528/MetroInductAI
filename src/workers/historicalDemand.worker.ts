import { analyzeDemandDataset, DEFAULT_DATASET_SUITABILITY_CRITERIA } from '../services/demandDatasetAnalysis';
import { createDemandQualityReport, ingestHistoricalDemandCsv } from '../services/historicalDemandPipeline';
import type { DemandIngestionOptions, DemandIngestionReport, HistoricalDemandRecord } from '../types';
import type { DatasetSuitabilityCriteria } from '../services/demandDatasetAnalysis';

type WorkerRequest =
  | { type: 'VALIDATE'; csvText: string; options: DemandIngestionOptions }
  | { type: 'ANALYZE'; records: HistoricalDemandRecord[]; ingestion: DemandIngestionReport; criteria: DatasetSuitabilityCriteria };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  try {
    if (event.data.type === 'VALIDATE') {
      const report = ingestHistoricalDemandCsv(event.data.csvText, event.data.options);
      const quality = createDemandQualityReport(report.acceptedRecords, report, DEFAULT_DATASET_SUITABILITY_CRITERIA.expectedIntervalMinutes);
      const analysis = analyzeDemandDataset(report.acceptedRecords, report, DEFAULT_DATASET_SUITABILITY_CRITERIA, quality);
      self.postMessage({ report, quality, analysis });
    } else {
      const analysis = analyzeDemandDataset(event.data.records, event.data.ingestion, event.data.criteria);
      self.postMessage({ analysis });
    }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Validation failed.' });
  }
};
