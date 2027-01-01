# Task 5 — MAPPO training and paired allocation evaluation

## Scope and architecture

This is an offline research experiment. The existing TypeScript environment remains the authoritative simulator, and the existing deterministic allocator remains active in the application. The simulation has two decision roles: the Service actor adjusts the baseline deployment request by at most one train; the Fleet actor sequentially selects deployment and then standby trains using the simulator's legal-action mask. Separate actors use a centralized critic with Service and Fleet value heads. No depot, maintenance, demand-conversion, or scheduling agent was added because the current environment does not define independent actions for those roles.

Observation encoders and policy dimensions remain the versioned `marl-observation-v3` and `mappo-policy-v4` contracts. Fleet actor logits include observed candidates and STOP; illegal candidates are masked to the lowest representable logit. The simulator independently rejects an illegal or duplicate assignment. The learned policy is not connected to application planning or persistence.

Reward and credit assignment remain `marl-reward-v2` and `marl-credit-v1`, documented in `marl-training-foundation.md`. Service and Fleet receive separate GAE streams and the centralized critic's role-specific value heads. The training update now records approximate KL, PPO clip fraction, value prediction MAE, per-head explained variance, and mean pre-clipping gradient norm in addition to actor/critic losses, entropy, advantages, and parameter delta.

## Synthetic scenario profiles

`marl/scenarios.py` provides fixed, reproducible fixture transformations. They require records labelled `SYNTHETIC_DEMO`; non-synthetic data cannot be altered into a stress profile.

| Profile | Transformation |
|---|---|
| `FULL_FLEET` | Copy the supplied fixture unchanged. This is also the only supported profile for an `OFFLINE_FIXTURE`. |
| `REDUCED_FLEET` | Keep the first `ceil(n/2)` records ordered by train ID. |
| `MAINTENANCE_STRESS` | Mark every fourth train by ID as under maintenance. |
| `HIGH_MAINTENANCE_STRESS` | Mark every second train by ID as under maintenance. |

These are stress-test constructions, not observed MMTS or railway operating distributions. The only demand scenarios supported by the environment remain `BASELINE` and `SURGE`. No depot-capacity stress case was added: `DepotConfig.totalCapacity` is used by current planning as a request bound and its physical simultaneous-capacity meaning is not established. Train conditions remain static during each 24-hour episode; no return-to-service, mileage progression, breakdown, or maintenance-completion model exists.

## Training runs

Three independent policy initialization seeds were trained for 12 episodes each (36 training episodes total). Each run cycles the two existing demand scenarios and the three training fleet profiles: full fleet, reduced fleet, and maintenance stress. The high-maintenance profile is withheld from policy updates. For checkpoint selection, each episode is evaluated deterministically on a fixed `SURGE` plus `MAINTENANCE_STRESS` validation case; the checkpoint with the highest mean validation shared reward is selected. The separate held-out evaluation uses `HIGH_MAINTENANCE_STRESS`; its outcome is not used for checkpoint selection.

| Hyperparameter | Value |
|---|---:|
| Learning rate | 0.0003 |
| Discount factor | 0.99 |
| GAE lambda | 0.95 |
| PPO clip ratio | 0.2 |
| Entropy coefficient | 0.01 |
| Value-loss coefficient | 0.5 |
| Max gradient norm | 0.5 |
| Update epochs | 1 |
| Minibatch size | 16 |

Reward configuration and all policy/environment/reward versions are persisted per run. Checkpoints are immutable and episode-versioned. The best validation episode was episode 1 for all three runs; the validation metric did not improve in later episodes. The final evaluation therefore used the validation-selected episode 1 checkpoint for each seed, not the final episode and not a test-selected checkpoint.

| Policy initialization seed | Mean training shared reward | Episode 1 | Episode 12 | Mean approximate KL | Mean clip fraction | Validation shared reward |
|---:|---:|---:|---:|---:|---:|---:|
| 41001 | 0.6347 | 0.5845 | 0.6121 | 0.000272 | 0.0000 | 0.6791 |
| 42001 | 0.6077 | 0.5964 | 0.6213 | 0.000401 | 0.0000 | 0.6002 |
| 43001 | 0.6061 | 0.5972 | 0.5845 | 0.000249 | 0.0000 | 0.6100 |

Each episode had nonzero parameter updates. Policy entropy declined over the runs; the value head explained-variance results remained mixed (Service head slightly below zero at episode 12; Fleet head 0.159–0.251). This is evidence of optimization activity, not evidence of convergence or reliable generalization. The validation result selecting episode 1 in every seed and zero observed clip fraction are additional reasons to treat the policies as experimental.

Each run's approximate local elapsed time from run-directory creation through metrics persistence was 74.546 s, 78.535 s, and 74.415 s, respectively. The experiment manifests record Python 3.13.0, NumPy 2.5.5, PyTorch 2.16.0, and OR-Tools 9.15.6755. Duration is an OS filesystem-timestamp estimate rather than a trainer-instrumented wall timer. All recorded episodes were `MONITORED` with no current diagnostic alerts. The checks flag non-finite metrics as fatal and emit diagnostic alerts for approximate KL > 0.1, clip fraction > 0.5, entropy < 0.05, or no parameter update. These are experiment diagnostics only, not policy acceptance thresholds.

## Held-out paired comparison

The versioned evaluation is `experiments/marl_task5_v1/evaluation_v2/`. It contains six cases: `BASELINE` and `SURGE`, each paired with the same fixed high-maintenance synthetic fleet fixture and three simulator seed IDs, each 24 periods. The TypeScript environment uses no random draws; simulator seed IDs are repeatability labels, not independent stochastic environments. Each policy checkpoint is compared on exactly matching inputs. CP-SAT is called with period demand, effective capacity, requirement, and eligibility candidate sets returned by the TypeScript environment. It does not contain a Python reimplementation of eligibility or the simulator.

| Mean across six 24-period cases | Rule allocator | Deterministic agents | CP-SAT | MAPPO |
|---|---:|---:|---:|---:|
| Compatible demand coverage | 53.87% | 53.87% | 53.87% | 43.52% |
| Passenger shortfall per load window | 4477.73 | 4477.73 | 4477.73 | 4567.73 |
| Deployment shortage (train-periods) | 132.50 | 132.50 | 132.50 | 134.50 |
| Standby shortage (train-periods) | 42.00 | 42.00 | 42.00 | 40.83 |
| Deployment utilization | 87.50% | 87.50% | 87.50% | 83.33% |
| Standby utilization | 12.50% | 12.50% | 12.50% | 14.93% |
| Total selected eligible fleet utilization | 100.00% | 100.00% | 100.00% | 98.26% |
| Feasible period rate | 0.00% | 0.00% | 0.00% | 8.33% |
| Eligibility violations | 0 | 0 | 0 | 0 |
| Mean shared reward | 0.5823 | 0.5823 | Not applicable | 0.5302 |
| CP-SAT mean solve time / period | — | — | 0.0127 s | — |

CP-SAT matched the rule allocator's demand and shortage aggregates in this constrained fixture, while proving an optimum in all evaluated periods. MAPPO had lower demand coverage and lower shared reward than deterministic approaches. Its slightly higher feasibility rate does not mean it served more demand; the separate coverage and shortfall values show the opposite. No performance improvement is demonstrated.

The three per-policy-seed evaluation mean coverage deltas versus the rule allocator were 0.0000, -0.2863, and -0.0242. Mean deployment-shortage deltas were 0.0, -15.5, and +21.5 train-periods. These are three policy seeds on a deterministic fixture, not confidence intervals for a stochastic railway environment. Eligibility violation counts were zero for all methods. The stress fixture had an average of only 1.96 eligible deployment and standby candidates per period; all methods still had deployment/standby shortages and 0% feasible periods except MAPPO's 8.33%.

## Checkpoint and artifact locations

New local run files, configuration JSON, training diagnostics, and checkpoint JSON files are under the ignored `ml/experiments/marl_task5_v1/` directory. The selected checkpoint IDs and SHA-256 values are recorded in `evaluation_v2/evaluation_results.json`. The final report, per-case CSVs, per-policy-seed CSV, and SVG charts are generated beside it. Earlier `marl_task17_eval` artifacts were not edited.

## Limits

- All train records and demand scenarios are synthetic demo fixtures; no MMTS passenger observations or operational fleet records were used.
- The test fixture is a deterministic, held-out combination of synthetic demand scenarios and a fixed high-maintenance transformation. Simulator seed repetitions do not create independent operating scenarios.
- The environment has no train lifecycle, stochastic disturbances, depot physical-capacity model, route/headway constraints, or schedule transitions. The current comparison covers existing simulator eligibility and assignment exclusivity only.
- MAPPO remains an offline experimental policy. CP-SAT remains an optional comparison; the deterministic allocator remains the active application planner.
- The evaluation does not establish operational readiness, safety, passenger outcomes, or suitability for actual dispatch.
