# KrishiNest AI backend

This is the FastAPI backend for KrishiNest AI, paired with the Next.js frontend in
`../frontend`. It is built as a deployable modular monolith where feature packages own
their API, schema, and repository boundaries so they can be evolved or separated cleanly.

## Current implementation

- Structured JSON logging with per-request `X-Request-ID` correlation, CORS
  configuration, request validation, consistent application error envelopes, and SlowAPI
  rate limiting (Redis-backed when `REDIS_URL` is configured, with in-memory fallback and
  optional trusted proxy header resolution).
- Cursor-based pagination (`limit`, `cursor`) on growing collection endpoints (`batches`,
  `seeds`, `orders`, `marketplace/listings`, `marketplace/my-listings`, `plant-requests`)
  while keeping unpaginated requests backward compatible.
- Domain modules for nursery operations, marketplace listings/orders/plant requests,
  farmer fields/plots/crops, AI plant scan, seedling quality screening, and multilingual
  nursery/farming assistant. Nursery worker delegation (`nursery_members`) and physical IoT
  device ingestion remain outside the current implementation scope.
- Route registration is centralized in `api/v1/router.py`; endpoint
  implementations remain grouped by feature under `app/modules/`.
- Liveness and readiness endpoints at `/health/live` and `/health/ready`.
- Firebase Admin ID-token verification with revocation checks. Firebase custom
  claim `role` is used for authorization; tokens without that claim receive the
  least-privileged `farmer` role. Existing Firestore user profiles are checked
  for account suspension on protected requests. Firebase remains the sole
  identity provider.
- Authenticated user-profile APIs. Profiles are stored in Firestore `users`,
  and profile changes are recorded in `audit_logs`; clients cannot set their
  own role, account status, or user ID.
- Firestore-backed upload sessions and file metadata with private Supabase Storage
  signed upload/download URLs. Uploads are owner-scoped and validated by bucket,
  MIME type, and configured size limit.
- Cloud integrations are initialized on use. The API can start without credentials;
  protected Firebase and storage operations return explicit `503` errors until
  configured. Development Firestore/Auth emulators are supported.
- Firestore writes are blocked unless an emulator is configured or
  `ALLOW_PRODUCTION_WRITES=true` is explicitly set.

## Local development

From this directory:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m uvicorn app.main:app --reload
```

Open `http://127.0.0.1:8000/docs` for the development API docs. Health endpoints
work without cloud credentials. Configure `FIREBASE_WEB_API_KEY` from the Firebase
web app config to enable the REST registration/login endpoints, and configure
`GOOGLE_APPLICATION_CREDENTIALS` with
the path to a Firebase service-account JSON; its project ID is read from the
credential if `FIREBASE_PROJECT_ID` is unset. To use Firebase emulators instead,
set `FIREBASE_PROJECT_ID`, `FIRESTORE_EMULATOR_HOST`, and
`FIREBASE_AUTH_EMULATOR_HOST`. To use Supabase Storage, configure the server-only
`SUPABASE_URL` and either `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEY`.
The browser publishable/anon key is not sufficient for the backend's signed
Storage operations. Never put a service-role or secret key in a browser or
frontend environment.

Firebase CLI configuration is in this directory: `firebase.json`,
`firestore.rules`, and `firestore.indexes.json`. From `Backend`, start the
Auth and Firestore emulators with
`firebase emulators:start --only auth,firestore --project krishinest-ai`.
Deploy the Firestore rules and indexes with
`firebase deploy --only firestore:rules,firestore:indexes --project krishinest-ai`.

Run tests with `python -m pytest`.

Rate limiting is process-local in this first development deployment. Production
multi-instance deployments need a shared limiter store and explicit proxy trust
configuration before relying on IP-based limits.

## File upload flow

1. Authenticate with a Firebase ID token.
2. `POST /api/v1/files/upload-sessions` with bucket, file name, MIME type, and size.
3. Upload bytes to the returned Supabase signed URL using its returned token.
4. `POST /api/v1/files/upload-sessions/{upload_session_id}/complete`.
5. Request a short-lived URL from `GET /api/v1/files/{file_id}/download-url`, or
   delete the owner-scoped file with `DELETE /api/v1/files/{file_id}`.

The backend generates object paths; clients cannot choose another user's storage
prefix or retrieve another owner's metadata.

## Firebase authentication and user profiles

`POST /api/v1/auth/register`, `POST /api/v1/auth/login`, and
`POST /api/v1/auth/password-reset` use Firebase Authentication's email/password
REST API. The registration/login responses contain Firebase ID and refresh
tokens; send the ID token as `Authorization: Bearer <token>` to protected routes.
Passwords and Firebase credentials are never stored in Firestore. Registration
creates a Firestore user profile and audit entry. Read a profile with
`GET /api/v1/users/me` and update allowed fields with `PATCH /api/v1/users/me`.
The verified token supplies the user ID and email. Registration supports the
`farmer` and `nursery` roles; nursery registration requires business
details. The server sets the corresponding Firebase custom claim and refreshes
the ID token. Other roles cannot be selected through registration, and profile
requests cannot change a role. The submitted license number is not automatically
verified. Serve these authentication routes over HTTPS outside local development.

Existing `nursery_owner` claims and profiles remain usable. To migrate stored
profiles and Firebase custom claims to `nursery`, run
`python -m scripts.migrate_nursery_role --project-id YOUR_PROJECT` from `Backend`
for a read-only preview, then add `--apply` to update them. The configured
project must match and database writes must be enabled. Existing tokens remain
usable until refreshed. The old role definition is left in place.

Nursery photos are optional. Upload them after registration to the private
`nursery-images` bucket, complete the upload, then attach the returned file IDs
to the nursery profile. The API accepts only available nursery images owned by
the signed-in user. If a photo upload fails after account creation, sign in to
continue; the account and business details may already have been saved.

## Nursery management

The nursery dashboard, management page and schematic layout use the same
Firestore records under the authenticated owner's `users/{uid}` document.
Only `nursery` accounts can use these APIs; staff membership and shared
access are not implemented. Creating or moving a batch updates shed occupancy
in a Firestore transaction. An order is not a reservation: stock is checked
again and deducted once in the fulfillment transaction. Batch changes and
fulfillments are recorded in the batch history. Optional shed and batch photos
use the existing private Supabase upload flow and must belong to the owner.

Seed lots are stored separately under each nursery owner. Their quantities are
manually maintained in either seed counts or kilograms; saving a seedling
batch does not automatically change a lot's balance. Lot updates use a revision
number to reject stale edits and record a change history. A lot's unit is fixed
when it is created so that counts and weights are not silently converted.
Common seed types on the Seeds page are reference suggestions, not recorded
stock. Seed-lot grades are manually entered internal labels and require an
inspection date and notes; they are not an automatic assessment or official
seed certification. Optional germination and purity figures are recorded test
results rather than calculated grades.

The dashboard's germination rate is germinated seeds divided by seeds sown in
filtered active batches. Occupancy uses all active plants in the selected sheds;
pending orders and open issues are nursery-wide. The layout is schematic and
does not claim to represent measured placement. Stored irrigation plans are
manual schedules and estimates, not live automation or sensor readings.
Fertilization, transport-provider discovery, live tracking, marketplace listings
and automated recommendations are not connected to these records yet; other
existing modules may still contain sample data.

## Nursery assistant

The authenticated assistant uses the server-side `OPENROUTER_API_KEY` from
`Backend/.env`; never expose this key in frontend code or public environment
variables. Each nursery question retrieves matching guidance for the nursery,
seedlings, seeds, irrigation, digital twin, orders, growth, forecasting and
reports pages, plus relevant records scoped to the signed-in nursery owner.
Retrieved records include batches, spaces, seed lots, orders, issues, manual
irrigation plans and map structure names. Customer names, free-form notes and
precise map coordinates are not sent to OpenRouter. The assistant does not
control irrigation equipment or modify nursery records.

Firestore creates the `users` and `audit_logs` collections when the first profile
is written; Firestore does not need empty collections created ahead of time. The
`Backend/firestore.rules` file denies direct client reads and writes, so profile
APIs use the backend Admin SDK. Deploying those rules is a separate CLI operation;
the current Firebase CLI identity needs the project's
`roles/serviceusage.serviceUsageConsumer` permission before deployment can proceed.

## Firestore bootstrap

The database itself must first be enabled in the Firebase console. Run
`python -m scripts.bootstrap_firestore --project-id <project-id>` to validate
the configured service-account target without writing. Add `--apply` to create
missing role documents and a collection manifest. Existing documents are never
overwritten. The script requires `ALLOW_PRODUCTION_WRITES=true`; it does not
create a fake user or store passwords. The first authenticated profile request
creates the real `users` and `audit_logs` records.
