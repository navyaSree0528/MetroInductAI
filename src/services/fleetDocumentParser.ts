import type { TrainCleaningStatus, TrainMaintenanceStatus, TrainSet } from '../types';

export type FleetDocumentField = 'mileage' | 'maintenanceStatus' | 'cleaningStatus' | 'operationalReadiness';
export type FleetDocumentValue = number | string | boolean;

export interface FleetDocumentSourceReference {
  fileName: string;
  /** Physical CSV line number. The header is line 1; quoted multiline cells are accounted for. */
  sourceRow: number;
  /** Unmodified field strings keyed by their original header text. */
  rawValues: Record<string, string>;
}

export type ParsedFleetUpdates = Partial<Pick<TrainSet, FleetDocumentField>>;

export interface ParsedFleetDocumentRecord {
  trainId: string;
  updates: ParsedFleetUpdates;
  sourceReference: FleetDocumentSourceReference;
}

export interface FleetDocumentFinding {
  trainId: string;
  field: FleetDocumentField;
  rawValue: string;
  proposedValue: FleetDocumentValue;
  sourceReference: FleetDocumentSourceReference;
}

export interface FleetDocumentIssue {
  code: string;
  message: string;
  sourceRow: number | null;
  column: string | null;
  rawValue: string | null;
  sourceReference?: FleetDocumentSourceReference;
}

export interface FleetDocumentParseResult {
  fileName: string;
  dataRowsRead: number;
  records: ParsedFleetDocumentRecord[];
  findings: FleetDocumentFinding[];
  errors: FleetDocumentIssue[];
  warnings: FleetDocumentIssue[];
}

interface CsvRow {
  sourceRow: number;
  cells: string[];
}

interface CsvTable {
  headers: string[];
  rows: CsvRow[];
}

class CsvSyntaxError extends Error {
  constructor(message: string, readonly sourceRow: number) {
    super(message);
  }
}

const UPDATE_FIELDS: FleetDocumentField[] = [
  'mileage', 'maintenanceStatus', 'cleaningStatus', 'operationalReadiness',
];

const HEADER_BY_KEY = new Map<string, string>([
  ['trainid', 'trainId'],
  ['mileage', 'mileage'],
  ['maintenancestatus', 'maintenanceStatus'],
  ['cleaningstatus', 'cleaningStatus'],
  ['operationalreadiness', 'operationalReadiness'],
]);

function parseCsvRows(text: string): CsvTable {
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text;
  if (!input.trim()) return { headers: [], rows: [] };

  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let field = '';
  let state: 'field_start' | 'unquoted' | 'quoted' | 'after_quote' = 'field_start';
  let line = 1;
  let rowStartLine = 1;
  let hasRecordContent = false;

  const finishRow = () => {
    cells.push(field);
    if (cells.some((cell) => cell.trim() !== '')) rows.push({ sourceRow: rowStartLine, cells });
    cells = [];
    field = '';
    state = 'field_start';
    hasRecordContent = false;
    rowStartLine = line + 1;
  };

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    const isNewline = char === '\n' || char === '\r';
    const newlineLength = char === '\r' && input[index + 1] === '\n' ? 2 : 1;

    if (state === 'quoted') {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          state = 'after_quote';
        }
      } else {
        field += char;
        if (isNewline) {
          if (newlineLength === 2) {
            field += input[index + 1];
            index += 1;
          }
          line += 1;
        }
      }
      hasRecordContent = true;
      continue;
    }

    if (isNewline) {
      finishRow();
      if (newlineLength === 2) index += 1;
      line += 1;
      rowStartLine = line;
      continue;
    }

    if (state === 'after_quote') {
      if (char === ',') {
        cells.push(field);
        field = '';
        state = 'field_start';
      } else {
        throw new CsvSyntaxError('Unexpected character after a closing quote.', line);
      }
    } else if (state === 'field_start') {
      if (char === ',') {
        cells.push('');
      } else if (char === '"') {
        state = 'quoted';
        hasRecordContent = true;
      } else {
        field = char;
        state = 'unquoted';
        hasRecordContent = true;
      }
    } else if (char === ',') {
      cells.push(field);
      field = '';
      state = 'field_start';
    } else if (char === '"') {
      throw new CsvSyntaxError('A quote may only begin a quoted field.', line);
    } else {
      field += char;
    }
  }

  if (state === 'quoted') throw new CsvSyntaxError('CSV contains an unterminated quoted field.', rowStartLine);
  if (hasRecordContent || cells.length > 0 || field.length > 0 || state !== 'field_start') finishRow();
  if (rows.length === 0) return { headers: [], rows: [] };
  return { headers: rows[0].cells, rows: rows.slice(1) };
}

function issue(
  code: string,
  message: string,
  sourceRow: number | null = null,
  column: string | null = null,
  rawValue: string | null = null,
  sourceReference?: FleetDocumentSourceReference,
): FleetDocumentIssue {
  return { code, message, sourceRow, column, rawValue, ...(sourceReference ? { sourceReference } : {}) };
}

function parseMileage(raw: string): number | null {
  const value = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(value)) return null;
  const mileage = Number(value);
  return Number.isFinite(mileage) && mileage >= 0 ? mileage : null;
}

function parseField(field: FleetDocumentField, raw: string): FleetDocumentValue | null {
  if (field === 'mileage') return parseMileage(raw);
  const value = raw.trim();
  if (field === 'maintenanceStatus') {
    return (['OK', 'DUE', 'OVERDUE', 'IN_PROGRESS'] as const).includes(value as TrainMaintenanceStatus) ? value : null;
  }
  if (field === 'cleaningStatus') {
    return (['CLEAN', 'DIRTY', 'IN_PROGRESS'] as const).includes(value as TrainCleaningStatus) ? value : null;
  }
  if (field === 'operationalReadiness') {
    const normalized = value.toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
    return null;
  }
  return null;
}

export function parseFleetDocumentCsv(
  text: string,
  fileName: string,
  knownTrainIds?: readonly string[],
): FleetDocumentParseResult {
  const result: FleetDocumentParseResult = {
    fileName,
    dataRowsRead: 0,
    records: [],
    findings: [],
    errors: [],
    warnings: [],
  };

  if (!text.trim()) {
    result.errors.push(issue('EMPTY_FILE', 'The CSV file is empty.'));
    return result;
  }
  if (text.includes('\u0000') || text.includes('\uFFFD')) {
    result.errors.push(issue('INVALID_TEXT_ENCODING', 'The file is not valid UTF-8 text.'));
    return result;
  }

  let table: CsvTable;
  try {
    table = parseCsvRows(text);
  } catch (error) {
    const sourceRow = error instanceof CsvSyntaxError ? error.sourceRow : null;
    result.errors.push(issue('MALFORMED_CSV', error instanceof Error ? error.message : 'CSV syntax is invalid.', sourceRow));
    return result;
  }
  if (table.headers.length === 0) {
    result.errors.push(issue('MISSING_HEADER', 'The CSV needs a header row.'));
    return result;
  }

  const canonicalHeaders = table.headers.map((header) => HEADER_BY_KEY.get(header.trim().toLowerCase()) ?? null);
  const headerErrors: FleetDocumentIssue[] = [];
  if (!canonicalHeaders.includes('trainId')) {
    headerErrors.push(issue('MISSING_TRAIN_ID_HEADER', 'A trainId header is required.'));
  }
  if (!canonicalHeaders.some((header) => header !== null && UPDATE_FIELDS.includes(header as FleetDocumentField))) {
    headerErrors.push(issue('MISSING_UPDATE_HEADER', `Include at least one update header: ${UPDATE_FIELDS.join(', ')}.`));
  }

  const firstHeaderIndex = new Map<string, number>();
  canonicalHeaders.forEach((header, index) => {
    const original = table.headers[index].trim();
    if (header === null) {
      headerErrors.push(issue('UNSUPPORTED_COLUMN', `Unsupported CSV column "${original}".`, 1, original, original));
      return;
    }
    const previous = firstHeaderIndex.get(header);
    if (previous !== undefined) {
      headerErrors.push(issue('DUPLICATE_HEADER', `Column "${original}" duplicates "${table.headers[previous].trim()}".`, 1, original, original));
    } else {
      firstHeaderIndex.set(header, index);
    }
  });
  if (headerErrors.length > 0) {
    result.errors.push(...headerErrors);
    return result;
  }

  result.dataRowsRead = table.rows.length;
  const knownIds = knownTrainIds ? new Set(knownTrainIds.map((id) => id.trim().toUpperCase())) : null;

  for (const row of table.rows) {
    const rawValues = Object.fromEntries(row.cells.map((cell, index) => [table.headers[index] ?? `column ${index + 1}`, cell]));
    const sourceReference: FleetDocumentSourceReference = { fileName, sourceRow: row.sourceRow, rawValues };
    if (row.cells.length !== table.headers.length) {
      result.errors.push(issue(
        'MALFORMED_ROW', `Expected ${table.headers.length} columns but found ${row.cells.length}.`, row.sourceRow,
        null, null, sourceReference,
      ));
      continue;
    }

    const valuesByField = new Map<string, string>();
    canonicalHeaders.forEach((header, index) => {
      if (header) valuesByField.set(header, row.cells[index]);
    });

    const rawTrainId = valuesByField.get('trainId') ?? '';
    const trainId = rawTrainId.trim();
    let rowInvalid = false;
    if (!trainId) {
      result.errors.push(issue('MISSING_TRAIN_ID', 'trainId is required for every record.', row.sourceRow, 'trainId', rawTrainId, sourceReference));
      rowInvalid = true;
    }

    const updates: ParsedFleetUpdates = {};
    let updateCount = 0;
    for (const field of UPDATE_FIELDS) {
      const raw = valuesByField.get(field);
      if (raw === undefined || raw.trim() === '') continue;
      updateCount += 1;
      const parsedValue = parseField(field, raw);
      if (parsedValue === null) {
        result.errors.push(issue('INVALID_FIELD_VALUE', `Invalid value for ${field}.`, row.sourceRow, field, raw, sourceReference));
        rowInvalid = true;
        continue;
      }
      updates[field] = parsedValue as never;
    }
    if (updateCount === 0) {
      result.errors.push(issue('MISSING_UPDATE_FIELDS', 'At least one non-empty update field is required per record.', row.sourceRow, null, null, sourceReference));
      rowInvalid = true;
    }
    if (rowInvalid) continue;

    const record: ParsedFleetDocumentRecord = { trainId, updates, sourceReference };
    result.records.push(record);
    for (const [field, proposedValue] of Object.entries(updates) as [FleetDocumentField, FleetDocumentValue][]) {
      result.findings.push({
        trainId,
        field,
        rawValue: valuesByField.get(field) ?? '',
        proposedValue,
        sourceReference,
      });
    }
    if (knownIds && !knownIds.has(trainId.toUpperCase())) {
      result.warnings.push(issue('UNKNOWN_TRAIN_ID', `Train ID "${trainId}" is not present in the current fleet; review it.`, row.sourceRow, 'trainId', rawTrainId));
    }
  }

  return result;
}
