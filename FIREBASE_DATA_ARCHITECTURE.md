# RailSync Firebase and data persistence boundaries

## Current architecture assessment

Firebase is initialized in `src/firebase.ts`. Normal mode uses Vite `VITE_FIREBASE_*` settings; emulator mode is opt-in and connects Auth to `127.0.0.1:9099` and Firestore to `127.0.0.1:8081` under the isolated `demo-metroinductai-maintenance` project. Firebase Storage is not initialized or declared in `firebase.json`.

Authentication uses Firebase Auth state restoration (`src/App.tsx`, `src/components/LoginPage.tsx`). A local demo profile is presentation-only. Depot writes require trusted Firebase custom claims (`SYSTEM_ADMIN`, or `DEPOT_MANAGER` with a matching `depotId`) in both `src/firebase.ts` and `firestore.rules`. A role label in local state does not grant Firestore access.

## Firestore collection ownership

| Path | Purpose and lifecycle | Authorization |
|---|---|---|
| `users/{uid}` | User-owned profile document; no client list or delete | Authenticated owner only |
| `users/{uid}/maintenanceReviews/{findingHash}` | Per-user PDF finding review decision, source excerpt, and correction; always `UNVERIFIED`; does not update fleet | Authenticated owner only |
| `depots/{depotId}` | Depot configuration document. Emulator seed only; application depot configuration is otherwise initialized in local application state | Trusted claim matching depot |
| `depots/{depotId}/trains/{trainDocumentId}` | Fleet documents; validated as a complete snapshot before applying to application state | Trusted claim matching depot for reads/writes |
| `depots/{depotId}/reports/{reportId}` | Existing depot report-record path; no current client flow for durable generated PDF/CSV bytes | Trusted claim matching depot |
| `depots/{depotId}/decisions/{decisionId}` | Existing illustrative induction decision path; write is paired transactionally with its audit entry | Trusted claim matching depot |
| `depots/{depotId}/schedules/{scheduleId}` | Simulated schedule lifecycle pointer | Trusted claim matching depot |
| `depots/{depotId}/schedules/{scheduleId}/versions/{versionId}` | Append-only full simulated schedule versions | Trusted claim matching depot; create only |
| `depots/{depotId}/importMetadata/{importId}` | **Metadata only** for explicitly recorded MMTS CSV validation previews: hash, provenance claims and counts. No source rows or file bytes. Always unverified and unavailable to planning. | Trusted claim matching depot; create only; immutable |
| `auditLogs/{logId}` | Depot-scoped audit entries | Trusted claim matching entry depot; create only |

The rules have a default deny. Schedule versions cannot be updated/deleted, and the `APPROVED` status in this simulated review lifecycle is not railway dispatch authorization.

## Data that is not durably persisted

- Local synthetic demo fleet and depot configuration are initialized in React state (`src/services/aiInductionEngine.ts`, `src/App.tsx`). The cache in `localStorage` is per Firebase UID and is used as a fallback, not as Firestore authority. An empty authenticated depot may still display the local synthetic baseline; it must not be described as a persisted depot fleet.
- Historical demand CSV ingestion and its validation/report objects are local to the browser page/worker. The Hyderabad demand handoff in `src/services/hyderabadDemandSession.ts` is in-memory only. The import does not persist passenger rows.
- `ScheduleTimetableImportPanel` and `MmtsCsvImportPreview` parse and validate locally. The new metadata action in the MMTS preview stores only an audit summary; it does not create timetable records or authorize use in planning.
- Route/section analysis uses repository/local dataset inputs and in-memory calculations. It has no validated canonical Firestore station/route schema.
- PDF and CSV report content is generated/downloaded client-side. The current export path records an audit event where supported; it does not upload report bytes.
- Forecast runs and model evaluation artifacts are held by the Python service/project artifact directories (`ml/experiments`, `ml/predictions`, and model artifact paths). Firestore should contain metadata/references only if a future explicit schema is added; weights and large row-level artifacts do not belong there.
- What-if fleet scenarios and allocation calculations remain transient application state. Only the existing simulated schedule lifecycle is durable.
- Depot inspection/work-order history and cross-depot train assignment are represented by frontend types/calculations but have no persistence contract. The UI correctly reports those operations unavailable.

## Import and provenance boundary

For an MMTS CSV preview, an authorized depot writer may explicitly save `importMetadata/{kind}_{sha256}`. The metadata records filename, content hash, claimed source/snapshot references, validation status/counts, authenticated UID, and receipt/record timestamps. It enforces `dataProvenance=IMPORTED`, `verificationStatus=UNVERIFIED`, and `availableForPlanning=false`. A repeated kind/hash is treated as a duplicate and never overwrites the first audit record. The declared source system and declared verification values are claims from the CSV, not independently authenticated evidence.

The following remain distinct: Hyderabad MMTS, Hyderabad Metro Rail/HMRL, Bengaluru BMRCL, and synthetic demonstration data. The MMTS preview validator rejects source-system mismatches. No import metadata write promotes rows or changes fleet, timetable, forecast, or allocation state.

## Storage and artifact boundary

No Firebase Storage bucket configuration or Storage rules are present. Uploading files to Storage, generating signed/download access, deletion policy, and Storage emulator coverage are therefore **not implemented or verified**. Do not silently put CSV contents or generated exports into Firestore. Before Storage is introduced, configure a project-owned bucket, environment-safe bucket settings, path ownership rules, per-file type/size limits, and emulator tests. Until then, uploaded source files and generated exports remain local downloads.

## Concurrency and failure handling

- Fleet maintenance writes re-read and compare expected values in a Firestore transaction; each train update and its audit event are atomic per train, not atomic across a multi-train import.
- Simulated schedule creation and transitions use Firestore transactions, append immutable versions, and verify the current version pointer before transition.
- Fleet snapshots are runtime-validated. Schedule records and versions are now runtime-validated at subscription boundaries; malformed snapshots are rejected without replacing the last accepted state.
- MMTS import metadata creation is transactional and immutable; duplicate content identity is detected by its stable document ID.
- Report/decision persistence no longer suppresses Firestore failures. Decision and audit records are written together in one transaction.
- No backend-managed cross-depot transfer or depot inspection/work-order write is available. Those workflows need a reviewed atomic schema and authorization path before implementation.

## Configuration, testing, and deployment limits

Use `.env.example` for local values; emulator tests use `firebase.json` and a demo project. `.env.local` and `firebase-applet-config.json` are local configuration and must remain untracked. Do not deploy security rules as part of this task. Emulator results cover the checked-in rules only; production project claims, indexes, data and rules are not verified here.

Current checks should be described separately: pure service tests and UI tests are mocked/local; `npm run test:firestore-rules` uses the local Auth/Firestore emulators; neither constitutes production Firebase verification. Firebase Storage checks are not applicable until Storage is configured.
