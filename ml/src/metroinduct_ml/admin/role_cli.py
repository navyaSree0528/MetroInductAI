"""Emulator-only Firebase custom-claim administration CLI."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import sys
from typing import Any, Sequence
from uuid import uuid4

from metroinduct_ml.admin.role_provisioning import (
    RoleProvisioningError,
    append_audit_record,
    provision_role,
    revoke_role,
    validate_emulator_project,
    validate_uid,
)

_ROOT = Path(__file__).resolve().parents[4]


class FirebaseAdminAuthClient:
    def __init__(self, auth_module: Any, app: Any):
        self._auth = auth_module
        self._app = app

    def get_user(self, uid: str) -> Any:
        return self._auth.get_user(uid, app=self._app)

    def set_custom_user_claims(self, uid: str, claims: dict[str, Any]) -> None:
        self._auth.set_custom_user_claims(uid, claims, app=self._app)


def _initialize_admin_auth(project_id: str) -> tuple[Any, FirebaseAdminAuthClient]:
    credential_path_value = os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    if not credential_path_value:
        raise RoleProvisioningError("Set GOOGLE_APPLICATION_CREDENTIALS to a protected local service-account file outside the repository.")
    credential_path = Path(credential_path_value).expanduser().resolve()
    if not credential_path.is_file():
        raise RoleProvisioningError("The configured local Firebase Admin credential file was not found.")
    try:
        credential_path.relative_to(_ROOT)
    except ValueError:
        pass
    else:
        raise RoleProvisioningError("Store Firebase Admin credentials outside the repository.")

    try:
        import firebase_admin
        from firebase_admin import auth, credentials
    except ImportError as error:
        raise RoleProvisioningError("Firebase Admin SDK is missing. Install the ml project dependencies before using this CLI.") from error

    app = firebase_admin.initialize_app(
        credentials.Certificate(str(credential_path)),
        {"projectId": project_id},
        name=f"metroinduct-role-admin-{uuid4().hex}",
    )
    return app, FirebaseAdminAuthClient(auth, app)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Provision MetroInductAI custom claims against the local Auth Emulator only.")
    parser.add_argument("--project-id", required=True, help="Explicit demo-* Firebase project ID")
    parser.add_argument("--operator-uid", required=True, help="Provisioning operator Firebase UID (audit metadata)")
    confirmation = parser.add_mutually_exclusive_group(required=True)
    confirmation.add_argument("--dry-run", action="store_true", help="Preview the claim change without writing")
    confirmation.add_argument("--confirm", action="store_true", help="Confirm a local emulator claim write")
    actions = parser.add_subparsers(dest="command", required=True)
    for command in ("assign", "update"):
        action = actions.add_parser(command)
        action.add_argument("--uid", required=True, help="Target Firebase UID")
        action.add_argument("--role", required=True, choices=("SYSTEM_ADMIN", "DEPOT_MANAGER"))
        action.add_argument("--depot-id", help="Required for DEPOT_MANAGER; forbidden for SYSTEM_ADMIN")
    revoke = actions.add_parser("revoke")
    revoke.add_argument("--uid", required=True, help="Target Firebase UID")
    return parser


def main(
    argv: Sequence[str] | None = None,
    *,
    auth_factory=_initialize_admin_auth,
    audit_writer=append_audit_record,
) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    print(f"Firebase project: {args.project_id}")
    try:
        project_id = validate_emulator_project(args.project_id, os.getenv("FIREBASE_AUTH_EMULATOR_HOST"))
        operator_uid = validate_uid(args.operator_uid)
        target_uid = validate_uid(args.uid)
        if args.command in ("assign", "update"):
            from metroinduct_ml.admin.role_provisioning import validate_role
            validate_role(args.role, args.depot_id)
            if args.role == "SYSTEM_ADMIN" and operator_uid == target_uid:
                raise RoleProvisioningError("An operator cannot assign SYSTEM_ADMIN to their own UID.")
        if not args.dry_run and not args.confirm:
            raise RoleProvisioningError("Pass --confirm to apply a change; otherwise use --dry-run.")

        app, auth_client = auth_factory(project_id)
        try:
            if args.command == "revoke":
                change = revoke_role(auth_client, target_uid, operator_uid=operator_uid, dry_run=args.dry_run)
            else:
                change = provision_role(
                    auth_client,
                    target_uid,
                    args.role,
                    args.depot_id,
                    action="UPDATE" if args.command == "update" else "ASSIGN",
                    operator_uid=operator_uid,
                    dry_run=args.dry_run,
                )
            try:
                audit_writer(
                    project_id=project_id,
                    operator_uid=operator_uid,
                    change=change,
                    outcome="DRY_RUN" if args.dry_run else "SUCCEEDED",
                )
            except OSError:
                if args.dry_run:
                    raise RoleProvisioningError("Dry run completed, but the local audit record could not be written.")
                print("Role claim update succeeded, but the local audit record could not be written. Verify the audit path immediately.", file=sys.stderr)
                return 3
            verb = "Would set" if args.dry_run else "Set"
            print(f"{verb} role for UID {change.uid}: {change.role or 'REVOKED'}" + (f" (depot {change.depot_id})" if change.depot_id else ""))
        finally:
            if app is not None:
                import firebase_admin
                firebase_admin.delete_app(app)
        return 0
    except Exception as error:
        # Only safe local validation/status messages are printed. Provider internals and credentials are omitted.
        message = error.args[0] if isinstance(error, RoleProvisioningError) and error.args else "Provisioning failed; inspect local emulator and credential configuration."
        print(f"Provisioning denied/failed: {message}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
