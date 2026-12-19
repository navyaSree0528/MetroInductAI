import type { FleetPdfTextExtractionResult } from './fleetPdfTextExtractor';

export type FleetPdfMaintenanceField =
  | 'trainId'
  | 'mileage'
  | 'maintenanceDescription'
  | 'cleaningStatus'
  | 'operationalReadiness';

export type FleetPdfFindingStatus = 'EXTRACTED' | 'NEEDS_REVIEW';

export interface FleetPdfMaintenanceFinding {
  fileName: string;
  pageNumber: number;
  sourceText: string;
  trainId: string | null;
  field: FleetPdfMaintenanceField;
  value: string;
  extractionStatus: FleetPdfFindingStatus;
  verificationStatus: 'UNVERIFIED';
  reviewReason?: string;
}

export interface FleetPdfUnrecognizedText {
  fileName: string;
  pageNumber: number;
  sourceText: string;
  extractionStatus: 'UNRECOGNIZED_UNSUPPORTED';
  reason: string;
}

export interface FleetPdfMaintenanceExtraction {
  findings: FleetPdfMaintenanceFinding[];
  unrecognizedText: FleetPdfUnrecognizedText[];
  pagesWithoutMaintenanceFindings: number[];
}

interface MatchedField {
  field: Exclude<FleetPdfMaintenanceField, 'trainId'>;
  value: string;
  needsReviewReason?: string;
}

const TRAIN_ID_PATTERN = /\bT-\d+\b/gi;
const MAINTENANCE_RELEVANCE_PATTERN = /\b(?:train|mileage|odometer|maintenance|cleaning|readiness|defect|fault|brake|bogie)\b/i;
const SECTION_HEADING_PATTERN = /^\s*(?:section\s*[:#-]|[-=*_]{3,}|(?:daily\s+)?(?:maintenance\s+)?(?:report|record|log|summary)\s*:?\s*)$/i;
const MILEAGE_VALUE_PATTERN = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?\s*(?:km|kms|kilomet(?:er|re)s?)?$/i;
const CLEANING_VALUES = new Set(['clean', 'dirty', 'in_progress']);
const READINESS_VALUES = new Set(['true', 'false', 'ready', 'not ready', 'operational', 'not operational', 'yes', 'no']);

function captureAfterLabel(line: string, pattern: RegExp): string | null {
  const match = line.match(pattern);
  return match?.[1]?.trim() || null;
}

function matchFields(line: string): { fields: MatchedField[]; malformedFieldMention: boolean } {
  const fields: MatchedField[] = [];
  let malformedFieldMention = false;

  const mileageLabel = /\b(?:mileage|odometer)(?:\s*(?:\/|or)\s*(?:mileage|odometer))?(?:\s+reading)?\s*[:=]\s*([^;|]+)/i;
  if (mileageLabel.test(line)) {
    const value = captureAfterLabel(line, mileageLabel);
    if (value && MILEAGE_VALUE_PATTERN.test(value)) fields.push({ field: 'mileage', value });
    else malformedFieldMention = true;
  }

  const maintenanceLabel = /\b(?:maintenance(?:\s+(?:issue|description|status|remarks?|notes?))?|issue|defect|fault)\s*[:=]\s*(.+)$/i;
  if (maintenanceLabel.test(line)) {
    const value = captureAfterLabel(line, maintenanceLabel);
    if (value) fields.push({ field: 'maintenanceDescription', value });
    else malformedFieldMention = true;
  }

  const cleaningLabel = /\bcleaning(?:\s+status)?\s*[:=]\s*([^;|]+)/i;
  if (cleaningLabel.test(line)) {
    const value = captureAfterLabel(line, cleaningLabel);
    if (value) {
      fields.push({
        field: 'cleaningStatus',
        value,
        needsReviewReason: CLEANING_VALUES.has(value.toLowerCase())
          ? undefined
          : 'Cleaning value is retained as written because it is outside the supported explicit values.',
      });
    } else malformedFieldMention = true;
  }

  const readinessLabel = /\b(?:operational\s+readiness|operationally\s+ready|readiness)\s*[:=]\s*([^;|]+)/i;
  if (readinessLabel.test(line)) {
    const value = captureAfterLabel(line, readinessLabel);
    if (value) {
      fields.push({
        field: 'operationalReadiness',
        value,
        needsReviewReason: READINESS_VALUES.has(value.toLowerCase())
          ? undefined
          : 'Readiness value is retained as written because it is outside the supported explicit values.',
      });
    } else malformedFieldMention = true;
  }

  return { fields, malformedFieldMention };
}

function normalizedConflictValue(field: MatchedField['field'], value: string): string {
  const normalized = value.toLowerCase().replace(/\s+/g, ' ').trim();
  return field === 'mileage' ? normalized.replaceAll(',', '').replace(/\s*(km|kms|kilometers?|kilometres?)$/, '') : normalized;
}

/** Extracts only explicit, source-backed values from the page text returned by PDF.js. */
export function extractFleetPdfMaintenanceFindings(
  pdf: FleetPdfTextExtractionResult,
): FleetPdfMaintenanceExtraction {
  const findings: FleetPdfMaintenanceFinding[] = [];
  const unrecognizedText: FleetPdfUnrecognizedText[] = [];
  const pagesWithoutMaintenanceFindings: number[] = [];

  for (const page of pdf.pages) {
    if (page.status !== 'TEXT_EXTRACTED') {
      pagesWithoutMaintenanceFindings.push(page.pageNumber);
      continue;
    }

    let activeTrainId: string | null = null;
    let activeRecordLines = 0;
    let pageHasMaintenanceFinding = false;
    for (const sourceText of page.text.split(/\r?\n/)) {
      if (!sourceText.trim()) {
        activeTrainId = null;
        activeRecordLines = 0;
        continue;
      }
      if (SECTION_HEADING_PATTERN.test(sourceText)) {
        activeTrainId = null;
        activeRecordLines = 0;
        continue;
      }
      const trainIds = [...sourceText.matchAll(TRAIN_ID_PATTERN)].map((match) => match[0]);
      const uniqueTrainIds = [...new Map(trainIds.map((trainId) => [trainId.toUpperCase(), trainId])).values()];
      const ambiguousTrainContext = uniqueTrainIds.length > 1;
      if (uniqueTrainIds.length === 1) {
        activeTrainId = uniqueTrainIds[0];
        activeRecordLines = 0;
      } else if (ambiguousTrainContext) {
        activeTrainId = null;
        activeRecordLines = 0;
      }

      if (uniqueTrainIds.length === 0 && activeRecordLines > 8) {
        activeTrainId = null;
        activeRecordLines = 0;
      }

      for (const trainId of uniqueTrainIds) {
        findings.push({
          fileName: pdf.fileName,
          pageNumber: page.pageNumber,
          sourceText,
          trainId,
          field: 'trainId',
          value: trainId,
          extractionStatus: ambiguousTrainContext ? 'NEEDS_REVIEW' : 'EXTRACTED',
          verificationStatus: 'UNVERIFIED',
          ...(ambiguousTrainContext ? { reviewReason: 'Multiple train IDs appear in the same source line.' } : {}),
        });
      }

      const matched = matchFields(sourceText);
      if (matched.fields.length > 0) pageHasMaintenanceFinding = true;
      for (const field of matched.fields) {
        const reasons: string[] = [];
        if (ambiguousTrainContext) reasons.push('Multiple train IDs appear in the same source line, so the value cannot be assigned safely.');
        else if (!activeTrainId) reasons.push('No train ID is available in the current record section.');
        if (field.needsReviewReason) reasons.push(field.needsReviewReason);
        findings.push({
          fileName: pdf.fileName,
          pageNumber: page.pageNumber,
          sourceText,
          trainId: ambiguousTrainContext ? null : activeTrainId,
          field: field.field,
          value: field.value,
          extractionStatus: reasons.length > 0 ? 'NEEDS_REVIEW' : 'EXTRACTED',
          verificationStatus: 'UNVERIFIED',
          ...(reasons.length > 0 ? { reviewReason: reasons.join(' ') } : {}),
        });
      }

      const textWithoutTrainReference = sourceText
        .replace(/\bT-\d+\b/gi, '')
        .replace(/\btrain(?:\s+set)?\s*(?:id)?\s*[:#=-]?\s*/gi, '')
        .trim();
      if (matched.fields.length === 0 && (matched.malformedFieldMention || MAINTENANCE_RELEVANCE_PATTERN.test(textWithoutTrainReference))) {
        unrecognizedText.push({
          fileName: pdf.fileName,
          pageNumber: page.pageNumber,
          sourceText,
          extractionStatus: 'UNRECOGNIZED_UNSUPPORTED',
          reason: matched.malformedFieldMention
            ? 'A possible maintenance field was mentioned, but its value did not match a supported explicit pattern.'
            : 'This source text was not converted into a maintenance finding because it does not match a supported explicit pattern.',
        });
      }

      if (uniqueTrainIds.length === 0) {
        if (matched.fields.length > 0 || matched.malformedFieldMention) {
          activeRecordLines += 1;
        } else {
          // Unlabeled prose or unrelated content ends the record; never carry a train ID across it.
          activeTrainId = null;
          activeRecordLines = 0;
        }
      }
    }
    if (!pageHasMaintenanceFinding) pagesWithoutMaintenanceFindings.push(page.pageNumber);
  }

  const scalarFields = new Set<MatchedField['field']>(['mileage', 'cleaningStatus', 'operationalReadiness']);
  const valuesByTrainAndField = new Map<string, Set<string>>();
  for (const finding of findings) {
    if (!finding.trainId || !scalarFields.has(finding.field as MatchedField['field'])) continue;
    const field = finding.field as MatchedField['field'];
    const key = `${finding.trainId.toUpperCase()}\u0000${field}`;
    const values = valuesByTrainAndField.get(key) ?? new Set<string>();
    values.add(normalizedConflictValue(field, finding.value));
    valuesByTrainAndField.set(key, values);
  }
  for (const finding of findings) {
    if (!finding.trainId || !scalarFields.has(finding.field as MatchedField['field'])) continue;
    const field = finding.field as MatchedField['field'];
    const values = valuesByTrainAndField.get(`${finding.trainId.toUpperCase()}\u0000${field}`);
    if (values && values.size > 1) {
      finding.extractionStatus = 'NEEDS_REVIEW';
      finding.reviewReason = [finding.reviewReason, `Conflicting ${field} values were found for ${finding.trainId}; no value was selected.`].filter(Boolean).join(' ');
    }
  }

  return { findings, unrecognizedText, pagesWithoutMaintenanceFindings };
}
