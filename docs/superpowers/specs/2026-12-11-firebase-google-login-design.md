# Firebase Google Login — Design

Status: Draft for approval  
Date: 2026-12-11

## Intent and why

Ngadu players must be identifiable before sessions, participation, and matchmaking
can be built. The functional specification selects Firebase Authentication with
Google sign-in and requires the Go backend to verify ID tokens. Today the app has
no authentication at all: the dashboard, matches, and header use hardcoded demo
identities, and nothing links a browser session to the `users` table.

This change delivers the authentication foundation: Google sign-in in the
browser, server-side token verification, and automatic provisioning of a
PostgreSQL user from the verified Firebase UID.

## Goals

- A visitor can sign in with Google through Firebase Authentication.
- The browser sends a Firebase ID token; the Go backend verifies signature,
  issuer, audience, and expiry through the Firebase Admin SDK.
- The first authenticated request creates the `users` row and the default
  `player_ratings` row; later requests reuse them.
- Signed-in users see their own display name in the app header and can sign out.
- The same code supports both the Firebase Auth emulator and a real Firebase
  project, selected by environment configuration.
- Protected app pages redirect signed-out visitors to `/login`.
- The public leaderboard remains viewable without signing in, as the spec
  requires for local development.

## Non-goals

- Profile editing (display name changes, avatar upload UI) and the profile page.
- Session cookies, server-side rendered authenticated content, or CSRF work.
- Organizer roles, permission management, or any authorization beyond "this
  request has a valid Firebase identity".
- Sessions, matches, matchmaking, rating updates, or wiring the demo match pages
  to real user identities.
- Production deployment, hosting, and production Firebase project setup.
- Firestore.

## Anti-goals

- Trusting a client-supplied user ID, email, or UID. Only the verified token
  identity is authoritative.
- Logging ID tokens, refresh tokens, or service-account material.
- Storing tokens in `localStorage`, URL parameters, or PostgreSQL.
- Adding Firebase configuration to `NEXT_PUBLIC_*` variables that are not
  intended to be public (the web API key and app config are public by design;
  backend credentials are not).

## Current state

- `users` already has `id uuid`, `firebase_uid text unique`, `display_name text`,
  and `created_at`; `player_ratings` already has a per-user primary key with a
  default rating of 1200. No schema change is required.
- `backend/app/server/server.go` builds Fiber routes from injected
  dependencies; `run.go` is the composition root.
- The Go backend has no auth middleware, no Firebase SDK, and reads only
  database and S3 settings.
- The frontend has no Firebase dependency, no auth provider, no login page, and
  the header renders a hardcoded "A" avatar.
- The frontend proxies only the public leaderboard through Next.js, using
  `NGADU_BACKEND_ORIGIN` and a loopback-only origin check. That pattern is the
  model for the authenticated proxy.
- Root `.env` configures Go and Compose. Next.js reads its own environment files
  from `frontend/`; root `.env` is not loaded by Next.js.

## Approaches considered

1. **ID token per request through the Next.js proxy (chosen).** The client signs
   in with the Firebase web SDK, obtains an ID token, and calls a same-origin
   Next.js route with `Authorization: Bearer <token>`. The route forwards the
   token to Go, which verifies it with the Admin SDK and provisions the user.
   This matches the spec, reuses the existing proxy pattern, avoids cookie/CSRF
   design, and keeps the backend origin private.
2. **Server-side session cookie.** Next.js verifies the token and sets an
   httpOnly session cookie. Better for SSR, but adds session transport that the
   spec leaves open, CSRF protections, and a second verification layer. Rejected
   as extra machinery without a current need.
3. **Browser calls Go directly with CORS.** Shorter path, but exposes the
   backend origin, requires CORS policy, and diverges from the existing proxy
   pattern. Rejected.

## Architecture

```
Browser ──signInWithPopup──> Firebase Auth (emulator or real project)
   │                              │
   │<──────── ID token ───────────┘
   │
   └─ GET /api/me (Bearer token)
          │
          ▼
      Next.js route handler  ── loopback origin check, no-store
          │  forwards Authorization only
          ▼
      Go GET /api/me  ── Admin SDK VerifyIDToken
          │
          ├─ identity = {uid, display name claims}
          ├─ upsert users + player_ratings (transaction)
          └─ 200 {id, display_name}
```

The Firebase JS SDK refreshes the ID token automatically. The client asks for a
fresh token with `user.getIdToken()` when calling `/api/me`.

## Backend design

### Configuration

Add to `app/config.Config`:

- `FirebaseProjectID string` from `FIREBASE_PROJECT_ID`.

`FIREBASE_AUTH_EMULATOR_HOST` is read by the Firebase Admin SDK itself; do not
duplicate it in `Config`. When `FIREBASE_PROJECT_ID` is empty, authentication is
disabled: the server still starts and serves health and leaderboard, while
`/api/me` returns `503` with a generic message.

When `FIREBASE_PROJECT_ID` is set, initialization failures (invalid service
account or missing application default credentials outside emulator mode) fail
startup with a clear log line. Emulator mode needs no credentials because the
Admin SDK uses its emulated signer.

### Verifier

New package `backend/app/auth`:

```go
type Identity struct {
    UID         string
    DisplayName string
}

type Verifier interface {
    Verify(ctx context.Context, idToken string) (Identity, error)
}
```

Concrete implementation wraps `firebase.google.com/go/v4/auth.Client` and calls
`VerifyIDToken`. The Admin SDK validates signature, issuer, audience, and expiry.
Display name resolution order: `name` claim, then `email` local part, then
`"Player"`. Trim whitespace and cap at 100 characters for the database.

The verifier returns a sentinel or typed error so the HTTP layer can distinguish
invalid/expired tokens (401) from verifier outages (503).

### Middleware and routes

- `auth.RequireUser(verifier)` reads `Authorization`, requires a case-insensitive
  `Bearer` scheme, verifies the token with a 5-second timeout, stores
  `auth.Identity` in Fiber locals, and continues.
- Missing header → `401 {"error":"authentication required"}`.
- Invalid, expired, or malformed token → `401 {"error":"invalid credentials"}`.
- Verifier not configured or verification backend unavailable →
  `503 {"error":"authentication unavailable"}`.
- `GET /api/me` uses the middleware, then calls the user provisioner and returns
  `{"id": "...", "display_name": "..."}` with `Cache-Control: no-store`.
- Rate limit `/api/me` at 30 requests/minute **per verified UID**, running after
  authentication. Requests that fail authentication are rejected before the
  limiter, and the per-UID key avoids every proxied request collapsing into one
  `127.0.0.1` bucket. A global IP limit is acceptable only if the UID key proves
  impractical.
- Keep `/api/leaderboard` and `/api/users/:id` unchanged and public.

`server.Dependencies` gains a `Verifier` and a `UserProvisioner`. The HTTP
constructor still does not read environment variables.

### User provisioning

Extend the user data-access layer with:

```go
EnsureUser(ctx context.Context, firebaseUID, displayName string) (types.UserInfo, error)
```

One transaction:

1. Insert into `users` with a fresh UUID:
   `INSERT ... ON CONFLICT (firebase_uid) DO UPDATE SET firebase_uid = EXCLUDED.firebase_uid RETURNING id, display_name`.
   The no-op update lets PostgreSQL return the existing row in one statement.
   It deliberately does not overwrite `display_name`, so future profile edits
   survive later sign-ins.
2. Insert into `player_ratings (user_id) VALUES ($1) ON CONFLICT DO NOTHING` so a
   new player starts at the schema default of 1200 with 0 wins / 0 losses.
3. Return the existing or new `{id, display_name}`.

Concurrent first requests for the same UID are safe because both statements are
idempotent.

No database migration is needed.

## Frontend design

### Dependencies

Add the `firebase` web SDK (current major) to `frontend/package.json`. No other
runtime dependency is required.

### Configuration

Next.js reads `frontend/.env.local`; root `.env` is for Go/Compose.

Add committed `frontend/.env.example` with emulator-safe placeholders:

```
NEXT_PUBLIC_FIREBASE_API_KEY=demo-api-key
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=demo-ngadu.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-ngadu
NEXT_PUBLIC_FIREBASE_APP_ID=1:000000000000:web:0000000000000000000000
# Optional. Omit to use a real Firebase project.
NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
```

`frontend/.gitignore` currently ignores all `.env*`; add a negation so
`.env.example` is tracked. `make dev-env` copies the example to
`frontend/.env.local` only when the file is missing, preserving user edits. A
missing or incomplete web config does not break `build`; the login page shows a
configuration message and disables sign-in.

### Client modules

- `app/lib/firebase.ts` — initializes the app lazily in the browser, exposes
  `getFirebaseAuth()`, and calls `connectAuthEmulator` once when the emulator host
  is set. Must not run Firebase initialization during server rendering.
- `app/lib/authErrors.ts` — pure mapping from Firebase error codes to short user
  messages (popup closed, popup blocked, unauthorized domain, provider disabled,
  network failure, generic).
- `app/components/AuthProvider.tsx` — client provider using
  `onAuthStateChanged`; exposes auth status (`loading`, `signed-out`,
  `signed-in`, `unavailable`), the Firebase user, the app profile, `signInWithGoogle`,
  `signOut`, and `getToken`.
- On sign-in, fetch `/api/me` with the fresh token. On `503`, remain signed in
  but expose no profile and let the header fall back to the Firebase display
  name; retry on the next token event. On `401`, force one token refresh
  (`getIdToken(true)`) and retry; if the retry still returns `401`, sign out and
  route to `/login` with a session-expired message rather than leaving the user
  in an app the backend rejects.
- `app/components/AuthGuard.tsx` — client component that reads `usePathname()`.
  Public paths: `/login` and `/leaderboard` (plus any future explicitly public
  pages). While auth is loading, render a small status panel. When signed out on
  a protected path, `router.replace("/login")` and render nothing. When auth is
  `unavailable` (missing/invalid Firebase web config), render an in-place
  "Sign-in is not configured" panel with a link to the public leaderboard and
  keep the header's "Sign in" link; do not redirect, to avoid a redirect loop to
  a login page that cannot work.
- `app/login/page.tsx` — "Continue with Google" button, loading state, and
  friendly error state with retry. If already signed in, redirect to `/`.
  Provide a link back to the public leaderboard.
- `app/components/AppHeader.tsx` — becomes auth-aware: signed-in users see their
  initial and display name plus a sign-out button; signed-out visitors see a
  "Sign in" link. The hardcoded demo avatar and "Alex Morgan" label are removed.
- `app/layout.tsx` — wrap the app window in `AuthProvider` and `AuthGuard`.

`AppFrame`, the leaderboard page, and the demo match pages keep their current
structure; only the header identity and route gate change.

### Next.js proxy

Add `app/api/me/route.ts`, modeled on `app/lib/server/leaderboard.ts`:

- `GET` only.
- Require `Authorization: Bearer ...`; otherwise `401` without contacting Go.
- Forward only the `Authorization` header to `${NGADU_BACKEND_ORIGIN}/api/me`.
- Reuse the loopback-only origin validation (http + `127.0.0.1`/`[::1]`, no
  credentials, path, query, or hash).
- `cache: "no-store"`, 5-second timeout, reject redirects.
- Map backend `401` → `401`; other failures → `503` with a generic message.
- Never log the token or response body.

## Local development

Two supported paths:

**Emulator (default).** `make auth-emulator` runs the Firebase Auth emulator on
port 9099 using `bunx firebase-tools` and a root `firebase.json` with project
`demo-ngadu`. Java is required by the emulator; document it as a prerequisite
for this optional target. `make dev` deliberately does not start the emulator,
so the existing `make dev` flow keeps its current prerequisites; the README
first-run instructions tell the developer to run `make auth-emulator` in a
second terminal.

Root `.env.example` ships `FIREBASE_PROJECT_ID=demo-ngadu` and
`FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099` active by default, so a fresh clone
uses the emulator path. The `make dev-env` Go helper appends these keys when they
are missing, using the same preserve-existing behavior as the S3 settings. It
never replaces a non-demo `FIREBASE_PROJECT_ID` and never adds the emulator host
when a real project ID is present, so existing real-project setups are left
alone. Because emulator mode makes the Admin SDK use its emulated signer, the
default backend starts without Google application default credentials.

**Real project.** Replace the `NEXT_PUBLIC_FIREBASE_*` values in
`frontend/.env.local` with the Firebase web app config, remove
`NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST`, set `FIREBASE_PROJECT_ID` in root
`.env`, and point `GOOGLE_APPLICATION_CREDENTIALS` at a service account with
Firebase Auth access. Enable the Google provider and authorize the app domain in
the Firebase console.

Both environments must use the same project ID on the frontend and backend.

## Error handling and security

- 401 for missing, malformed, expired, or invalid tokens; 503 for verifier or
  database outages; 500 only for unexpected handler failures without internal
  details.
- No token or service-account data in logs. Log only a generic reason or the
  verified UID when needed for diagnosis.
- `Cache-Control: no-store` on `/api/me`.
- The backend binds to loopback in development; production auth policy remains
  undecided.
- Client-supplied IDs are ignored; the UID comes only from the verified token.
- The login page must not echo raw Firebase errors or tokens.

## Testing and validation

Backend:

- Unit tests for the middleware with a fake verifier: missing header, bad token,
  valid token, verifier outage.
- Handler tests for `/api/me` with fake verifier + fake provisioner: 200 shape,
  401, 503, `Cache-Control`.
- Config test for `FIREBASE_PROJECT_ID`.
- Integration test for `EnsureUser` behind `TEST_DATABASE_URL` (creates user and
  rating; second call preserves an edited display name); skipped when the
  variable is absent, reported as skipped.
- Optional emulator integration test: create a password user through the Admin
  SDK, obtain an ID token through the emulator REST API, and verify it with the
  verifier. Run only when `FIREBASE_AUTH_EMULATOR_HOST` is reachable.

Frontend:

- `bun test` for pure helpers: config readiness, error mapping, public-path
  helper, proxy origin validation, and backend status mapping.
- `bun run lint`, `bun run typecheck`, `bun run build`.

Manual verification:

1. Start the emulator and `make dev`.
2. Open `/login`, sign in through the emulator's mock Google page.
3. Confirm the header shows the name, `users` and `player_ratings` contain the
   new Firebase UID, and reloading stays signed in.
4. Sign out; protected pages redirect to `/login`; `/leaderboard` remains
   public.
5. With a real Firebase project, repeat with a Google account.

## Documentation updates

- Root `.env.example`: `FIREBASE_PROJECT_ID`, optional
  `FIREBASE_AUTH_EMULATOR_HOST`, and a comment on `GOOGLE_APPLICATION_CREDENTIALS`.
- `README.md`: login section, emulator command, real-project setup, and the
  separation between root `.env` and `frontend/.env.local`.
- `backend/README.md`: `/api/me`, token verification, and provisioning.
- `docs/functional-spec.md`: update the current-state and authentication
  sections to reflect implemented Google sign-in and `/api/me`, and keep
  remaining gaps explicit.

## Builder-check decisions

These were flagged by an independent reviewer and settled here:

- **Default local posture.** Fresh clones default to the emulator (`demo-ngadu`),
  with the keys added by `.env.example` / `make dev-env`. Real-project setups
  are preserved. `make dev` does not launch the emulator.
- **Rate limiting behind the proxy.** Authenticate first, then limit by verified
  UID, so proxied requests do not share one loopback-IP bucket.
- **Auth unavailable state.** Show an in-place configuration panel on protected
  pages instead of redirecting to a login page that cannot work.
- **`/api/me` 401 after a valid client sign-in.** Force one token refresh and
  retry; a second 401 signs the user out with a clear message.

## Left to the builder

- Exact Fiber middleware file layout and the error sentinel names.
- Whether the provisioner lives on `dal.Users` or a small new type, and the
  minimal transaction interface.
- Exact login page markup and CSS within the existing visual language.
- Whether the optional emulator integration test is worth the setup cost.
- Version pinning for the Firebase web SDK and Go Admin SDK.
