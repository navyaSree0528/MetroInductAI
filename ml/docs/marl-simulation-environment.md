# Deterministic MARL Simulation Environment (v1)

## Scope

`src/services/marlSimulationEnvironment.ts` implements the offline deterministic environment and does not itself implement a learning algorithm, Firebase access, or production inference. Task 16B adds a Python MAPPO training adapter that drives this exact TypeScript simulator through a local JSON-lines bridge. See `ml/docs/marl-training-foundation.md`.

The environment consumes an explicit `SYNTHETIC_DEMO` or `OFFLINE_FIXTURE` fleet snapshot. The source label is an input assertion; callers must not pass a live Firebase subscription or operational records. With `SYNTHETIC_DEMO`, every record must have `dataProvenance: 'SYNTHETIC_DEMO'`.

## Episode and state

- Reset accepts a scenario, offline fleet snapshot, depot configuration, a one-hour period on the existing Asia/Kolkata demo calendar, and an unsigned 32-bit seed.
- One episode has 24 consecutive hourly steps starting at the supplied period. Periods wrap to the next operating date after 23:00.
- The environment records its version, deterministic simulation ID, seed, scenario, exact fleet-content reference, current demand candidate and provenance, baseline requirement, eligibility results, current request and selections, previous-period assignment, and completed results.
- The current generator is deterministic. The seed is recorded for run identity and future extensions; no random draws occur (`randomnessUsed: false`).
- Fleet condition does not change between periods. The environment does not increase mileage or simulate breakdowns, cleaning, maintenance progression, or availability transitions. Those transition rules need documented simulator parameters before they can represent more than a static-snapshot experiment.

## Interaction

1. `reset()` returns a `ServiceAgentObservation` under environment contract `1.2.0`. It contains the compatible synthetic demand candidate, existing calculated requirement, eligible deployment and standby counts, bounded fleet/readiness summaries, capacity assumptions, depot request bound, and previous assignment summary. It contains no train IDs.
2. Send `SERVICE` with `KEEP_REQUIREMENT`, `REQUEST_ONE_FEWER`, or `REQUEST_ONE_MORE`. The baseline requirement continues to come from `runServicePlanningAgent` and `calculateDemandTrainRequirement`. The action adjusts only the requested count by at most one; the request is clamped to `[0, depot.totalCapacity]` and records whether clamping occurred. The configured standby target is retained.
3. `observeFleetAgent()` returns the current selection phase and request, complete candidate snapshot with explicit data-validity fields, eligibility evidence, selected IDs, and `legalTrainIds` as the authoritative action mask. Ineligible candidates may be visible as context but cannot be selected.
4. Send a `FLEET_SELECT` action for one legal ID at a time. Send `trainId: null` to stop early. The environment transitions from deployment to standby after the request is filled or stopped. A train cannot be selected twice.
5. After standby is filled or stopped, the step result reports the Service baseline, action request, actual assignments, both train-count shortages, demand shortfall and coverage when compatible, maintenance and unassigned IDs, and a deterministic allocator baseline for the same period.
6. The environment advances to the next hour and terminates after 24 completed steps. Calling `step()` after termination fails until `reset()`.

## Deterministic policy adapters (Task 15)

`src/services/simulationServiceAgent.ts` and `src/services/simulationFleetAgent.ts` provide independent policy interfaces with deterministic implementations. They are decision policies over the existing observations, not learned agents.

- The Service policy first validates compatible train-load-window demand and the existing requirement evidence. It normally retains the demand requirement. If the previous compatible period had unmet demand despite fulfilling its request and another eligible candidate exists, it can request one more; if a previous over-request covered demand, it can request one fewer. The environment still applies its action bound and retains the configured standby target.
- The Fleet policy validates the Service/Fleet message references and action-mask evidence. It selects one legal train at a time in mileage-then-ID order, completes deployment before standby, and emits an explicit stop when no legal candidate remains. It does not evaluate eligibility itself; it consumes the environment mask built with the existing evaluator.
- `src/services/simulationAgentOrchestrator.ts` performs one period: Service decision, environment Service step, repeated Fleet observations and actions until the period completes, then reward calculation and evidence collection. It bounds the number of Fleet actions and validates reward weights before stepping.

The orchestrator is a simulation utility and is not called from the React application or the live planning coordinator. The existing deterministic allocator remains the application baseline and is not modified. Task 15's deterministic policy adapters remain available as baselines.

Fleet candidate masks and validation reuse `runFleetAgent`, `runFleetFeasibilityAgent`, and their underlying `evaluateTrainEligibility` logic. The scheduler is not replaced: `executeInductionPlanning` is run as a side-by-side deterministic baseline, and its output is reported separately from policy-selected IDs.

## Demand semantics

The available TypeScript synthetic scenario is explicitly marked `SYNTHETIC` and `PASSENGERS_PER_TRAIN_LOAD_WINDOW`, with one-hour windows. Its quantity is generated directly as an illustrative scenario input; it is not measured ridership, station entries, onboard occupancy, or a conversion from station data.

Demand shortfall and coverage are calculated only when the candidate is explicitly compatible with the train-load-window measure and its quality state is usable. Incompatible station or route entry data produces `null` demand metrics. Train-count shortage remains a separate field in all cases.

## Reward foundation

`calculateSimulationReward()` returns normalized component values for:

- Service: demand coverage, deployment-shortage avoidance, and period-to-period requested-count stability.
- Fleet: deployment fulfillment, standby fulfillment, avoidance of existing eligibility warnings, and lower-mileage selection preference among eligible candidates.
- Shared: demand coverage, deployment fulfillment, standby fulfillment, and schedule feasibility.

Reward weights are required caller configuration. Each agent/shared weight group must be finite, non-negative, and sum to one. There are no default weights because the project has not agreed on trade-offs. If a positively weighted component is unavailable—for example, demand coverage for an incompatible measure—the corresponding weighted reward is `null`. Invalid Fleet actions fail before assignments change; hard eligibility is never traded against reward.

The warning component counts only warnings emitted by the existing eligibility evaluator. It is not a maintenance failure probability. The mileage component is a normalized preference over current mileage values; it does not model mileage accumulation or claim maintenance-risk prediction. Schedule feasibility is one for an accepted, validated environment step. This environment does not produce real operational or safety performance scores.

## Limits and next integration points

- Current demand and the 12-train demo fleet are synthetic/unverified. This environment can test interfaces, reproducibility, constraints, and episode progression; it cannot establish operational performance or credible generalization.
- No transition model exists for how a train returns from service, accumulates mileage, fails, becomes dirty, or enters maintenance. Conditions therefore remain unchanged throughout the episode.
- Current input validation binds the episode to the existing demo operating calendar. Other railway calendars and DST behavior need a separate approved calendar adapter.
- XGBoost station/route passenger-entry forecasts remain non-plannable until a validated conversion to train-load-window demand exists.
- The React application and `runPlanningCoordinator()` do not call this environment. A future policy adapter must version its proposal contract and pass all output through the coordinator and existing eligibility validation. Deterministic planning remains the current application behavior.
- MAPPO training runs offline through the Python bridge. It does not integrate a learned policy into React or the live planning coordinator. A smoke run is not operational validation.

## Verification

Focused tests:

```powershell
npx tsx --test src/services/marlSimulationEnvironment.test.ts src/services/planningAgents.test.ts src/services/aiInductionEngine.test.ts
```

