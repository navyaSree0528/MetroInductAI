import type { TrainSet } from '../types';

export type FleetDataStatus = 'EMPTY' | 'DEMO' | 'VERIFIED' | 'UNVERIFIED' | 'MIXED';

/**
 * Summarizes the provenance/review state of the fleet currently passed to the
 * planner. Imported or user-provided data is not considered verified by default.
 */
export function getFleetDataStatus(
  fleet: readonly Pick<TrainSet, 'dataProvenance' | 'verificationStatus'>[],
): FleetDataStatus {
  if (fleet.length === 0) return 'EMPTY';

  const demoCount = fleet.filter((train) => train.dataProvenance === 'SYNTHETIC_DEMO').length;
  if (demoCount === fleet.length) return 'DEMO';
  if (demoCount > 0) return 'MIXED';

  const verifiedCount = fleet.filter((train) =>
    train.verificationStatus === 'VERIFIED' &&
    (train.dataProvenance === 'USER_PROVIDED' || train.dataProvenance === 'IMPORTED')
  ).length;
  if (verifiedCount === fleet.length) return 'VERIFIED';
  if (verifiedCount > 0) return 'MIXED';
  return 'UNVERIFIED';
}

export function getFleetDataStatusLabel(status: FleetDataStatus): string {
  switch (status) {
    case 'EMPTY': return 'No fleet records loaded';
    case 'DEMO': return 'Demonstration fleet data (synthetic, unverified)';
    case 'VERIFIED': return 'Fleet records explicitly marked verified';
    case 'MIXED': return 'Mixed demo and/or verification status';
    case 'UNVERIFIED': return 'Fleet records are unverified';
  }
}

export function getFleetDataStatusNotice(status: FleetDataStatus): string {
  switch (status) {
    case 'EMPTY': return 'No fleet records are loaded. No allocation can be treated as operational.';
    case 'DEMO': return 'The current fleet is synthetic demo data. This allocation is illustrative only, not a railway deployment decision.';
    case 'VERIFIED': return 'All loaded records are explicitly marked verified. This prototype does not dispatch trains or approve schedules.';
    case 'MIXED': return 'The current fleet contains mixed or partially reviewed records. This allocation is illustrative only.';
    case 'UNVERIFIED': return 'The current fleet is not verified. This allocation is illustrative only, not a railway deployment decision.';
  }
}
