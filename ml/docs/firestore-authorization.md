# Firestore authorization contract

Operational writes under `/depots/{depotId}` require Firebase custom claims:

- `role: "SYSTEM_ADMIN"` grants depot-wide administration.
- `role: "DEPOT_MANAGER"` plus `depotId: "<matching depot id>"` grants writes for that depot.

Firestore rules trust these claims only because Firebase issues them in signed ID tokens. The application has no Admin SDK service that assigns claims, so Google sign-in alone currently permits the existing authenticated reads but does not grant depot, train, report, decision, or schedule writes. Demo profile selections are presentation state and never authorization. Do not add client-side code to set or emulate these claims.

Before enabling operational writes, deploy a separately reviewed trusted role-provisioning backend, define role assignment/removal procedures, and test claim refresh/revocation behavior in the emulator. This contract is not a production authorization deployment. Maintenance review records remain owner-scoped under `/users/{uid}/maintenanceReviews/{findingId}` and remain separate from operational fleet records.

## Local emulator role CLI

The administrative CLI is deliberately restricted to the Auth Emulator and `demo-*` project IDs. It cannot provision production roles. It requires Firebase Admin SDK credentials through `GOOGLE_APPLICATION_CREDENTIALS`, stored outside the repository, and logs redacted action metadata to a user-local JSONL audit file. Those credentials must be managed as a secret and must never be committed. This local tool does not establish a production issuer or a secure depot-manager approval workflow.

Start the local emulators in one PowerShell window:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-24'
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
firebase emulators:start --project demo-metroinductai-maintenance --only auth,firestore
```

In a second window, set `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`, set `GOOGLE_APPLICATION_CREDENTIALS` to a locally protected service-account file outside this repository, activate `ml/.venv`, and run the CLI with a `demo-*` project ID. Use `--dry-run` to preview; actual emulator changes require `--confirm`. The CLI prints the selected project before any action.

```powershell
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
$env:GOOGLE_APPLICATION_CREDENTIALS = 'C:\secure-local\firebase-admin.json'
ml/.venv/Scripts/python.exe -m metroinduct_ml.admin.role_cli --project-id demo-metroinductai-maintenance --operator-uid <operator-uid> --dry-run assign --uid <target-uid> --role DEPOT_MANAGER --depot-id depot-central-01
ml/.venv/Scripts/python.exe -m metroinduct_ml.admin.role_cli --project-id demo-metroinductai-maintenance --operator-uid <operator-uid> --confirm assign --uid <target-uid> --role DEPOT_MANAGER --depot-id depot-central-01
ml/.venv/Scripts/python.exe -m metroinduct_ml.admin.role_cli --project-id demo-metroinductai-maintenance --operator-uid <operator-uid> --confirm revoke --uid <target-uid>
```

The `operator-uid` is recorded for audit and cannot be the target of a SYSTEM_ADMIN assignment. It is not cryptographically verified by this local tool. Protect the host account, service-account file, and local JSONL audit file; this CLI is not a production authorization service. After a claim update, users must refresh their Firebase ID token or sign in again for the new claim to appear.
