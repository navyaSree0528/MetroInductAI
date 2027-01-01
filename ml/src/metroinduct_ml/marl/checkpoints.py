"""Versioned, integrity-checked JSON checkpoints for serializable policy state."""

from __future__ import annotations

from hashlib import sha256
import json
import os
from pathlib import Path
import re
import tempfile
from typing import Any


class CheckpointStore:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()

    def save(self, *, run_id: str, episode: int, algorithm: str, environment_version: str,
             configuration: dict[str, Any], policy_state: dict[str, Any]) -> Path:
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}", run_id):
            raise ValueError("Checkpoint run ID contains unsupported characters.")
        if episode < 0 or not algorithm.strip() or not environment_version.strip():
            raise ValueError("Checkpoint episode, algorithm, and environment version are required.")
        payload = {
            "schema_version": 1,
            "run_id": run_id,
            "episode": episode,
            "algorithm": algorithm,
            "environment_version": environment_version,
            "configuration": configuration,
            "policy_state": policy_state,
        }
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
        document = {**payload, "sha256": sha256(canonical).hexdigest()}
        destination = self.root / run_id / f"episode-{episode:06d}.json"
        destination.parent.mkdir(parents=True, exist_ok=True)
        if destination.exists():
            raise FileExistsError(f"Checkpoint already exists: {destination.name}")
        file_descriptor, temporary_name = tempfile.mkstemp(prefix=".checkpoint-", suffix=".tmp", dir=destination.parent)
        try:
            with os.fdopen(file_descriptor, "w", encoding="utf-8", newline="\n") as handle:
                json.dump(document, handle, sort_keys=True, indent=2, allow_nan=False)
                handle.write("\n")
                handle.flush()
                os.fsync(handle.fileno())
            if destination.exists():
                raise FileExistsError(f"Checkpoint already exists: {destination.name}")
            os.replace(temporary_name, destination)
        except Exception:
            Path(temporary_name).unlink(missing_ok=True)
            raise
        return destination

    def load(self, path: Path) -> dict[str, Any]:
        resolved = path.resolve()
        if not resolved.is_relative_to(self.root):
            raise ValueError("Checkpoint path must remain inside the configured checkpoint directory.")
        with resolved.open("r", encoding="utf-8") as handle:
            document = json.load(handle)
        if not isinstance(document, dict) or document.get("schema_version") != 1:
            raise ValueError("Unsupported or malformed checkpoint document.")
        digest = document.pop("sha256", None)
        canonical = json.dumps(document, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
        if not isinstance(digest, str) or digest != sha256(canonical).hexdigest():
            raise ValueError("Checkpoint integrity verification failed.")
        return document
