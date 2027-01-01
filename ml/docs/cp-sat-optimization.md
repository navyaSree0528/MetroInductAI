# CP-SAT simulated allocation comparison

## Boundary and status

The optional CP-SAT engine is an independent simulated allocator exposed at `POST /api/v1/optimization/cp-sat/allocate`. The active application planner remains the TypeScript deterministic allocator. Selecting “CP-SAT comparison” in Fleet & Allocation runs a second proposal for the same current planning and fleet snapshot; it does not replace, save, approve, or dispatch the active schedule.

The backend consumes deployment and standby eligibility booleans already calculated by the TypeScript `trainEligibility` service. It does not reconstruct maintenance, certificate, availability, mileage-limit, cleaning, restriction, or schedule-conflict rules. A train with a false role-specific eligibility flag is fixed to zero for that role. Each train can receive at most one role.

## Inputs and compatible demand

Requests carry the planning run, snapshot and fleet-content references; depot and half-open operating-period bounds; source, target, units, provenance, source verification, quality and compatibility; demand and effective capacity; deployment and standby requirements; train IDs, mileage and eligibility flags; and bounded solver settings.

Only `PASSENGERS_PER_TRAIN_LOAD_WINDOW` with units “passengers per train-load window,” explicit compatible status, and `VALID` or `NOT_APPLICABLE` quality is accepted. Station entries, route entries, unverified/unknown quality, or missing provenance fail before model construction. The deployment requirement must equal `ceil(demand / effective_capacity)` from the existing planning contract. Synthetic demo input remains labelled `SYNTHETIC`; it is not operational demand.

No verified operational cost, route-specific train compatibility, platform/track assignment, turnback, headway, crew, or depot occupancy constraints are available in this contract. The optimizer does not invent them. `DepotConfig.totalCapacity` describes depot fleet capacity, but the project does not establish that it is a simultaneous service-assignment cap; it is not used as one.

## Formulation

For each train `i`, binary variables `d_i` and `s_i` represent deployment and standby. `u_i` is implicit as `1 - d_i - s_i`.

Hard constraints:

- `d_i + s_i <= 1`.
- `d_i = 0` when the supplied deployment eligibility result is false.
- `s_i = 0` when the supplied standby eligibility result is false.
- `sum(d_i) + deployment_shortage = requested_deployment`.
- `sum(s_i) + standby_shortage = requested_standby`.
- Covered demand is `min(demand, effective_capacity * sum(d_i))`; unmet demand is the difference.

The solver performs sequential optimization rather than applying unsupported financial or operational weights: minimize passenger demand shortfall; fix that optimum; minimize deployment shortage; fix it; minimize standby shortage; fix it; then minimize deployment mileage rank and standby mileage rank separately. Candidate rank is mileage ascending with train ID as the stable tie-break. This is a transparent project preference, not an official railway objective. The result reports `OPTIMAL` only if every stage is proven optimal; a time-limited incumbent is `FEASIBLE`. `INFEASIBLE`, `MODEL_INVALID`, and `UNKNOWN` are represented distinctly. Shortage variables preserve requirements and report unmet allocations instead of relaxing them.

## Reproducibility and evaluation

`ml[optimization]` declares OR-Tools. The API currently fixes one search worker and defaults to seed 42 with a five-second limit; both seed and limit are included in the request/result. Single-worker solving improves repeatability for identical inputs, but OR-Tools version/platform differences may still affect timing and tie resolution.

The Fleet & Allocation workspace compares deployment count, deployment shortage, standby count, standby shortage, and unmet demand against the deterministic result on the exact same current coordinator snapshot. This is a single-snapshot comparison, not a multi-scenario evaluation study. No claim of CP-SAT improvement is made. A broader report should run fixed normal/high/low/reduced-fleet/maintenance/capacity cases through both engines using a shared test harness before performance claims.

## Limitations

- The backend trusts role-specific eligibility evidence supplied by the frontend; the snapshot reference is content identity, not authoritative server freshness.
- The endpoint is a local simulation interface, not an authenticated operational allocation service. It does not persist results.
- There is no independently verified passenger data. Current compatible inputs are synthetic planning scenarios; Hyderabad XGBoost station-entry forecasts remain incompatible.
- The model uses the project's existing effective capacity and train-count requirement. It does not create route/direction or passenger-to-train conversions.
- The deterministic allocator remains the fallback and active schedule source.
