# Firebase Google Login Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let players sign in with Google through Firebase Authentication, verify their ID token in the Go backend, and provision a PostgreSQL user from the verified UID.

**Architecture:** The browser signs in with the Firebase web SDK and sends `Authorization: Bearer <idToken>` to a same-origin Next.js `/api/me` route. That route forwards only the token to Go, where Firebase Admin SDK middleware verifies it and a handler upserts `users` plus `player_ratings` in one transaction. The frontend gates app pages behind an auth provider and guard, while `/login` and `/leaderboard` stay public.

**Tech Stack:** Next.js 16.4.6, React 19.3, TypeScript, Bun 1.4.3, Firebase web SDK 13.x; Go 1.26, Fiber v3.6.1, pgx v5, Firebase Admin Go SDK v4.23; PostgreSQL 18; Firebase Auth emulator for local development.

**Spec:** `docs/superpowers/specs/2026-12-11-firebase-google-login-design.md`

## Global Constraints

- Keep rendering/browser interaction in Next.js and authoritative rules in Go.
- No database migration: `users` and `player_ratings` already exist.
- Use `FIREBASE_PROJECT_ID` (backend) and `NEXT_PUBLIC_FIREBASE_*` (frontend). The Firebase web API key is public; backend credentials are not.
- Never log ID tokens, refresh tokens, or service-account material.
- Never trust a client-supplied UID or email; use only the verified token identity.
- `/login` and `/leaderboard` are public; other pages require sign-in.
- Root `.env` configures Go/Compose; Next.js reads `frontend/.env.local`.
- Keep `/api/leaderboard` and `/api/users/:id` behavior unchanged.
- Bun is 1.4.3; Go is 1.26.0 or compatible; do not add unrelated dependencies.
- Backend checks: `make test-backend`, `make vet-backend`. Frontend checks: `make lint`, `make typecheck`, `make build`, plus `bun run --cwd frontend test`.
- On this machine Go is available through WSL (`wsl -e sh -lc '...'`) if it is absent from the Windows PATH.

## Review Focus

- A cancelled or blocked Google popup must leave the visitor signed out, show a friendly message, and allow retry (Task 6 tests error mapping).
- An expired/revoked token on `/api/me` must force one refresh, then sign out instead of looping or leaving a broken session (Task 6 tests `fetchProfile`).
- Backend or database `503` after sign-in must leave the user signed in with a degraded profile, never a redirect loop (Tasks 4 and 6 test 503 mapping and `ProfileUnavailable`).
- Two concurrent first sign-ins for the same UID must produce exactly one `users` row and one rating row (Task 3 tests concurrent provisioning).
- A frontend/backend project-ID mismatch surfaces as a second `401` and a clean sign-out, not an infinite retry (Task 6 tests the retry sequence).

---

### Task 1: Backend verifier contract and auth middleware

**Files:**
- Create: `backend/app/auth/auth.go`
- Create: `backend/app/auth/middleware.go`
- Test: `backend/app/auth/middleware_test.go`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `type Identity struct { UID string; DisplayName string }`
  - `type Verifier interface { Verify(ctx context.Context, idToken string) (Identity, error) }`
  - `var ErrInvalidToken = errors.New("invalid token")`
  - `var ErrUnavailable = errors.New("authentication unavailable")`
  - `func RequireUser(v Verifier) fiber.Handler`
  - `func IdentityFrom(c fiber.Ctx) (Identity, bool)`

- [ ] **Step 1: Write the failing middleware tests**

Create `backend/app/auth/middleware_test.go` with a `stubVerifier` that records the token and returns a configurable `(Identity, error)`. Assertions:

- No header, `Basic abc`, and `Bearer` with no token each return `401` and the body does not contain the token.
- A verifier returning `ErrInvalidToken` returns `401`.
- A valid token reaches the handler; `IdentityFrom` returns UID `firebase-user-1` and display name `Avery`.
- A `nil` verifier returns `503`.
- A verifier returning `errors.New("key service offline")` returns `503`.
- The middleware calls the verifier with the token from `Bearer firebase-token`.

Use `httptest.NewRequest` and `app.Test`, matching `backend/app/services/users_test.go`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && go test ./app/auth -run TestRequireUser -v`
Expected: FAIL because the package does not exist.

- [ ] **Step 3: Implement the contract and middleware**

`auth.go`: the types, sentinels, and a private locals key `"auth.identity"` with `IdentityFrom`.

`middleware.go`: trim the `Authorization` header, split into exactly two fields, compare the scheme case-insensitively to `bearer`, reject an empty token, run `Verify` under a 5-second `context.WithTimeout`, map `ErrInvalidToken` to `401`, any other error to `503`, and store the identity before `c.Next()`. Set `WWW-Authenticate: Bearer` on `401`. Response bodies are `{"error":"authentication required"}`, `{"error":"invalid credentials"}`, and `{"error":"authentication unavailable"}`. Do not echo the token or the underlying error.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && go test ./app/auth -run TestRequireUser -v`
Expected: PASS for every case above.

- [ ] **Step 5: Commit**

```bash
git add backend/app/auth
git commit -m "feat(backend): add auth identity contract and bearer middleware"
```

---

### Task 2: Firebase Admin verifier adapter

**Files:**
- Modify: `backend/go.mod`, `backend/go.sum`
- Create: `backend/app/auth/firebase.go`
- Test: `backend/app/auth/firebase_test.go`

**Interfaces:**
- Consumes: `Verifier`, `Identity`, `ErrInvalidToken`, `ErrUnavailable` from Task 1.
- Produces: `func NewFirebaseVerifier(ctx context.Context, projectID string) (Verifier, error)`.

- [ ] **Step 1: Add the Admin SDK**

Run from `backend`: `go get firebase.google.com/go/v4@v4.23.0`, then `go mod tidy`.
Expected: `firebase.google.com/go/v4` appears in `go.mod`; no unrelated version changes beyond its transitive requirements.

- [ ] **Step 2: Write the failing adapter tests**

`firebase_test.go` defines a fake `tokenClient`:

```go
type tokenClient interface {
    VerifyIDToken(context.Context, string) (*firebaseauth.Token, error)
}
```

Test `TestDisplayNameFallsBackFromClaims` with `displayName(claims)`:
- `{"name":"  Avery Demo  "}` → `"Avery Demo"`.
- `{"email":"avery@example.com"}` → `"avery"`.
- `{}` → `"Player"`.
- `{"name":"   "}` → `"Player"`.
- A 120-character name → 100 characters.

Test `TestVerifyReturnsIdentityAndMapsClientFailures`:
- Fake returns `&firebaseauth.Token{UID:"uid-1", Claims: map[string]any{"name":"Avery"}}` → `Identity{UID:"uid-1", DisplayName:"Avery"}`.
- Fake returns `errors.New("key service offline")` → `errors.Is(err, ErrUnavailable)`.
- Fake returns `context.DeadlineExceeded` → `errors.Is(err, ErrUnavailable)`.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd backend && go test ./app/auth -run 'TestDisplayName|TestVerify' -v`
Expected: FAIL because `displayName`, `tokenClient`, and the adapter are undefined.

- [ ] **Step 4: Implement the adapter**

`NewFirebaseVerifier` calls `firebase.NewApp(ctx, &firebase.Config{ProjectID: projectID})` then `app.Auth(ctx)` and returns a `firebaseVerifier{client: client}`. `Verify` calls `VerifyIDToken`; on error, return `ErrInvalidToken` when `firebaseauth.IsIDTokenInvalid`, `IsIDTokenExpired`, or `IsIDTokenRevoked` is true, otherwise `ErrUnavailable`. The Admin SDK reads `FIREBASE_AUTH_EMULATOR_HOST` itself; do not duplicate it.

`displayName` reads `name`, then the `email` local part, trims, falls back to `"Player"`, and truncates to 100 runes.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd backend && go test ./app/auth -v`
Expected: PASS for all auth tests.

- [ ] **Step 6: Commit**

```bash
git add backend/go.mod backend/go.sum backend/app/auth
git commit -m "feat(backend): verify Firebase ID tokens with the admin SDK"
```

---

### Task 3: User provisioning in the data-access layer

**Files:**
- Modify: `backend/app/dal/users.go`
- Test: `backend/app/dal/users_test.go`

**Interfaces:**
- Consumes: existing `types.UserInfo` and the schema from `backend/migrations`.
- Produces:
  - `type Beginner interface { Begin(context.Context) (pgx.Tx, error) }`
  - `type Provisioner struct { ... }`
  - `func NewProvisioner(db Beginner) *Provisioner`
  - `func (p *Provisioner) EnsureUser(ctx context.Context, firebaseUID, displayName string) (types.UserInfo, error)`

- [ ] **Step 1: Write the failing integration tests**

`backend/app/dal/users_test.go` uses `testdb.Open(t)` and skips without `TEST_DATABASE_URL`:

- `TestEnsureUserCreatesProfileAndRating`: first call returns a non-empty UUID and the supplied name; `SELECT count(*) FROM users WHERE firebase_uid=$1` is 1; `player_ratings` has one row with `rating=1200`, `wins=0`, `losses=0`.
- `TestEnsureUserPreservesEditedDisplayName`: call with `"Avery"`, update the row's `display_name` to `"Edited"`, call again with `"Avery From Google"`; returned and stored name is `"Edited"`; user count stays 1.
- `TestEnsureUserConcurrentFirstSignIn`: run two `EnsureUser` calls for the same new UID in goroutines; both succeed; user count is 1 and rating count is 1.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && go test ./app/dal -run TestEnsureUser -v`
Expected: FAIL because `NewProvisioner` and `EnsureUser` are undefined (or SKIP without a database; report the skip).

- [ ] **Step 3: Implement `EnsureUser`**

Start a transaction from the injected `Beginner`. Execute:

```sql
INSERT INTO users (id, firebase_uid, display_name)
VALUES ($1, $2, $3)
ON CONFLICT (firebase_uid) DO UPDATE SET firebase_uid = EXCLUDED.firebase_uid
RETURNING id::text, display_name
```

Use `github.com/google/uuid` (`uuid.NewString()`) for the ID. Then run
`INSERT INTO player_ratings (user_id) VALUES ($1) ON CONFLICT DO NOTHING`.
Commit, or roll back on any error. Do not overwrite `display_name` for an
existing user.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && go test ./app/dal -run TestEnsureUser -v`
Expected: PASS with `TEST_DATABASE_URL`; otherwise SKIP, reported explicitly.

- [ ] **Step 5: Commit**

```bash
git add backend/app/dal
git commit -m "feat(backend): provision users and default ratings on first sign-in"
```

---

### Task 4: `/api/me` service and route

**Files:**
- Create: `backend/app/services/me.go`
- Create: `backend/app/routes/me.go`
- Test: `backend/app/routes/me_test.go`

**Interfaces:**
- Consumes: `auth.IdentityFrom`, `auth.RequireUser`, `auth.Verifier` (Task 1), and `types.UserInfo`.
- Produces:
  - `type UserProvisioner interface { EnsureUser(ctx context.Context, firebaseUID, displayName string) (types.UserInfo, error) }`
  - `func GetMe(users UserProvisioner) fiber.Handler`
  - `func MeRoutes(app fiber.Router, verifier auth.Verifier, users services.UserProvisioner)`

- [ ] **Step 1: Write the failing route tests**

`backend/app/routes/me_test.go` builds `fiber.New()`, registers `MeRoutes` with a fake verifier and fake provisioner, and asserts:

- Valid `Bearer token` → `200`, body `{"id":"user-1","display_name":"Avery"}`, `Cache-Control: no-store`, provisioner received UID `uid-1` and name `Avery`.
- No header → `401`.
- Verifier returns `auth.ErrInvalidToken` → `401`.
- Verifier returns a generic error → `503`.
- Provisioner returns `errors.New("database offline")` → `503`, and the body does not contain `"database offline"`.
- Rate limiting is per UID: 31 requests with token `uid-a` produce at least one `429`; a following request with token `uid-b` returns `200`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && go test ./app/routes -run TestMe -v`
Expected: FAIL because `MeRoutes` and `GetMe` are undefined.

- [ ] **Step 3: Implement the handler and route**

`GetMe` reads the identity from locals (defensive `401` if absent), calls
`EnsureUser` with a 3-second timeout, returns `503 {"error":"profile unavailable"}`
on error, and otherwise returns the user JSON with `Cache-Control: no-store`.

`MeRoutes` registers the route directly:
`app.Get("/api/me", auth.RequireUser(verifier), limiter.New(limiter.Config{Max: 30, Expiration: time.Minute, KeyGenerator: func(c fiber.Ctx) string { ... }}), services.GetMe(users))`.
The key is the verified UID (falling back to `c.IP()`). Run the limiter after
authentication so `IdentityFrom` is populated.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && go test ./app/routes -run TestMe -v`
Expected: PASS for all cases.

- [ ] **Step 5: Commit**

```bash
git add backend/app/services/me.go backend/app/routes/me.go backend/app/routes/me_test.go
git commit -m "feat(backend): add authenticated profile endpoint"
```

---

### Task 5: Config and composition-root wiring

**Files:**
- Modify: `backend/app/config/config.go`
- Modify: `backend/app/config/config_test.go`
- Modify: `backend/app/server/server.go`
- Modify: `backend/app/server/run.go`
- Modify: `backend/app/server/server_test.go`

**Interfaces:**
- Consumes: `auth.NewFirebaseVerifier`, `auth.Verifier`, `dal.NewProvisioner`, `services.UserProvisioner`, `routes.MeRoutes`.
- Produces: `Config.FirebaseProjectID string`; `Dependencies{Verifier auth.Verifier; Provisioner services.UserProvisioner}`; `/api/me` registered in `server.New`.

- [ ] **Step 1: Write the failing config and server tests**

In `config_test.go`, set `FIREBASE_PROJECT_ID=test-project` and assert `Load().FirebaseProjectID == "test-project"`; unset it and assert the empty string is accepted.

In `server_test.go`, build `New(Dependencies{Leaderboard: ladder{}, Ready: ...})` and assert `GET /api/me` returns `503` when no verifier is configured, while `GET /api/leaderboard` still returns `200`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && go test ./app/config ./app/server -v`
Expected: FAIL because `FirebaseProjectID` and the new dependency fields are undefined.

- [ ] **Step 3: Implement config and wiring**

`config.Load` reads optional `FIREBASE_PROJECT_ID` into `Config.FirebaseProjectID`.
Empty means auth is disabled.

`server.Dependencies` gains `Verifier` and `Provisioner`; `New` calls
`routes.MeRoutes(app, deps.Verifier, deps.Provisioner)`.

In `run.go`, when `cfg.FirebaseProjectID != ""`, construct the Firebase verifier
and return the startup error if construction fails; otherwise pass `nil`.
Always pass `dal.NewProvisioner(db)`. Keep the existing leaderboard, users, and
photo wiring untouched.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && go test ./app/config ./app/server -v`
Expected: PASS.

- [ ] **Step 5: Run the backend suite**

Run: `make test-backend` and `make vet-backend`
Expected: PASS; database-dependent tests may SKIP without `TEST_DATABASE_URL`.

- [ ] **Step 6: Commit**

```bash
git add backend/app/config backend/app/server
git commit -m "feat(backend): wire Firebase auth into server startup"
```

---

### Task 6: Frontend auth helpers and profile client

**Files:**
- Modify: `frontend/package.json`, `frontend/bun.lock`
- Create: `frontend/app/lib/firebaseConfig.ts`
- Create: `frontend/app/lib/authErrors.ts`
- Create: `frontend/app/lib/authRoutes.ts`
- Create: `frontend/app/lib/me.ts`
- Test: `frontend/app/lib/auth.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `type FirebaseWebConfig = { apiKey: string; authDomain: string; projectId: string; appId: string; emulatorHost: string | null }`
  - `function readFirebaseConfig(env?: Record<string, string | undefined>): FirebaseWebConfig | null`
  - `function authErrorMessage(code: string | undefined): string`
  - `function isPublicPath(pathname: string): boolean`
  - `class ProfileUnauthorized extends Error`, `class ProfileUnavailable extends Error`
  - `type Profile = { id: string; display_name: string }`
  - `function fetchProfile(getToken: (forceRefresh: boolean) => Promise<string>, fetcher?: typeof fetch): Promise<Profile>`

- [ ] **Step 1: Add the Firebase web SDK**

Run: `bun add --cwd frontend firebase@13.5.0`
Expected: `firebase` in `frontend/package.json` dependencies and `frontend/bun.lock` updated.

- [ ] **Step 2: Write the failing helper tests**

Create `frontend/app/lib/auth.test.ts` using `node:test` and `node:assert/strict`, matching `leaderboard.test.ts`:

- `readFirebaseConfig` returns the five fields from complete env input, trims values, and returns `null` when any required key is missing or blank; `emulatorHost` is `null` when absent.
- `authErrorMessage` maps `auth/popup-closed-by-user`, `auth/popup-blocked`, `auth/unauthorized-domain`, `auth/operation-not-allowed`, and `auth/network-request-failed` to distinct non-empty messages, and unknown/undefined to a generic retry message.
- `isPublicPath` is true for `/login`, `/login/`, `/leaderboard`, and `/leaderboard/anything`; false for `/`, `/matches`, and `/profile`.
- `fetchProfile` with a fake `fetch`:
  - Returns `{id, display_name}` on `200`.
  - On first `401`, calls `getToken(true)` once and retries; success returns the profile.
  - On a second `401`, throws `ProfileUnauthorized`.
  - On `503`, throws `ProfileUnavailable`.
  - Sends `Authorization: Bearer <token>` and `cache: "no-store"`.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `bun run --cwd frontend test`
Expected: FAIL because the helper modules do not exist.

- [ ] **Step 4: Implement the helpers**

`firebaseConfig.ts` reads `NEXT_PUBLIC_FIREBASE_API_KEY`, `_AUTH_DOMAIN`, `_PROJECT_ID`, `_APP_ID`, and optional `_AUTH_EMULATOR_HOST`; trim, require all four, and return `null` otherwise.

`authErrors.ts` returns short English messages matching the app's voice, with a generic "Sign-in didn't complete. Please try again." fallback.

`authRoutes.ts` treats `/login` and `/leaderboard` (with optional trailing path) as public.

`me.ts` performs the token/refresh sequence described above against same-origin `/api/me`; it never logs the token.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `bun run --cwd frontend test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add frontend/package.json frontend/bun.lock frontend/app/lib
git commit -m "feat(frontend): add Firebase config and profile client helpers"
```

---

### Task 7: Next.js `/api/me` proxy

**Files:**
- Create: `frontend/app/lib/server/me.ts`
- Create: `frontend/app/api/me/route.ts`
- Test: `frontend/app/lib/meProxy.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `function serveMe(authorization: string | null, config: { origin?: string }, fetcher?: typeof fetch): Promise<Response>`; `GET` route at `/api/me`.

- [ ] **Step 1: Write the failing proxy tests**

`meProxy.test.ts` mirrors `leaderboard.test.ts`:

- `null`, `""`, `"Basic abc"`, and `"Bearer "` return `401` without calling the fetcher.
- A non-loopback or malformed origin returns `503` without calling the fetcher.
- A valid request calls `http://127.0.0.1:8080/api/me` with `cache: "no-store"`, `redirect: "error"`, and the exact `Authorization` header.
- A `200` response is passed through with `Cache-Control: no-store`.
- Backend `401` maps to `401`; backend `500` maps to `503`; neither leaks the upstream body.
- The token never appears in the returned error body.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun run --cwd frontend test`
Expected: FAIL because `serveMe` is undefined.

- [ ] **Step 3: Implement the proxy and route**

Copy the origin-validation shape from `frontend/app/lib/server/leaderboard.ts`: http, hostname `127.0.0.1` or `[::1]`, no credentials/path/query/hash. Forward only `Authorization`. Use a 5-second `AbortSignal.timeout`, `cache: "no-store"`, and `redirect: "error"`.

`app/api/me/route.ts` awaits `connection()`, reads `request.headers.get("authorization")`, and calls `serveMe` with `process.env.NGADU_BACKEND_ORIGIN`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun run --cwd frontend test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/app/lib/server/me.ts frontend/app/lib/meProxy.test.ts frontend/app/api/me
git commit -m "feat(frontend): proxy authenticated profile requests to Go"
```

---

### Task 8: Firebase client, auth provider, guard, login page, and header

**Files:**
- Create: `frontend/app/lib/firebase.ts`
- Create: `frontend/app/components/AuthProvider.tsx`
- Create: `frontend/app/components/AuthGuard.tsx`
- Create: `frontend/app/login/page.tsx`
- Modify: `frontend/app/components/AppHeader.tsx`
- Modify: `frontend/app/layout.tsx`
- Modify: `frontend/app/globals.css`

**Interfaces:**
- Consumes: `readFirebaseConfig`, `authErrorMessage`, `isPublicPath`, `fetchProfile`, `ProfileUnauthorized`, `ProfileUnavailable` (Task 6).
- Produces:
  - `function getFirebaseAuth(): Auth | null`
  - `useAuth(): { status: "loading" | "signed-out" | "signed-in" | "unavailable"; user: User | null; profile: Profile | null; notice: string | null; signInWithGoogle(): Promise<void>; signOut(): Promise<void> }`
  - `AuthProvider`, `AuthGuard` default exports.

- [ ] **Step 1: Implement the browser-only Firebase module**

`app/lib/firebase.ts` starts with `"use client"`. Lazily call `initializeApp` once via `getApps()`, return `null` when `readFirebaseConfig()` is null, and call `connectAuthEmulator(auth, "http://" + emulatorHost, { disableWarnings: true })` exactly once when configured. Catch initialization errors and return `null` so the provider reports `unavailable` instead of crashing. Never initialize during server rendering.

- [ ] **Step 2: Implement `AuthProvider`**

State machine:

- Config missing → `unavailable`.
- Before the first `onAuthStateChanged` callback → `loading`.
- No user → `signed-out`.
- User present → `signed-in`; call `fetchProfile((force) => user.getIdToken(force))` and store the result.
- `ProfileUnavailable` → stay signed-in with `profile: null`.
- `ProfileUnauthorized` → `signOut(auth)`, set status `signed-out`, and set `notice` to "Your session expired. Please sign in again."
- `signInWithGoogle` uses `signInWithPopup(auth, new GoogleAuthProvider())`; map failures through `authErrorMessage` into `notice`.
- Clean up the auth subscription and ignore late results after unmount.

- [ ] **Step 3: Implement `AuthGuard`**

Read `usePathname()`. Public path → render children immediately. `loading` → a small status panel. `unavailable` → an in-place "Sign-in is not configured" panel with a link to `/leaderboard` and no redirect. `signed-out` → `router.replace("/login")` in an effect and render nothing. `signed-in` → children.

- [ ] **Step 4: Build the login page and header**

`/login` is a client page. Signed-in visitors redirect to `/`. `unavailable` shows configuration guidance and no active button. Otherwise it shows the brand, a "Continue with Google" button, the `notice`/error message with `role="alert"`, a retry affordance, and a link to the public leaderboard. Disable the button while a popup is pending; prevent double submission.

`AppHeader` becomes a client component. Signed-in: initial from `profile?.display_name` or the Firebase user, the name, and a "Sign out" button. Signed-out/unavailable: a "Sign in" link to `/login`. Keep the existing `neutral` prop and visual structure.

Add focused CSS for `.login-panel`, `.login-error`, `.auth-actions`, `.auth-name`, and `.signout-button` using the existing color/spacing variables.

- [ ] **Step 5: Wire the layout**

`app/layout.tsx` wraps the app window in `<AuthProvider><AuthGuard>{children}</AuthGuard></AuthProvider>`. Keep the font, metadata, and markup otherwise unchanged.

- [ ] **Step 6: Run frontend checks**

Run: `bun run lint`, `bun run typecheck`, `bun run build`, `bun run --cwd frontend test`
Expected: all PASS. A missing Firebase config must not break the build; the login page shows the unavailable state instead.

- [ ] **Step 7: Commit**

```bash
git add frontend/app/lib/firebase.ts frontend/app/components/AuthProvider.tsx frontend/app/components/AuthGuard.tsx frontend/app/login frontend/app/components/AppHeader.tsx frontend/app/layout.tsx frontend/app/globals.css
git commit -m "feat(frontend): add Google sign-in, auth guard, and account header"
```

---

### Task 9: Local environment, emulator, and documentation

**Files:**
- Modify: `.env.example`
- Create: `frontend/.env.example`
- Modify: `frontend/.gitignore`
- Create: `firebase.json`
- Modify: `Makefile`
- Modify: `backend/internal/devenv/configure.go`
- Modify: `backend/internal/devenv/configure_test.go`
- Modify: `README.md`
- Modify: `backend/README.md`
- Modify: `docs/functional-spec.md`

**Interfaces:**
- Consumes: nothing from earlier tasks beyond the env names they document.
- Produces: `make auth-emulator`; `make dev-env` adds Firebase defaults to root `.env` and copies `frontend/.env.example` to `frontend/.env.local` when missing.

- [ ] **Step 1: Write failing dev-env tests**

Extend `configure_test.go`:

- A root `.env` missing Firebase keys gains `FIREBASE_PROJECT_ID=demo-ngadu` and `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099` from the defaults map.
- An existing `FIREBASE_PROJECT_ID=real-project` is preserved and no emulator host is added.
- A second `Configure` call is byte-for-byte idempotent.
- Existing comments, credentials, and unrelated keys are preserved.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && go test ./internal/devenv -v`
Expected: FAIL because the Firebase keys are not managed.

- [ ] **Step 3: Implement env preparation**

Extend `devenv.Configure` to append `FIREBASE_PROJECT_ID` and
`FIREBASE_AUTH_EMULATOR_HOST` only when absent, using the existing
plain-value encoder. Never replace a present project ID. Add the emulator host
only when the resulting project ID is `demo-ngadu`.

`.env.example` gains:

```
FIREBASE_PROJECT_ID=demo-ngadu
# Optional: set by local setup; omit for a real Firebase project.
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
# GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/service-account.json
```

Create `frontend/.env.example` with the emulator-safe web config from the design
doc. Change `frontend/.gitignore` from `.env*` to allow `!.env.example`.

- [ ] **Step 4: Add the emulator command**

Create root `firebase.json` with the auth emulator on `127.0.0.1:9099`, UI on
`4000`, and `singleProjectMode: true`.

In the Makefile add `FIREBASE_PROJECT ?= demo-ngadu` and:

```make
auth-emulator:
	$(BUN) x firebase-tools emulators:start --only auth --project $(FIREBASE_PROJECT)
```

Add `frontend/.env.local` as a file target that copies the example when missing,
make `dev-env` depend on it, and add the new target to `help`. Do not add the
emulator to `dev`.

- [ ] **Step 5: Update documentation**

Root README: first-run flow (`make auth-emulator` in a second terminal), emulator vs real project, the root/frontend env split, and that Java is required only for the emulator. Backend README: `/api/me` contract, 401/503 behavior, provisioning, `FIREBASE_PROJECT_ID`, and emulator mode. Functional spec: update the current-state/auth sections to say Google sign-in and `/api/me` are implemented; keep profiles, sessions, authorization, and production explicitly incomplete.

- [ ] **Step 6: Verify**

Run: `make help`, `make dev-env`, `cd backend && go test ./internal/devenv -v`, `git diff --check`.
Expected: help lists `auth-emulator`; dev-env creates missing frontend env and appends Firebase keys without changing existing settings; tests PASS.

- [ ] **Step 7: Commit**

```bash
git add .env.example frontend/.env.example frontend/.gitignore firebase.json Makefile backend/internal/devenv README.md backend/README.md docs/functional-spec.md
git commit -m "chore: document and configure local Firebase Google login"
```

---

## Final validation

- [ ] `make check` (frontend lint/typecheck/build + Go tests/vet).
- [ ] `bun run --cwd frontend test`.
- [ ] `make dev-env` on a copy of `.env.example`, confirming idempotence.
- [ ] Emulator path: `make auth-emulator`, `make dev`, sign in at `/login`, confirm the header, `users`, and `player_ratings` rows, reload persistence, sign-out redirect, and public `/leaderboard`.
- [ ] Report every skipped check explicitly, especially database tests without `TEST_DATABASE_URL` and any check blocked by missing Go/Java/Docker.
