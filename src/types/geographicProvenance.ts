/** Geographic and transport-system identity carried by RailSync datasets and model outputs. */
export type RailwaySystem =
  | 'HYDERABAD_MMTS'
  | 'HMRL'
  | 'BMRCL'
  | 'MTA_NYC_SUBWAY'
  | 'SYNTHETIC_SCENARIO'
  | 'UNKNOWN';

export type GeographicRegion = 'HYDERABAD' | 'BENGALURU' | 'NEW_YORK' | 'MULTI_REGION' | 'UNKNOWN';
export type DatasetOrigin = 'OBSERVED' | 'HISTORICAL_DOCUMENT' | 'SYNTHETIC' | 'IMPORTED' | 'MODEL_OUTPUT' | 'UNKNOWN';
export type VerificationLevel = 'VERIFIED' | 'UNVERIFIED' | 'NOT_APPLICABLE';
export type DataUseScope = 'MMTS_RESEARCH' | 'MMTS_OPERATIONAL' | 'HMRL_NETWORK_ONLY' | 'EXTERNAL_RESEARCH' | 'DEMONSTRATION_ONLY' | 'TEST_ONLY';

export interface GeographicProvenance {
  datasetId: string;
  geography: GeographicRegion;
  transportSystem: RailwaySystem;
  origin: DatasetOrigin;
  verification: VerificationLevel;
  useScope: DataUseScope;
  sourceReference: string | null;
  sourceSha256: string | null;
}

export type ProvenanceIssueCode =
  | 'DATASET_ID_MISSING'
  | 'SYSTEM_GEOGRAPHY_MISMATCH'
  | 'SOURCE_HASH_INVALID'
  | 'MMTS_SYSTEM_REQUIRED'
  | 'MMTS_GEOGRAPHY_REQUIRED'
  | 'MMTS_OPERATIONAL_VERIFICATION_REQUIRED'
  | 'NON_MMTS_SCOPE_BLOCKED'
  | 'SYNTHETIC_OUTSIDE_DEMO_SCOPE';

export interface ProvenanceValidationResult {
  valid: boolean;
  issues: Array<{ code: ProvenanceIssueCode; message: string }>;
}

const expectedGeography: Partial<Record<RailwaySystem, GeographicRegion>> = {
  HYDERABAD_MMTS: 'HYDERABAD',
  HMRL: 'HYDERABAD',
  BMRCL: 'BENGALURU',
  MTA_NYC_SUBWAY: 'NEW_YORK',
};

export function validateGeographicProvenance(value: GeographicProvenance): ProvenanceValidationResult {
  const issues: ProvenanceValidationResult['issues'] = [];
  if (!value.datasetId.trim()) issues.push({ code: 'DATASET_ID_MISSING', message: 'A stable dataset or artifact identity is required.' });
  const expected = expectedGeography[value.transportSystem];
  if (expected && expected !== value.geography) {
    issues.push({ code: 'SYSTEM_GEOGRAPHY_MISMATCH', message: `${value.transportSystem} must be identified with ${expected} geography.` });
  }
  if (value.sourceSha256 !== null && !/^[a-f0-9]{64}$/i.test(value.sourceSha256)) {
    issues.push({ code: 'SOURCE_HASH_INVALID', message: 'Source SHA-256 must contain exactly 64 hexadecimal characters.' });
  }
  if (value.origin === 'SYNTHETIC' && value.useScope !== 'DEMONSTRATION_ONLY' && value.useScope !== 'TEST_ONLY') {
    issues.push({ code: 'SYNTHETIC_OUTSIDE_DEMO_SCOPE', message: 'Synthetic data is restricted to demonstration or test scope.' });
  }
  return { valid: issues.length === 0, issues };
}

/** MMTS identity is a necessary boundary; it does not by itself establish source authenticity. */
export function validateMmtsScope(value: GeographicProvenance, operational = false): ProvenanceValidationResult {
  const result = validateGeographicProvenance(value);
  const issues = [...result.issues];
  if (value.transportSystem !== 'HYDERABAD_MMTS') {
    issues.push({ code: 'MMTS_SYSTEM_REQUIRED', message: 'This workflow accepts Hyderabad MMTS records only; HMRL, BMRCL, MTA and unknown systems are excluded.' });
  }
  if (value.geography !== 'HYDERABAD') {
    issues.push({ code: 'MMTS_GEOGRAPHY_REQUIRED', message: 'Hyderabad geography is required for an MMTS workflow.' });
  }
  if (value.useScope !== 'MMTS_RESEARCH' && !(operational && value.useScope === 'MMTS_OPERATIONAL')) {
    issues.push({ code: 'NON_MMTS_SCOPE_BLOCKED', message: 'The declared use scope is not authorized for this MMTS workflow.' });
  }
  if (operational && (value.origin !== 'OBSERVED' || value.verification !== 'VERIFIED')) {
    issues.push({ code: 'MMTS_OPERATIONAL_VERIFICATION_REQUIRED', message: 'Operational use requires independently verified observed MMTS data.' });
  }
  return { valid: issues.length === 0, issues };
}
