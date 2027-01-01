# Depot Management architecture and limitations

## Current architecture

The UI composes the current `DepotConfig`, the depot-scoped `TrainSet[]` snapshot, selected-period `TrainEligibilityResult[]`, the existing fleet maintenance metrics, and the planning summary. `TrainSet.depotId` is the recorded depot-membership field. The deterministic allocator and eligibility evaluator remain the authority for simulated deployment decisions.

`src/types/depotManagement.ts` defines a multi-depot register shape plus inspection, maintenance-event, capacity, provenance, verification, warning, and assignment-proposal contracts. `src/services/depotManagement.ts` is a pure derived-data layer: it validates depot records, derives KPIs and warnings, filters register rows, computes available capacity only from verified physical occupancy, and validates assignment proposals. It does not write data or mutate fleet/depot inputs.

The current app supplies one depot initialized from `DEFAULT_DEPOT`; it does not load a depot registry from Firestore. The component therefore labels this configured depot as synthetic demo data and its status as unknown. Assigned trainset counts come from `TrainSet.depotId`; they are not physical stabling occupancy. Current selected-period eligibility is passed through from the coordinator. Existing maintenance summary metrics remain from `fleetMaintenanceMetrics.ts`; maintenance dates and statuses are shown as fleet fields, not work orders.

## Persistence and authorization boundary

Firestore has `depots/{depotId}`, `depots/{depotId}/trains`, reports, decisions, and simulated schedule/version records. Fleet reads are scoped to a single depot and validated by `validateFleetSnapshot`. Existing fleet writes require Firebase authentication and trusted depot custom claims. No client implementation or rules contract currently exists for a depot registry, cross-depot train transfer, inspection history, or maintenance work orders. The UI does not add collections, change rules, or write MMTS CSV previews. Existing maintenance review/update behavior is unchanged.

Assignment proposals can be checked for known references, duplicate train IDs, depot status, optional selected-period eligibility, and register-count capacity. Results are preview-only (`canPersist: false`). Register-count capacity is not a physical occupancy measurement. A transfer write requires an approved transaction contract, source and target authorization, and a multi-depot snapshot; it remains pending.

## Data provenance

Depot profiles distinguish `VERIFIED_OPERATIONAL`, `USER_ENTERED`, `IMPORTED_UNVERIFIED`, `SYNTHETIC_DEMO`, and `UNKNOWN`. The current configured depot is marked synthetic and unverified. The loaded fleet retains each train's existing provenance/verification fields. Inspection and work-order records also carry provenance and verification. A file declaration cannot independently promote a record to verified.

## Current supported overview

- Total loaded depots and fleet records.
- Selected-period eligible train count from the coordinator's evaluator results.
- Recorded trainset-to-depot register membership.
- Maintenance status and recorded due-date summaries from existing fleet data.
- Overdue inspection and maintenance warnings only when explicit records/timestamps exist.
- Capacity warnings for recorded register count versus configured capacity and for verified physical occupancy. If verified occupancy is absent, available physical capacity is shown as unavailable.
- Search and operational-status filtering for loaded depot records; a detail view shows associated fleet records, status, provenance, current eligibility, and existing maintenance fields.

## Pending operational capabilities

1. A source-backed multi-depot register and role-scoped read/query contract.
2. Approved depot operational status, physical occupancy, facilities/capability fields, and source verification process.
3. Atomic or otherwise safe depot transfer workflow that checks source and target claims, latest snapshots, duplicate membership, train eligibility where service assignment semantics require it, and capacity.
4. Firestore collection/document schemas and security rules for inspections and maintenance work orders, with audited writes and completion/review semantics.
5. Trusted-role provisioning and emulator coverage for any new authorized workflow.
6. Genuine operator data; current demo fleet and depot values are not MMTS operational records.

No real Hyderabad MMTS depot, fleet, occupancy, inspection, or maintenance data is asserted by this module. No production Firebase rules or data were changed.
