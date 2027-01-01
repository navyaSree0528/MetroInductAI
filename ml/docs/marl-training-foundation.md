# Cooperative MARL Training Foundation

## Algorithm decision

The recommended first trainable approach is **MAPPO with a centralized critic during training and separate decentralized actors at execution**. Service and Fleet share the simulator outcome and reward, and their choices are coupled: the Service request changes the Fleet problem, while the final allocation affects service coverage. A centralized critic can evaluate that joint state/action context while keeping the two actor responsibilities separate. Independent PPO (IPPO) is a useful comparison baseline because it is simpler, but it does not explicitly use centralized joint information and may be less stable under the sequential, coupled decisions here. This is a research choice, not an established operational result.

The proposed heterogeneous action heads are:

- Service: three categorical actions (`KEEP_REQUIREMENT`, `REQUEST_ONE_FEWER`, `REQUEST_ONE_MORE`). The existing environment clamps resulting deployment requests. A centralized critic receives the shared period state and the Service decision.
- Fleet: a categorical distribution over the full observed candidate list plus STOP, masked to the **current legal candidate set**. Candidate IDs are represented by fixed stable hash buckets as context; the environment-generated legal mask remains authoritative, so an ineligible candidate cannot be selected. Deployment and standby are sequential phases.
- Shared critic: centralized training input can include period index, compatible demand and requirement, fleet counts, selection phase, request totals and prior-period summary. The exact normalization and handling of unavailable fields must be versioned with the training configuration.

Hard eligibility stays in the TypeScript environment and its existing `evaluateTrainEligibility` path. PPO clipping, a learned value estimate, or reward weights must never relax it. The reward weights are explicitly supplied and validated by the same TypeScript reward calculation used by Task 14.

## Simulator connection

`src/services/marlTrainingBridge.ts` is a JSON-lines process wrapper around `DeterministicMarlSimulationEnvironment`. Python's `TypeScriptMarlEnvironmentClient` sends RESET/STEP commands to that process. It returns the Task 14 observations, completed-step records and reward components. Python owns episode collection and future learning, but does not implement demand generation, eligibility, transitions, allocation masks or reward calculations. A process crash, invalid action, malformed response or timeout is an error; there is no Python fallback simulator.

Launch the bridge only from the project root with the local TypeScript runner available:

```powershell
node --import tsx src/services/marlTrainingBridge.ts
```

Each input and output is one JSON object per line. The process is offline and must receive only an explicit `SYNTHETIC_DEMO` or `OFFLINE_FIXTURE` snapshot. Never pass an operational Firebase snapshot. The bridge currently offers reset and step, not an HTTP endpoint, so it cannot be invoked by the application or FastAPI inadvertently.

## Python MAPPO implementation

- `metroinduct_ml.marl.bridge`: correlated, bounded-lifetime JSON-lines client.
- `metroinduct_ml.marl.episode`: typed Service/Fleet policy protocols and a bounded 24-period trajectory collector. It validates run/period identity, Service action names and every Fleet action against the legal mask.
- `metroinduct_ml.marl.configuration`: explicit MAPPO metadata, seed schedule, scenario schedule, PPO hyperparameters and caller-provided reward weights. No hidden experiment defaults are supplied.
- `metroinduct_ml.marl.checkpoints`: atomic, versioned JSON policy-state checkpoints with SHA-256 verification and no silent overwrite.
- `metroinduct_ml.marl.mappo`: separate Service/Fleet actors, a centralized critic, masked categorical Fleet actions, GAE, clipped PPO objectives, entropy regularization, gradient clipping, minibatch updates, and checkpoint-compatible deterministic inference.

Observation and policy contracts are `marl-observation-v3`, `mappo-ctde-v4`, and `mappo-policy-v4`; the TypeScript environment contract is `1.3.0`, reward contract is `marl-reward-v2`, and credit-assignment contract is `marl-credit-v1`. Service actor inputs retain demand measure, source/provenance, quality and compatibility separately, add explicit numeric missing/invalid indicators, period features, capacity assumptions and fleet summary counts. Fleet candidates cover the full fleet snapshot; the TypeScript eligibility-derived legal IDs remain the only selectable actions, and STOP remains legal. Candidate encoding retains stable ID/type buckets, nullable mileage validity, operational and maintenance fields, current assignments, selected/eligible state, active restrictions and eligibility reason codes.

The centralized critic receives the encoded Service context plus sequential Fleet request/phase context and permutation-invariant mean/max summaries over the candidate snapshot. It has separate Service and Fleet value heads over the shared encoded state. Values are sampled before each corresponding action: Service values estimate period-level Service returns; Fleet values estimate the sequential Fleet decision sub-trajectory within that operating-period allocation. Numeric normalization is fixed and deterministic (bounded demand/count/rate transforms); it is not fitted on train, validation or evaluation data. Unknown and malformed values remain distinguishable or are rejected where an explicit simulator count is required. Schema, architecture, normalization, policy, reward and credit-assignment versions are stored in new checkpoints. Older contracts are refused with an incompatibility message and existing checkpoint files are left unchanged.

Install optional learning dependencies in the ML environment with `pip install -e ".[marl,dev]"`. PyTorch is not a default backend dependency. Launch reproducible offline runs with:

```powershell
cd ml
.\.venv\Scripts\Activate.ps1
python scripts/train_mappo.py --config <run-config.json> --episode-template <offline-reset-input.json> --output experiments/marl
```

The CLI requires an explicit scenario schedule, seed, reward weights and all MAPPO hyperparameters. It refuses to overwrite an existing run directory and writes configuration, per-episode metrics and checkpoints. The environment input must carry `SYNTHETIC_DEMO` or `OFFLINE_FIXTURE` provenance.

## Reproducibility and limitations

Persist the environment version, episode inputs, seed, scenario, reward weights, algorithm parameters, policy-state version and source revision with each future run. Seeds increment deterministically by episode; scenario selection is an explicit round-robin schedule. Existing Task 14 currently records the seed but uses no random draws.

The current synthetic demand and fleet, static 24-hour fleet conditions, and fixed demo calendar do not support claims about operational validity. The one-episode smoke run only verifies gradient updates and bridge operation; it is not sufficient training or an evaluation against IPPO/deterministic policies. Add transition rules only with project-approved data and documented assumptions. Station-entry XGBoost forecasts remain incompatible with train-load demand and are not used here.

## Reward contract v2

The previous contract computed `serviceReward` from demand coverage, deployment-shortage avoidance and period stability; `fleetReward` from deployment/standby fulfillment, selected eligibility warnings and lower-mileage preference. `sharedReward` used demand coverage, deployment fulfillment, standby fulfillment and `scheduleFeasibility = 1`. That last component was constant because the simulator structurally rejects illegal and duplicate assignments. It is removed because it could not distinguish policy decisions.

All component scores are bounded in `[0, 1]` or are `null` when the simulator cannot measure them. For requested deployment `q_d`, actual deployment `a_d`, and shortage `s_d`, `D = 1` when `q_d = 0`, otherwise `D = 1 - min(1, s_d / q_d)`. Standby adequacy `B` uses the same form with standby counts. This train-count fulfillment is distinct from passenger coverage `C`, which is the simulator's compatible train-load-window coverage. Station-entry measures remain unscored as passenger coverage. Request efficiency is `E = 1 - min(1, max(0, requestedDeployment - baselineRequiredDeployment) / max(1, baselineRequiredDeployment))`: asking for less than baseline is not rewarded by this term; unmet service remains visible through coverage and shortage. Stability is `P = 1 - min(1, abs(currentRequest - previousRequest) / maximumDeploymentRequest)` and is unavailable in the first period.

Fleet warning avoidance is `W = 1 - min(1, selectedTrainWithEligibilityWarnings / selectedTrainCount)` when trains are selected. The count comes from existing eligibility warnings. Hard maintenance and eligibility restrictions remain enforced by the environment and are not traded against reward. Lower-mileage preference is the existing bounded comparison of mean selected mileage with the maximum mileage among eligible candidates, unavailable when either sample is empty. No utilization-maximization reward is added: fulfillment is capped at the request, and request efficiency discourages unnecessary Service requests instead of rewarding empty fleet consumption.

Each role score and shared score is a weighted mean over available components. Null components are omitted and the remaining weights are renormalized for that period. `weightedContributions` and `effectiveWeights` are emitted alongside raw values. Every group must have finite, non-negative weights that sum to one before availability renormalization. Configurations declare `version: "marl-reward-v2"`; run metadata and checkpoints preserve the reward version.

The explicit calibration example used by current regression fixtures is:

```json
{
  "version": "marl-reward-v2",
  "service": {"demandCoverage": 0.35, "deploymentShortageAvoidance": 0.25, "standbyShortageAvoidance": 0.10, "requestEfficiency": 0.20, "periodToPeriodStability": 0.10},
  "fleet": {"deploymentFulfillment": 0.40, "standbyFulfillment": 0.20, "eligibilityWarningAvoidance": 0.20, "lowerMileageSelectionPreference": 0.20},
  "shared": {"demandCoverage": 0.30, "deploymentFulfillment": 0.20, "standbyFulfillment": 0.10, "requestEfficiency": 0.15, "eligibilityWarningAvoidance": 0.15, "lowerMileageSelectionPreference": 0.10}
}
```

These are research configuration weights, not railway operating standards or validated priorities. Separate Service and Fleet scores are retained as role-specific diagnostics. MAPPO remains cooperative: both actor updates and the centralized critic use the shared reward and return, so actors optimize the same coordinated objective; the role scores are logged for analysis, not separately optimized. Eligibility violations and allocation conflicts are prevented by hard simulator validation rather than rewarded, since they are not valid actions/outcomes in this environment. The weights are not policy-tuned and this change makes no improvement claim.

## Credit assignment contract v1

### Previous mechanism and limitation

Previously, the same shared period reward/advantage was attached to the Service decision and every Fleet decision in that period. This is an indistinguishable signal for Fleet choices even when different selected trains have different effects, and it mixes responsibilities. The environment still applies hard legal-action masks and rejects any illegal selection; learning signals do not relax those checks.

### Role-specific return signals

For shared reward `R_s`, Service diagnostic reward `R_service`, and Fleet diagnostic reward `R_fleet`, configuration specifies `alpha_s` and `alpha_f` in `[0,1]`:

`r_service = alpha_s * R_s + (1 - alpha_s) * R_service`

`r_fleet_period = alpha_f * R_s + (1 - alpha_f) * R_fleet`

Service receives one period-level reward. Fleet's period reward is divided evenly across its sequential decisions (including STOP decisions): `r_fleet_base = r_fleet_period / max(1, decision_count)`. Thus the marginal terms redistribute credit; they do not add or count the period outcome again.

### Leave-one-selection-out marginal differences

For each actually selected train `i`, the TypeScript simulator recalculates the same existing reward components after omitting only that train from its selected deployment or standby list, holding the original fleet snapshot, request, baseline and other selections fixed. Let `R_s(-i)` and `R_fleet(-i)` be those scores. It logs `Delta_s_i = R_s(full) - R_s(-i)` and `Delta_f_i = R_fleet(full) - R_fleet(-i)`. These are model-based marginal differences under the current reward formula, not counterfactual replanning and not evidence that a replacement train would have been selected.

For the Fleet role blend, the logged combined marginal is `Delta_role_i = alpha_f * Delta_s_i + (1 - alpha_f) * Delta_fleet_i`. The Fleet actor uses centered combined contributions over selected trains in the period: `c_i = Delta_role_i - mean_j(Delta_role_j)`. Its decision reward is `r_i = r_fleet_base + beta * c_i`, where `beta` is configured in `[0, 0.25]`. Centering makes the sum of `c_i` over selected train actions zero, so the marginal term redistributes the period's shared/Fleet signal instead of adding a second total reward. STOP and non-selected actions have no selection attribution; they keep only the shared/Fleet period base reward. A period with no selected train has no marginal terms.

Service and Fleet GAE are calculated separately using their respective centralized critic heads. Service GAE spans the 24 sequential operating periods and bootstraps zero at the terminal episode boundary. Fleet GAE spans the ordered Fleet decisions within one completed period, then terminates at that period boundary; the period return is already shared across those decisions, so it is not propagated again across periods through Fleet GAE. Actor advantages are normalized separately by role after GAE so the Service and Fleet signals do not erase one another's scale/direction. The PPO clipped objective and masked categorical action distributions remain unchanged.

Training summaries and learned evaluation period records expose Service learning reward, Fleet decision reward, raw marginal differences, centered contributions and phase/train identity. Checkpoints validate `credit_assignment_version: "marl-credit-v1"` and the versioned two-head critic contract. This is a learning-signal change only. No final policy was retrained or evaluated here, no reward weights were calibrated against operational data, and no performance improvement is claimed. The leave-one-selection-out calculation does not simulate substitutions, cascading schedule effects, or real-world service outcomes.

## Verification

The Python tests start the TypeScript bridge, collect full episodes, verify masked actions, GAE, parameter updates, deterministic repeated training and checkpoint loading. A one-episode smoke run using the application's 12-train `INITIAL_DEMO_FLEET` (synthetic demo provenance) is stored locally under ignored `ml/experiments/marl_task16b_demo_smoke/`. It confirms pipeline execution and parameter updates only; its metrics are not operationally validated.
