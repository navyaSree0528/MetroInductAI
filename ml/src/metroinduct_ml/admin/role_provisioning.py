"""Firebase custom-claim role operations for the local administrative CLI."""

from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
from typing import Any, Literal, Protocol
from datetime import datetime, timezone


Role = Literal["SYSTEM_ADMIN", "DEPOT_MANAGER"]
_UID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_DEPOT_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_PROJECT_PATTERN = re.compile(r"^demo-[a-z0-9-]{1,100}$")


class RoleProvisioningError(ValueError):
    """Invalid or unsafe role provisioning request."""


class AuthAdminClient(Protocol):
    def get_user(self, uid: str) -> Any: ...

    def set_custom_user_claims(self, uid: str, claims: dict[str, Any]) -> None: ...


@dataclass(frozen=True)
class ProvisioningChange:
    uid: str
    action: Literal["ASSIGN", "UPDATE", "REVOKE"]
    role: Role | None
    depot_id: str | None
    claims: dict[str, Any]


def validate_uid(uid: str | None) -> str:
    if not isinstance(uid, str) or not _UID_PATTERN.fullmatch(uid):
        raise RoleProvisioningError("A valid Firebase UID (1–128 letters, digits, _ or -) is required.")
    return uid


def validate_role(role: str, depot_id: str | None = None) -> tuple[Role, str | None]:
    if role not in ("SYSTEM_ADMIN", "DEPOT_MANAGER"):
        raise RoleProvisioningError("Role must be SYSTEM_ADMIN or DEPOT_MANAGER.")
    if role == "DEPOT_MANAGER":
        if not isinstance(depot_id, str) or not _DEPOT_PATTERN.fullmatch(depot_id):
            raise RoleProvisioningError("A valid depot ID is required for DEPOT_MANAGER.")
        return "DEPOT_MANAGER", depot_id
    if depot_id is not None:
        raise RoleProvisioningError("SYSTEM_ADMIN must not be assigned a depot ID.")
    return "SYSTEM_ADMIN", None


def validate_emulator_project(project_id: str, auth_emulator_host: str | None) -> str:
    if not isinstance(project_id, str) or not _PROJECT_PATTERN.fullmatch(project_id):
        raise RoleProvisioningError("Role provisioning is restricted to a demo-* Firebase project.")
    if auth_emulator_host not in ("127.0.0.1:9099", "localhost:9099"):
        raise RoleProvisioningError("FIREBASE_AUTH_EMULATOR_HOST must point to the local Auth Emulator at port 9099.")
    return project_id


def build_role_claims(
    existing_claims: dict[str, Any] | None,
    role: Role | None,
    depot_id: str | None = None,
) -> dict[str, Any]:
    claims = dict(existing_claims or {})
    claims.pop("role", None)
    claims.pop("depotId", None)
    if role is not None:
        normalized_role, normalized_depot = validate_role(role, depot_id)
        claims["role"] = normalized_role
        if normalized_depot is not None:
            claims["depotId"] = normalized_depot
    return claims


def provision_role(
    auth_client: AuthAdminClient,
    uid: str,
    role: str,
    depot_id: str | None = None,
    *,
    action: Literal["ASSIGN", "UPDATE"] = "ASSIGN",
    operator_uid: str | None = None,
    dry_run: bool = False,
) -> ProvisioningChange:
    target_uid = validate_uid(uid)
    normalized_role, normalized_depot = validate_role(role, depot_id)
    actor_uid = validate_uid(operator_uid)
    if normalized_role == "SYSTEM_ADMIN" and actor_uid == target_uid:
        raise RoleProvisioningError("An operator cannot assign SYSTEM_ADMIN to their own UID.")
    current = auth_client.get_user(target_uid)
    claims = build_role_claims(getattr(current, "custom_claims", None), normalized_role, normalized_depot)
    if not dry_run:
        auth_client.set_custom_user_claims(target_uid, claims)
    return ProvisioningChange(target_uid, action, normalized_role, normalized_depot, claims)


def revoke_role(
    auth_client: AuthAdminClient,
    uid: str,
    *,
    operator_uid: str | None = None,
    dry_run: bool = False,
) -> ProvisioningChange:
    target_uid = validate_uid(uid)
    validate_uid(operator_uid)
    current = auth_client.get_user(target_uid)
    claims = build_role_claims(getattr(current, "custom_claims", None), None)
    if not dry_run:
        auth_client.set_custom_user_claims(target_uid, claims)
    return ProvisioningChange(target_uid, "REVOKE", None, None, claims)


def append_audit_record(
    *,
    project_id: str,
    operator_uid: str,
    change: ProvisioningChange,
    outcome: Literal["DRY_RUN", "SUCCEEDED", "DENIED", "FAILED"],
    audit_path: str | Path | None = None,
) -> None:
    path = Path(audit_path or os.getenv(
        "METROINDUCT_ROLE_AUDIT_LOG",
        str(Path.home() / ".metroinductai" / "role-provisioning.jsonl"),
    )).expanduser().resolve()
    record = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "projectId": project_id,
        "operatorUid": operator_uid,
        "targetUid": change.uid,
        "action": change.action,
        "role": change.role,
        "depotId": change.depot_id,
        "outcome": outcome,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(record, separators=(",", ":")) + "\n")
    try:
        os.chmod(path, 0o600)
    except OSError:
        # Windows ACLs remain the controlling file permission mechanism.
        pass
