"""JSON-lines client for the Task 14 TypeScript simulator; no Python simulator exists here."""

from __future__ import annotations

from queue import Empty, Queue
import json
import subprocess
import threading
from typing import Any, Sequence
import uuid


class SimulationBridgeError(RuntimeError):
    """The TypeScript environment rejected a command or violated its bridge contract."""


class TypeScriptMarlEnvironmentClient:
    """Own one long-lived TypeScript simulator process and exchange correlated JSON lines."""

    def __init__(self, command: Sequence[str], *, cwd: str, timeout_seconds: float = 30.0) -> None:
        if not command or timeout_seconds <= 0:
            raise ValueError("A bridge command and positive timeout are required.")
        self._process = subprocess.Popen(
            list(command), cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, encoding="utf-8", bufsize=1,
        )
        if self._process.stdin is None or self._process.stdout is None:
            self._process.kill()
            raise SimulationBridgeError("Could not open the TypeScript simulator bridge pipes.")
        self._stdin = self._process.stdin
        self._responses: Queue[str | None] = Queue()
        self._timeout_seconds = timeout_seconds
        self._write_lock = threading.Lock()
        self._reader = threading.Thread(target=self._read_responses, daemon=True)
        self._reader.start()

    def _read_responses(self) -> None:
        for line in self._process.stdout or ():
            self._responses.put(line)
        self._responses.put(None)

    def _request(self, command: dict[str, Any]) -> dict[str, Any]:
        request_id = uuid.uuid4().hex
        request = {**command, "id": request_id}
        with self._write_lock:
            if self._process.poll() is not None:
                raise SimulationBridgeError("The TypeScript simulator process has exited.")
            self._stdin.write(json.dumps(request, separators=(",", ":")) + "\n")
            self._stdin.flush()
            try:
                line = self._responses.get(timeout=self._timeout_seconds)
            except Empty as error:
                raise SimulationBridgeError("Timed out waiting for the TypeScript simulator.") from error
        if line is None:
            raise SimulationBridgeError("The TypeScript simulator closed its output stream.")
        try:
            envelope = json.loads(line)
        except json.JSONDecodeError as error:
            raise SimulationBridgeError("The TypeScript simulator returned malformed JSON.") from error
        if not isinstance(envelope, dict) or envelope.get("id") != request_id or not isinstance(envelope.get("ok"), bool):
            raise SimulationBridgeError("The TypeScript simulator response did not match its request.")
        if not envelope["ok"]:
            raise SimulationBridgeError(str(envelope.get("error", "The TypeScript simulator rejected the request.")))
        result = envelope.get("result")
        if not isinstance(result, dict):
            raise SimulationBridgeError("The TypeScript simulator result must be an object.")
        return result

    def reset(self, episode_input: dict[str, Any], reward_weights: dict[str, Any]) -> dict[str, Any]:
        result = self._request({"type": "RESET", "input": episode_input, "rewardWeights": reward_weights})
        if result.get("status") != "RESET" or not isinstance(result.get("serviceObservation"), dict):
            raise SimulationBridgeError("The simulator reset response is missing its Service observation.")
        return result

    def step(self, action: dict[str, Any]) -> dict[str, Any]:
        result = self._request({"type": "STEP", "action": action})
        if result.get("status") != "STEP":
            raise SimulationBridgeError("The simulator step response has an invalid status.")
        return result

    def deterministic_step(self) -> dict[str, Any]:
        """Run one period through the existing TypeScript deterministic agent orchestrator."""
        result = self._request({"type": "DETERMINISTIC_STEP"})
        if result.get("status") != "DETERMINISTIC_STEP" or not isinstance(result.get("completedStep"), dict):
            raise SimulationBridgeError("The deterministic agent response is missing its completed period.")
        if not isinstance(result.get("baselineStep"), dict) or not isinstance(result.get("baselineReward"), dict):
            raise SimulationBridgeError("The deterministic agent response is missing baseline metrics.")
        return result

    def close(self) -> None:
        if self._process.poll() is None:
            self._stdin.close()
            try:
                self._process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._process.kill()
                self._process.wait(timeout=5)

    def __enter__(self) -> "TypeScriptMarlEnvironmentClient":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()
