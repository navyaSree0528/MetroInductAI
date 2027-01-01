"""One-period inference adapter over the canonical TypeScript MARL simulator."""

from __future__ import annotations

import json
from pathlib import Path
import shutil
from typing import Any

from metroinduct_ml.config import PROJECT_ROOT
from metroinduct_ml.marl.bridge import SimulationBridgeError, TypeScriptMarlEnvironmentClient
from metroinduct_ml.marl.checkpoints import CheckpointStore
from metroinduct_ml.marl.mappo import MAPPONetworks, load_mappo_checkpoint, make_mappo_policies


EXPECTED_ENVIRONMENT_VERSION = "1.3.0"


def run_mappo_period(
    episode_input: dict[str, Any], checkpoint_path: Path,
    demand_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run one current-period proposal; the simulator remains the source of demand and eligibility."""
    checkpoint_path = checkpoint_path.resolve()
    if not checkpoint_path.is_file():
        raise FileNotFoundError(f"Configured MAPPO checkpoint does not exist: {checkpoint_path}")
    store = CheckpointStore(checkpoint_path.parent.parent)
    checkpoint = store.load(checkpoint_path)
    checkpoint_envelope = json.loads(checkpoint_path.read_text(encoding="utf-8"))
    checkpoint_sha256 = checkpoint_envelope.get("sha256")
    if not isinstance(checkpoint_sha256, str):
        raise ValueError("MAPPO checkpoint is missing its integrity digest.")
    configuration = checkpoint.get("configuration")
    if not isinstance(configuration, dict) or not isinstance(configuration.get("reward_weights"), dict):
        raise ValueError("MAPPO checkpoint is missing its training configuration or reward weights.")
    networks = MAPPONetworks(int(configuration.get("base_seed", 0)))
    loaded = load_mappo_checkpoint(
        store,
        checkpoint_path,
        expected_environment_version=EXPECTED_ENVIRONMENT_VERSION,
        networks=networks,
    )
    policies = make_mappo_policies(networks, deterministic=True)
    node = shutil.which("node")
    bridge_path = PROJECT_ROOT / "src" / "services" / "marlTrainingBridge.ts"
    if not node or not (PROJECT_ROOT / "node_modules" / "tsx").exists() or not bridge_path.is_file():
        raise RuntimeError("MAPPO inference requires Node.js and the repository-local TypeScript simulator bridge.")

    with TypeScriptMarlEnvironmentClient(
        [node, "--import", "tsx", str(bridge_path)], cwd=str(PROJECT_ROOT), timeout_seconds=45,
    ) as environment:
        if demand_override is not None:
            episode_input = {**episode_input, "demandOverride": demand_override}
        response = environment.reset(episode_input, configuration["reward_weights"])
        service_observation = response.get("serviceObservation")
        if not isinstance(service_observation, dict):
            raise SimulationBridgeError("The TypeScript simulator did not provide its Service observation.")
        service_action = policies.service.select_action(service_observation)
        response = environment.step({"type": "SERVICE", "action": service_action})
        fleet_actions: list[dict[str, Any]] = []
        max_actions = len(episode_input.get("fleetSnapshot", [])) + 2
        for _ in range(max_actions):
            completed = response.get("completedStep")
            if isinstance(completed, dict):
                break
            observation = response.get("fleetObservation")
            if not isinstance(observation, dict):
                raise SimulationBridgeError("The simulator left the Fleet phase without a completed period.")
            phase = observation.get("phase")
            if phase not in {"DEPLOYMENT", "STANDBY"}:
                raise SimulationBridgeError("The simulator returned an unknown Fleet action phase.")
            selected = policies.fleet.select_action(observation)
            fleet_actions.append({"phase": phase, "trainId": selected})
            response = environment.step({"type": "FLEET_SELECT", "phase": phase, "trainId": selected})
        else:
            raise SimulationBridgeError("MAPPO inference exceeded the simulator's one-period action bound.")

    completed_step = response.get("completedStep")
    if not isinstance(completed_step, dict):
        raise SimulationBridgeError("MAPPO inference returned no completed allocation period.")
    deployed = completed_step.get("deployedTrainIds")
    standby = completed_step.get("standbyTrainIds")
    eligible = completed_step.get("eligibleDeploymentCandidateIds")
    standby_eligible = completed_step.get("eligibleStandbyCandidateIds")
    if not all(isinstance(value, list) for value in (deployed, standby, eligible, standby_eligible)):
        raise SimulationBridgeError("Completed MAPPO allocation omitted its eligibility evidence.")
    selected = deployed + standby
    eligible_union = set(eligible) | set(standby_eligible)
    if len(selected) != len(set(selected)) or not set(selected) <= eligible_union:
        raise SimulationBridgeError("Simulator returned duplicate or ineligible MAPPO train selections.")
    return {
        "status": "COMPLETED",
        "algorithm": "MAPPO",
        "simulated": True,
        "operationalValidation": False,
        "checkpoint": {
            "runId": loaded["run_id"],
            "episode": loaded["episode"],
            "environmentVersion": loaded["environment_version"],
            "policyContractVersion": loaded["configuration"]["policy_contract_version"],
            "sha256": checkpoint_sha256,
        },
        "serviceAction": service_action,
        "fleetActions": fleet_actions,
        "completedStep": completed_step,
        "reward": response.get("reward"),
        "excludedMaintenanceTrainIds": completed_step.get("maintenanceTrainIds", []),
        "eligibilityViolations": 0,
    }
