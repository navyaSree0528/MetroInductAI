import type { HyderabadDemandIngestionReport, HyderabadDemandMeasurementType } from '../types/hyderabadDemand';

let latestReport: HyderabadDemandIngestionReport | null = null;
let reportsByMeasure = new Map<HyderabadDemandMeasurementType, HyderabadDemandIngestionReport>();
let reportsSnapshot: HyderabadDemandIngestionReport[] = [];
const listeners = new Set<() => void>();

/** In-memory SPA handoff only. This store is not persisted across browser reloads. */
export function getLatestHyderabadDemandReport(): HyderabadDemandIngestionReport | null {
  return latestReport;
}

export function getHyderabadDemandReports(): HyderabadDemandIngestionReport[] {
  return reportsSnapshot;
}

export function subscribeHyderabadDemandReport(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() { listeners.forEach((listener) => listener()); }

export function publishHyderabadDemandReport(report: HyderabadDemandIngestionReport): void {
  latestReport = report;
  reportsByMeasure = new Map([...reportsByMeasure].filter(([measure]) => measure !== report.metadata.measurementType));
  reportsByMeasure.set(report.metadata.measurementType, report);
  reportsSnapshot = [...reportsByMeasure.values()];
  notify();
}

export function clearHyderabadDemandReport(measurementType?: HyderabadDemandMeasurementType): void {
  if (measurementType) reportsByMeasure = new Map([...reportsByMeasure].filter(([measure]) => measure !== measurementType));
  else reportsByMeasure = new Map();
  reportsSnapshot = [...reportsByMeasure.values()];
  latestReport = reportsSnapshot.at(-1) ?? null;
  notify();
}
