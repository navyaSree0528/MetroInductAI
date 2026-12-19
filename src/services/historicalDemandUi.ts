import type { DemandColumnMapping, HistoricalDemandRecord } from '../types';

function normalizeHeader(header: string): string { return header.trim().toLowerCase().replace(/[^a-z0-9]/g, ''); }

function findHeader(headers: string[], candidates: string[]): string | undefined {
  const normalized = new Map(headers.map((header) => [normalizeHeader(header), header]));
  for (const candidate of candidates) {
    const match = normalized.get(normalizeHeader(candidate));
    if (match) return match;
  }
  return undefined;
}

/** Best-effort aliases only; users can override every detected mapping. */
export function inferDemandColumnMapping(headers: string[]): Partial<DemandColumnMapping> {
  return {
    timestamp: findHeader(headers, ['timestamp', 'datetime', 'date_time', 'date time', 'time period', 'interval start']),
    date: findHeader(headers, ['date', 'operating date', 'service date']),
    hour: findHeader(headers, ['hour', 'hour of day', 'interval hour']),
    passengerCount: findHeader(headers, ['passenger_count', 'passenger count', 'passengers', 'ridership', 'demand', 'count']) ?? '',
    recordId: findHeader(headers, ['record_id', 'record id', 'id']),
    stationId: findHeader(headers, ['station', 'station_id', 'station id', 'station code']),
    routeId: findHeader(headers, ['route', 'route_id', 'route id', 'line']),
    isHoliday: findHeader(headers, ['is_holiday', 'holiday', 'public holiday']),
    specialEvent: findHeader(headers, ['special_event', 'special event', 'event']),
    dataSource: findHeader(headers, ['data_source', 'data source', 'source']),
  };
}

export type DemandReviewView = 'ACCEPTED' | 'REJECTED' | 'DUPLICATES' | 'SUSPICIOUS' | 'PREVIEW';

export function filterDemandRecords(
  records: HistoricalDemandRecord[],
  view: 'ACCEPTED' | 'SUSPICIOUS' | 'PREVIEW',
  suspiciousIds: Set<string>
): HistoricalDemandRecord[] {
  if (view === 'SUSPICIOUS') return records.filter((record) => record.dataQualityStatus === 'SUSPICIOUS' || suspiciousIds.has(record.recordId));
  return records;
}

export function isCsvFile(fileName: string, mimeType: string): boolean {
  return fileName.toLowerCase().endsWith('.csv') || ['text/csv', 'application/csv', 'application/vnd.ms-excel'].includes(mimeType.toLowerCase());
}
