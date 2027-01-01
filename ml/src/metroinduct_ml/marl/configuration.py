"""Explicit run metadata; no implicit reward weights or training hyperparameters."""

from __future__ import annotations

from dataclasses import asdict, dataclass
import math
from typing import Any, Literal

from metroinduct_ml.marl.scenarios import FLEET_PROFILES, FleetProfile


OBSERVATION_SCHEMA_VERSION = "marl-observation-v3"
POLICY_ARCHITECTURE_VERSION = "mappo-ctde-v4"
OBSERVATION_NORMALIZATION_VERSION = "fixed-domain-normalization-v3"
POLICY_CONTRACT_VERSION = "mappo-policy-v4"
REWARD_FUNCTION_VERSION = "marl-reward-v2"
CREDIT_ASSIGNMENT_VERSION = "marl-credit-v1"


@dataclass(frozen=True)
class MAPPOHyperparameters:
    learning_rate: float
    discount_factor: float
    gae_lambda: float
    clip_ratio: float
    entropy_coefficient: float
    value_loss_coefficient: float
    max_gradient_norm: float
    update_epochs: int
    minibatch_size: int

    def __post_init__(self) -> None:
        if any(not math.isfinite(value) for value in (self.learning_rate, self.discount_factor, self.gae_lambda,
                                                       self.clip_ratio, self.entropy_coefficient,
                                                       self.value_loss_coefficient, self.max_gradient_norm)):
            raise ValueError("All MAPPO hyperparameters must be finite numbers.")
        if not 0 < self.learning_rate:
            raise ValueError("Learning rate must be positive.")
        if not 0 <= self.discount_factor <= 1 or not 0 <= self.gae_lambda <= 1:
            raise ValueError("Discount factor and GAE lambda must be within [0, 1].")
        if not 0 < self.clip_ratio < 1:
            raise ValueError("PPO clip ratio must be within (0, 1).")
        if self.entropy_coefficient < 0 or self.value_loss_coefficient <= 0 or self.max_gradient_norm <= 0:
            raise ValueError("Entropy coefficient must be non-negative; value coefficient and gradient norm must be positive.")
        if (not isinstance(self.update_epochs, int) or not isinstance(self.minibatch_size, int)
                or self.update_epochs <= 0 or self.minibatch_size <= 0):
            raise ValueError("Update epochs and minibatch size must be positive integers.")


@dataclass(frozen=True)
class MarlRunConfiguration:
    run_id: str
    algorithm: Literal["MAPPO"]
    environment_version: str
    base_seed: int
    episode_count: int
    scenarios: tuple[Literal["BASELINE", "SURGE"], ...]
    hyperparameters: MAPPOHyperparameters
    reward_weights: dict[str, Any]
    config_version: str
    fleet_profiles: tuple[FleetProfile, ...] = ("FULL_FLEET",)
    validation_scenarios: tuple[Literal["BASELINE", "SURGE"], ...] = ()
    validation_fleet_profiles: tuple[FleetProfile, ...] = ()
    validation_seed_start: int = 0xF0000000

    def __post_init__(self) -> None:
        if not self.run_id.strip() or not self.environment_version.strip() or not self.config_version.strip():
            raise ValueError("Run ID and version metadata are required.")
        if not 0 <= self.base_seed <= 0xFFFFFFFF:
            raise ValueError("Base seed must be an unsigned 32-bit integer.")
        if not 0 < self.episode_count <= 0x100000000 - self.base_seed:
            raise ValueError("Episode count would generate a seed outside the unsigned 32-bit range.")
        if not self.scenarios:
            raise ValueError("At least one explicit environment scenario is required.")
        if any(scenario not in {"BASELINE", "SURGE"} for scenario in self.scenarios):
            raise ValueError("Scenario schedule contains an unsupported simulator scenario.")
        if not self.fleet_profiles or any(profile not in FLEET_PROFILES for profile in self.fleet_profiles):
            raise ValueError("At least one supported synthetic fleet profile is required.")
        if any(scenario not in {"BASELINE", "SURGE"} for scenario in self.validation_scenarios):
            raise ValueError("Validation schedule contains an unsupported simulator scenario.")
        if any(profile not in FLEET_PROFILES for profile in self.validation_fleet_profiles):
            raise ValueError("Validation schedule contains an unsupported synthetic fleet profile.")
        if bool(self.validation_scenarios) != bool(self.validation_fleet_profiles):
            raise ValueError("Validation scenarios and fleet profiles must both be configured or both be empty.")
        if type(self.validation_seed_start) is not int or not 0 <= self.validation_seed_start <= 0xFFFFFFFF:
            raise ValueError("Validation seed start must be an unsigned 32-bit integer.")
        if len(self.validation_scenarios) * len(self.validation_fleet_profiles) > 0xFFFFFFFF - self.validation_seed_start + 1:
            raise ValueError("Validation case schedule exceeds the unsigned 32-bit seed range.")
        if not isinstance(self.hyperparameters, MAPPOHyperparameters) or not isinstance(self.reward_weights, dict):
            raise ValueError("A complete MAPPO parameter set and explicit reward-weight object are required.")
        if self.reward_weights.get("version") != REWARD_FUNCTION_VERSION:
            raise ValueError(f"Reward weights must declare {REWARD_FUNCTION_VERSION}.")
        credit = self.reward_weights.get("creditAssignment")
        if not isinstance(credit, dict) or credit.get("version") != CREDIT_ASSIGNMENT_VERSION:
            raise ValueError(f"Credit-assignment settings must declare {CREDIT_ASSIGNMENT_VERSION}.")
        for key in ("serviceSharedRewardWeight", "fleetSharedRewardWeight", "marginalContributionWeight"):
            value = credit.get(key)
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 1:
                raise ValueError(f"Credit-assignment field {key} must be a finite value within [0, 1].")
        if credit["marginalContributionWeight"] > 0.25:
            raise ValueError("Marginal contribution weight cannot exceed 0.25.")

    def episode_seed(self, episode_index: int) -> int:
        if not 0 <= episode_index < self.episode_count:
            raise IndexError("Episode index is outside this run configuration.")
        return self.base_seed + episode_index

    def episode_scenario(self, episode_index: int) -> Literal["BASELINE", "SURGE"]:
        if not 0 <= episode_index < self.episode_count:
            raise IndexError("Episode index is outside this run configuration.")
        return self.scenarios[episode_index % len(self.scenarios)]

    def episode_fleet_profile(self, episode_index: int) -> FleetProfile:
        if not 0 <= episode_index < self.episode_count:
            raise IndexError("Episode index is outside this run configuration.")
        return self.fleet_profiles[episode_index % len(self.fleet_profiles)]

    def to_dict(self) -> dict[str, Any]:
        return {
            **asdict(self),
            "observation_schema_version": OBSERVATION_SCHEMA_VERSION,
            "policy_architecture_version": POLICY_ARCHITECTURE_VERSION,
            "observation_normalization_version": OBSERVATION_NORMALIZATION_VERSION,
            "policy_contract_version": POLICY_CONTRACT_VERSION,
            "reward_function_version": REWARD_FUNCTION_VERSION,
            "credit_assignment_version": CREDIT_ASSIGNMENT_VERSION,
        }
