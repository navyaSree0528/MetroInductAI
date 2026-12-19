from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from metroinduct_ml.admin.role_cli import main
from metroinduct_ml.admin.role_provisioning import (
    RoleProvisioningError,
    append_audit_record,
    build_role_claims,
    provision_role,
    revoke_role,
    validate_emulator_project,
    validate_role,
    validate_uid,
)


class FakeAuth:
    def __init__(self, claims=None):
        self.claims = claims or {}
        self.writes = []
        self.users = set()

    def get_user(self, uid):
        if self.users and uid not in self.users:
            raise LookupError("user not found")
        return SimpleNamespace(custom_claims=dict(self.claims))

    def set_custom_user_claims(self, uid, claims):
        self.writes.append((uid, dict(claims)))
        self.claims = dict(claims)


def test_system_admin_claim_assignment_preserves_unrelated_claims():
    client = FakeAuth({"department": "operations", "accessTier": 3, "role": "OLD", "depotId": "old"})
    change = provision_role(client, "user-1", "SYSTEM_ADMIN", operator_uid="operator-1")
    assert change.claims == {"department": "operations", "accessTier": 3, "role": "SYSTEM_ADMIN"}
    assert client.writes == [("user-1", change.claims)]


def test_depot_manager_claim_is_bound_to_one_depot():
    client = FakeAuth({"existing": True})
    change = provision_role(client, "user-2", "DEPOT_MANAGER", "depot-central-01", operator_uid="admin-1")
    assert change.claims == {"existing": True, "role": "DEPOT_MANAGER", "depotId": "depot-central-01"}


def test_role_update_replaces_old_role_and_depot_but_keeps_other_claims():
    client = FakeAuth({"role": "DEPOT_MANAGER", "depotId": "old-depot", "featureFlag": True})
    change = provision_role(client, "user-3", "SYSTEM_ADMIN", operator_uid="admin-1", action="UPDATE")
    assert change.action == "UPDATE"
    assert client.claims == {"featureFlag": True, "role": "SYSTEM_ADMIN"}
    assert "depotId" not in client.claims


def test_role_revocation_removes_only_role_claims():
    client = FakeAuth({"role": "DEPOT_MANAGER", "depotId": "depot-a", "team": "rail"})
    change = revoke_role(client, "user-4", operator_uid="admin-1")
    assert change.role is None
    assert client.claims == {"team": "rail"}


@pytest.mark.parametrize("uid", [None, "", "bad.uid", "x" * 129])
def test_missing_or_malformed_uid_is_rejected(uid):
    with pytest.raises(RoleProvisioningError):
        validate_uid(uid)


def test_invalid_role_and_missing_depot_are_rejected():
    with pytest.raises(RoleProvisioningError):
        validate_role("DEPOT_MANAGER")
    with pytest.raises(RoleProvisioningError):
        validate_role("USER")
    with pytest.raises(RoleProvisioningError):
        validate_role("SYSTEM_ADMIN", "depot-a")


def test_operator_cannot_grant_system_admin_to_own_uid():
    with pytest.raises(RoleProvisioningError, match="own UID"):
        provision_role(FakeAuth(), "operator-1", "SYSTEM_ADMIN", operator_uid="operator-1")


def test_demo_project_and_local_emulator_are_mandatory():
    assert validate_emulator_project("demo-metroinductai-maintenance", "127.0.0.1:9099")
    with pytest.raises(RoleProvisioningError):
        validate_emulator_project("metroinductai-production", "127.0.0.1:9099")
    with pytest.raises(RoleProvisioningError):
        validate_emulator_project("demo-metroinductai-maintenance", "generativelanguage.googleapis.com:443")


def test_dry_run_reads_claims_but_never_writes():
    client = FakeAuth({"keep": "yes"})
    change = provision_role(client, "user-5", "DEPOT_MANAGER", "depot-a", operator_uid="operator", dry_run=True)
    assert change.claims["role"] == "DEPOT_MANAGER"
    assert client.writes == []


def test_cli_denies_unconfirmed_and_non_emulator_provisioning(monkeypatch, capsys):
    factory_calls = []
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    with pytest.raises(SystemExit):
        main([
            "--project-id", "demo-metroinductai-maintenance", "--operator-uid", "operator",
            "revoke", "--uid", "target",
        ], auth_factory=lambda project: factory_calls.append(project))
    assert factory_calls == []
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    assert main([
        "--project-id", "real-prod", "--operator-uid", "operator", "--confirm", "revoke", "--uid", "target",
    ], auth_factory=lambda project: pytest.fail("must not initialize production Admin SDK")) == 2
    assert "Firebase project: real-prod" in capsys.readouterr().out


def test_cli_applies_only_confirmed_emulator_role_and_emits_audit(monkeypatch, capsys):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "localhost:9099")
    client = FakeAuth({"retain": "value"})
    audit_records = []
    result = main([
        "--project-id", "demo-metroinductai-maintenance", "--operator-uid", "operator", "--confirm",
        "assign", "--uid", "target", "--role", "DEPOT_MANAGER", "--depot-id", "depot-a",
    ], auth_factory=lambda project: (None, client), audit_writer=lambda **record: audit_records.append(record))
    assert result == 0
    assert client.claims == {"retain": "value", "role": "DEPOT_MANAGER", "depotId": "depot-a"}
    assert audit_records[0]["outcome"] == "SUCCEEDED"
    output = capsys.readouterr().out
    assert "Firebase project: demo-metroinductai-maintenance" in output
    assert "Set role for UID target: DEPOT_MANAGER (depot depot-a)" in output


def test_cli_reports_audit_failure_without_claiming_that_the_write_failed(monkeypatch, capsys):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    client = FakeAuth()
    result = main([
        "--project-id", "demo-metroinductai-maintenance", "--operator-uid", "operator", "--confirm",
        "assign", "--uid", "target", "--role", "DEPOT_MANAGER", "--depot-id", "depot-a",
    ], auth_factory=lambda project: (None, client), audit_writer=lambda **record: (_ for _ in ()).throw(OSError("disk full")))
    assert result == 3
    assert client.writes
    assert "Role claim update succeeded" in capsys.readouterr().err


def test_audit_record_contains_action_metadata_but_not_claim_values(tmp_path):
    client = FakeAuth({"secretLikeClaim": "not logged"})
    change = provision_role(client, "user-6", "DEPOT_MANAGER", "depot-a", operator_uid="operator")
    path = tmp_path / "audit.jsonl"
    append_audit_record(
        project_id="demo-metroinductai-maintenance", operator_uid="operator", change=change,
        outcome="SUCCEEDED", audit_path=path,
    )
    record = json.loads(path.read_text(encoding="utf-8"))
    assert record["targetUid"] == "user-6"
    assert record["role"] == "DEPOT_MANAGER"
    assert "claims" not in record
    assert "secretLikeClaim" not in path.read_text(encoding="utf-8")


def test_admin_claim_provisioning_is_not_in_frontend_source():
    from pathlib import Path

    project_root = Path(__file__).resolve().parents[2]
    source_text = "\n".join(
        file.read_text(encoding="utf-8")
        for file in (project_root / "src").rglob("*.ts*")
    )
    assert "set_custom_user_claims" not in source_text
    assert "setCustomUserClaims" not in source_text
    assert "firebase_admin" not in source_text
