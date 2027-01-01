"""Run offline MAPPO on the authoritative TypeScript simulator from explicit JSON inputs."""

from __future__ import annotations

import argparse
from hashlib import sha256
from importlib.metadata import PackageNotFoundError, version
import json
from pathlib import Path
import shutil
import sys
import time
from typing import Any

from metroinduct_ml.marl.bridge import TypeScriptMarlEnvironmentClient
from metroinduct_ml.marl.checkpoints import CheckpointStore
from metroinduct_ml.marl.configuration import MAPPOHyperparameters, MarlRunConfiguration
from metroinduct_ml.marl.mappo import train_mappo


def _read_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def _package_version(name: str) -> str | None:
    try:
        return version(name)
    except PackageNotFoundError:
        return None


def main() -> int:
    run_started = time.perf_counter()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True, help="Versioned MAPPO run configuration JSON")
    parser.add_argument("--episode-template", type=Path, required=True,
                        help="One explicit offline Task 14 reset input JSON, including fleet snapshot")
    parser.add_argument("--output", type=Path, default=Path("experiments/marl"), help="Local checkpoint/metrics directory")
    arguments = parser.parse_args()

    raw_config = _read_json(arguments.config)
    template = _read_json(arguments.episode_template)
    if not isinstance(raw_config, dict) or not isinstance(template, dict):
        parser.error("Configuration and episode template must each contain a JSON object.")
    if template.get("fleetSource") not in {"SYNTHETIC_DEMO", "OFFLINE_FIXTURE"}:
        parser.error("Only explicit offline fleet snapshots are accepted by the training bridge.")
    raw_hyperparameters = raw_config.get("hyperparameters")
    if not isinstance(raw_hyperparameters, dict):
        parser.error("The configuration must provide every MAPPO hyperparameter explicitly.")
    try:
        config = MarlRunConfiguration(
            run_id=raw_config["run_id"], algorithm=raw_config["algorithm"],
            environment_version=raw_config["environment_version"], base_seed=raw_config["base_seed"],
            episode_count=raw_config["episode_count"], scenarios=tuple(raw_config["scenarios"]),
            hyperparameters=MAPPOHyperparameters(**raw_hyperparameters),
            reward_weights=raw_config["reward_weights"], config_version=raw_config["config_version"],
            fleet_profiles=tuple(raw_config.get("fleet_profiles", ("FULL_FLEET",))),
            validation_scenarios=tuple(raw_config.get("validation_scenarios", ())),
            validation_fleet_profiles=tuple(raw_config.get("validation_fleet_profiles", ())),
            validation_seed_start=raw_config.get("validation_seed_start", 0xF0000000),
        )
    except (KeyError, TypeError, ValueError) as error:
        parser.error(f"Invalid run configuration: {error}")

    output_root = arguments.output.resolve()
    run_directory = output_root / config.run_id
    if run_directory.exists():
        parser.error(f"Run output already exists; refusing to overwrite: {run_directory}")
    node = shutil.which("node")
    repository_root = Path(__file__).resolve().parents[2]
    bridge_script = repository_root / "src" / "services" / "marlTrainingBridge.ts"
    if not node or not (repository_root / "node_modules" / "tsx").exists():
        parser.error("Node.js and the repository-local tsx package are required for the TypeScript simulator bridge.")

    run_directory.mkdir(parents=True, exist_ok=False)
    episode_template_bytes = json.dumps(template, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    template_hash = sha256(episode_template_bytes).hexdigest()
    (run_directory / "training_configuration.json").write_text(
        json.dumps({**config.to_dict(), "episode_template_sha256": template_hash}, indent=2,
                   sort_keys=True, allow_nan=False) + "\n", encoding="utf-8")
    (run_directory / "episode_template.json").write_text(
        json.dumps(template, indent=2, sort_keys=True, allow_nan=False) + "\n", encoding="utf-8")
    command = [node, "--import", "tsx", str(bridge_script)]
    try:
        with TypeScriptMarlEnvironmentClient(command, cwd=str(repository_root)) as environment:
            networks, metrics = train_mappo(environment, config, template, checkpoint_store=CheckpointStore(output_root))
    except Exception as error:  # surfaced in process output; no success artifact is written
        print(f"MAPPO run failed: {error}", file=sys.stderr)
        return 1
    del networks
    report = {
        "algorithm": "MAPPO", "status": "TRAINING_COMPLETED", "experiment_scope": "OFFLINE_SIMULATION",
        "model_validation_status": "NOT_OPERATIONALLY_VALIDATED",
        "config_version": config.config_version, "environment_version": config.environment_version,
        "episode_template_sha256": template_hash,
        "episodes": metrics,
        "best_checkpoint": next(({
            "path": row.get("checkpoint_path"),
            "episode": row.get("episode"),
            "validation_shared_reward_mean": row.get("validation_shared_reward_mean"),
            "selection_metric": "mean deterministic validation shared reward",
        } for row in metrics if row.get("best_validation_checkpoint")), None),
        "checkpoint_directory": str(run_directory),
        "training_duration_seconds": round(time.perf_counter() - run_started, 3),
        "runtime_versions": {
            "python": sys.version.split()[0],
            "numpy": _package_version("numpy"),
            "torch": _package_version("torch"),
        },
    }
    (run_directory / "training_metrics.json").write_text(
        json.dumps(report, indent=2, sort_keys=True, allow_nan=False) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
