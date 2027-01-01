# Firebase Emulator Testing

Maintenance review records are stored at `/users/{Firebase UID}/maintenanceReviews/{finding ID}`. The path itself scopes existing and nonexistent findings to the signed-in owner, allowing a first-time lookup without granting read access to other users' records. Maintenance review rules and persistence tests use the isolated demo project ID `demo-metroinductai-maintenance`. The test harness refuses a non-local Firestore emulator host and refuses a non-demo `GCLOUD_PROJECT`. It does not import `src/firebase.ts` or read the production app configuration.

## Run the emulator rules suite

Requirements: Node.js, Java 21 or newer, and the development dependencies installed from the project lockfile. If PowerShell's `java` command selects an older runtime, set `JAVA_HOME` and prepend its `bin` directory for that terminal session only:

```powershell
$env:JAVA_HOME = 'C:\path\to\jdk-21-or-newer'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
```

From the repository root, run:

```powershell
npm run test:firestore-rules
```

Firebase CLI starts the Authentication Emulator on port `9099` and the Firestore Emulator on port `8080`, executes the tests against the demo project, then stops both emulators when the command exits. Do not replace the demo project ID with a production project ID.

To use the browser app, first copy `firebase-emulator.env.example` to `.env.emulator`, then run `npm run dev:emulator`. Open `http://127.0.0.1:3011`. Emulator mode requires both Vite's `emulator` mode and `VITE_USE_FIREBASE_EMULATORS=true`; it substitutes an emulator-only project ID and uses fixed loopback endpoints. The strict dedicated port prevents Vite from silently choosing a different service if that port is occupied. The normal `npm run dev` and all production builds continue to use the existing Firebase configuration.

To start the emulators manually for local inspection:

```powershell
npx firebase emulators:start --project demo-metroinductai-maintenance --only auth,firestore
```

Stop them with `Ctrl+C`. The rules test itself is run with `npm run test:firestore-rules`; it refuses to run unless Firebase CLI supplies a localhost `FIRESTORE_EMULATOR_HOST`.

The Auth Emulator is started for browser sign-in and for test accounts created by the emulator test. Test credentials and the Firebase app config are synthetic. They do not contact production Authentication.

## Scope and limitations

The synthetic PDF/finding fixture tests hashing, saving, transaction creation, duplicate IDs, restoration after the equivalent of closing/reopening and re-uploading the same bytes, failed-write retry, and that no train/schedule records are created. These service tests do not exercise the React modal in a browser. Emulator tests validate the checked-in `firestore.rules`; they do not deploy those rules or verify a live Firebase project.
