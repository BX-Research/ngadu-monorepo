# Ngadu Functional Specification

Status: Draft for review

Date: 2026-10-13

## 1. Purpose

Build Ngadu, a web app that helps friends organize badminton sessions and create match pairings. Players sign in with Google and use phone or desktop browsers. Success means an organizer can arrange a session, identify players, and publish pairings that players can view.

## 2. Confirmed architecture

| Area | Choice | Responsibility |
| --- | --- | --- |
| Repository | Monorepo | Frontend, backend, and documentation in one Git repository |
| Frontend | Next.js, React, TypeScript | Pages, navigation, rendering, browser interaction |
| Frontend tooling and runtime | Bun | Dependencies and running the Next.js server |
| Backend language | Go | Separate API service and authoritative application rules |
| HTTP framework | Fiber v3 | Routing, HTTP handlers, and server lifecycle |
| Authentication | Firebase Authentication | Google login and user identity |
| Application database | PostgreSQL | Profiles, global ratings, sessions, matches |
| Schema migrations | Goose as a Go library | Versioned SQL migrations under backend/migrations |
| Development file storage | SeaweedFS | Uploaded files when uploads are included |
| Local infrastructure | Docker and Docker Compose | Local PostgreSQL; Next.js and Go run on the host for development |

The backend will be a separate Go service. Fiber v3 is the selected HTTP framework. The API database library and production build/deployment configuration remain undecided. Production hosting and storage remain undecided.

Firebase manages login identities. PostgreSQL stores application data linked to the verified Firebase UID. Firebase Authentication does not require Firestore. The Go backend must securely verify Firebase ID tokens.

## 3. Monorepo organization and current state

| Directory | Purpose | Current state |
| --- | --- | --- |
| frontend | Frontend with its own package manifest and Bun lockfile | Database-backed local leaderboard; dashboard/matches remain demo flows |
| backend | Separate Go backend | Health/readiness server, local user lookup, public leaderboard, verified Google identity (`/api/me`), and development seeder; broader protected endpoints pending |
| docs | Functional specification | Maintained in Markdown |

Root Bun scripts delegate to the frontend; the Makefile also provides Go and local database commands. Each service keeps its own toolchain. Sharing one repository does not require a JavaScript workspace or an extra build orchestrator.

The Go backend provides operational health/readiness endpoints. Goose SQL migrations define the current minimal schema. A separate development seeder inserts fixture data. Migrations run through a Go program under backend/scripts; no standalone Goose installation is required. Development fixtures live in backend/seeds/dev.sql and run through psql inside the local Compose database container. Docker Compose runs local PostgreSQL. A local development GET /api/users/{id} endpoint queries a user by application UUID and returns id, firebase_uid, display_name, and created_at. It returns 400 for invalid UUIDs, 404 for missing users, and 503 for database failures. This inspection endpoint has no authentication or application authorization checks; Firebase integration and protected application API endpoints remain unimplemented; the dashboard and match pages use demo data. A local-only leaderboard now reads seeded PostgreSQL ratings and private SeaweedFS S3 photos through Go and a same-origin Next.js proxy. Google sign-in through Firebase Authentication is implemented: the frontend obtains an ID token, the Go backend verifies it with the Firebase Admin SDK, and `GET /api/me` provisions or reuses the PostgreSQL profile. The following sections describe proposed application behavior unless they mark an item as implemented.

## 4. Proposed first release

The following scope needs confirmation:

- One global player ladder.
- Player profiles with display names and optional skill levels.
- Sessions with date, time, venue, and participants.
- Players joining or leaving open sessions.
- Organizers generating, reviewing, and publishing match pairings.
- Players viewing published pairings.
- Manual refresh initially unless automatic updates are required.

Payments, receipt uploads, chat, tournaments, production rankings, notifications, and automatic email invitations are deferred. Score recording and custom profile uploads are optional extensions. SeaweedFS is selected for development but does not itself require an upload feature in the first release.

## 5. Users and permissions

The current leaderboard is globally visible in local development. Google sign-in
is implemented for identifying players through a verified Firebase UID.
Broader protected profile edits and session actions will verify identity and the
permissions required by the action; those operations remain unimplemented.

Player and organizer capabilities for sessions remain proposed. Organizers may
manage sessions and publish pairings; how organizer privileges are assigned is
still an open choice. No role schema or permission-management UI is implemented.
Hiding a button is not an authorization check.

## 6. Authentication and profiles

### Google sign-in (implemented)

1. The user chooses “Continue with Google.”
2. The frontend completes sign-in through Firebase Authentication.
3. Protected API requests carry a Firebase ID token.
4. The backend verifies signature, issuer, audience, and expiry and identifies the user by the verified UID.
5. Signed-in players enter the app.

Cancelling login leaves the user signed out. Failures show a useful message and allow retry. The frontend may refresh an expired token through Firebase; if authentication cannot be restored, the user signs in again. Signing out clears protected data from the current view.

If `/api/me` returns 503 or the network fails, the player stays signed in and
can choose **Retry now**. Automatic retries wait 1, 2, 4, 8, and 16 seconds,
then 60 seconds between attempts. A retry due in a hidden tab waits until the
tab becomes visible. Retries stop on success, sign-out, or account change.
An open leaderboard refreshes when the profile loads.

A client-supplied user ID or email is not proof of identity. The Firebase UID, rather than email, links the identity to PostgreSQL.

### Player profiles

Profiles contain an application ID, unique Firebase UID, and display name. Skill level is proposed; its scale and effect on matchmaking remain undecided.

Avatars use the derived object key `avatars/{userId}.jpg`; no photo key is stored
in PostgreSQL. Missing or unavailable objects show the SVG placeholder. The
backend normalization/upload pipeline accepts JPEG, PNG, GIF, and WebP, checks
10 MiB and 25-million-pixel limits, applies JPEG orientation, center-crops/resizes
to 512×512, flattens transparency onto white, and re-encodes JPEG at quality 85
without source metadata. An HTTP upload endpoint and profile-upload UI remain
unimplemented; an authenticated caller must authorize the user ID before using
the pipeline.

## 7. Global leaderboard

One application-wide ladder ranks players by their stored rating. Each user can
have at most one rating record containing rating, wins, losses, and updated time.
The API returns the top 10 by rating descending and user UUID ascending, with
sequential ranks and the total number of ranked players.

`GET /api/leaderboard` in Go is available by default and is forwarded by the
same-origin Next.js `/api/leaderboard` endpoint. Responses contain
`total_players` and `players`; each player includes rank, user ID, display name,
rating, wins, losses, and an optional 15-minute signed S3 photo URL. Object keys
and storage credentials remain server-side. Reads use no leaderboard caching.

The page provides loading, empty, retryable error, and success states, supports
zero to three podium players, and displays a local default picture if a photo
is absent or fails to load. Database failures return 503; empty standings return
200 with an empty array.

The migration deliberately resets old ratings, as requested by the user.
`make seed` restores the shared baseline of 24 fictional players and 24 global
rating records. Profiles survive migration; later seed
reruns preserve edits to profiles, ratings, and existing photo objects.
The reset migration is forward-only because discarded records cannot be
reconstructed by rollback. Historical migrations remain unchanged.

The leaderboard read API remains public and unauthenticated. Firebase ID-token
verification is implemented for `GET /api/me`; application permissions for
future protected operations remain unimplemented.
Seasons, separate match-format ladders, score-driven rating updates, upload APIs/UI,
and dashboard/match-page integration remain outside this implementation. Demo
match results in browser storage do not update global ratings.

## 8. Sessions and participation

An organizer creates a session with a title, start date and time, timezone, and venue. Optional capacity and court count need confirmation. Store the start instant and session timezone and display the timezone clearly.

Players can join or leave open sessions. Repeated requests do not duplicate participation, and concurrent joins cannot exceed configured capacity. Full sessions show an explanation; waitlists are deferred. Organizers can manage participation on players' behalf.

| State | Proposed behavior |
| --- | --- |
| Open | Players join or leave; organizers prepare and publish pairings |
| Active | Roster locked; pairings visible |
| Completed | Session and pairing history read-only |
| Cancelled | Cancellation visible; joining and play blocked |

Only organizers change state. Starting requires published pairings. Completing an active session or cancelling an open or active session preserves history. Reopening and corrections to active rosters need explicit policies.

## 9. Matchmaking

The proposed workflow separates generating drafts from publishing pairings. The algorithm is undecided.

### Generate a draft

An organizer requests pairings for the current roster. The backend returns assignments and explicitly identifies resting or unassigned players. Each round must satisfy these constraints:

- Only eligible session participants appear.
- No player appears in multiple simultaneous matches.
- Singles needs two distinct players; doubles needs four.
- Simultaneous matches cannot exceed configured court availability.
- Too few players produce an explanation rather than incomplete teams.

Select singles or doubles, skill balancing, partner/opponent rotation, rest distribution, and tie-breaking before implementing generation. No fairness guarantee applies until those rules are defined.

### Review and publish

Organizers review drafts before publication. Players see published teams, opponents, rounds, and courts when configured; drafts remain organizer-only.

Publication rechecks the roster and pairing constraints. Stale drafts require regeneration or revalidation. Regenerating a draft never silently changes published matches.

The proposed baseline publishes one round at a time. Later rounds, corrections to published assignments, match completion, and scores need explicit decisions before inclusion.

## 10. Pages and interaction

| Page | Purpose |
| --- | --- |
| Sign in | Google login and authentication errors |
| Dashboard | Upcoming sessions and profile navigation |
| Profile | Display name, derived JPEG avatar, optional skill level |
| Session detail | Time, venue, roster, joining/leaving, published pairings |
| Organizer session controls | Settings, participants, draft generation, publication |

Support phone and desktop layouts, keyboard navigation, labeled inputs, and loading, empty, success, and error states. Prevent accidental repeated submissions and retain input after recoverable failures. Styling and reusable components remain unselected.

## 11. Data and service boundaries

| Record | Main information |
| --- | --- |
| User | Application ID, unique Firebase UID, display name, optional email |
| Player rating | User ID, one global rating, wins, losses, updated time |
| Session | Details, start instant, timezone, state, optional capacity/courts |
| Participation | Session and user; unique session-user pair |
| Pairing draft | Session, roster version, round, assignments |
| Published match | Session, round, teams/players, optional court, publication metadata |
| File asset if enabled | Object identifier, owner, media type, size |

This is a conceptual model, not a final schema. Capacity checks and publication require transaction-safe concurrency controls.

Next.js handles rendering and browser interaction. The separate backend owns authoritative application rules, token verification, permissions, PostgreSQL operations, and authorized uploads. Browsers do not access PostgreSQL directly.

REST with JSON is proposed, not selected. API schemas, session transport, and whether to use a same-origin proxy or a separate API origin remain open. Backend language is Go; Fiber v3 is the selected HTTP framework; remaining API tooling stays undecided.

## 12. Optional uploads and access protection

If uploads are selected, the backend authorizes them and restricts file type and size. SeaweedFS stores development files; Avatar keys are derived from user UUIDs, and image bytes stay in storage. Other uploaded file types would need their own metadata design.

Private files require authorized retrieval. Public delivery, size limits, formats, replacement cleanup, retention, and production storage must be chosen before enabling uploads.

Private reads and writes require identity verification and application permissions. Guessing an identifier cannot bypass authorization. Database, storage, and server authentication secrets remain server-side. Login tokens stay out of normal logs.

The API distinguishes unauthenticated requests, denied access, invalid input, missing resources, state conflicts, and unavailable services. UI errors offer practical next actions without exposing internals. Separate origins need explicit allowed-origin settings; session transport determines CSRF protections.

## 13. Development and deployment

`make dev` starts PostgreSQL through Docker Compose, waits for database health, applies migrations and seeds development fixtures, then runs the backend and Next.js concurrently through Make. The shell recipe waits for both processes; if one app exits, the other remains running until stopped. Ctrl+C stops both app processes; PostgreSQL can be stopped separately with `make db-stop`. Its named volume persists across ordinary stops and restarts. `make seed` migrates and seeds the local development database and initializes private S3 photo fixtures; `make db-seed` runs only the database steps. `make db-migrate` applies migrations, `make db-status` shows migration status, and `make db-revision msg=NAME` creates a SQL template. All Make service/database commands target local development and ignore ambient DATABASE_URL. Root `.env` or shell variables configure development database credentials. Next.js uses its default port 3000, the Go backend listens on localhost:8080, and PostgreSQL listens on localhost:5432. Docker Compose also runs SeaweedFS on loopback port 9000; frontend/backend production images remain pending. Production storage and deployment remain undecided.

Development login defaults to the Firebase Auth emulator (`make auth-emulator`);
the same code supports a real Firebase project through environment
configuration. The frontend reads `NEXT_PUBLIC_FIREBASE_*` from
`frontend/.env.local`; Go reads `FIREBASE_PROJECT_ID` from root `.env`.
Emulator tests simulate identities and do not prove genuine Google sign-in works.
Production credentials and data stay separate from development.

Production hosting, domain, backups, restore procedures, and monitoring are undecided. Repository publication does not deploy the application.

## 14. Acceptance scenarios

Implemented leaderboard acceptance checks:

1. One global ladder returns at most 10 players and an accurate total.
2. Tied ratings have deterministic ordering and sequential ranks.
3. Database rating edits appear on the next page visit.
4. Empty standings and one/two-player podiums render safely.
5. Missing, denied, expired, invalid, and unavailable images use the placeholder.
6. Database failures show a retryable error rather than sample standings.
7. Shared seeds are repeatable and preserve later local edits.
8. The reset migration preserves profiles and restores fixture ratings after seeding.

Implemented authentication checks:

1. Requests without a bearer token, or with a malformed, expired, or invalid
   token, are rejected without creating a user.
2. The first valid `/api/me` request creates exactly one user and one default
   rating; concurrent first requests do not duplicate either row.
3. Later `/api/me` requests reuse the profile and preserve an edited display
   name.
4. Signed-out visitors are redirected from protected pages to `/login`, while
   `/leaderboard` stays public.

Proposed session acceptance checks remain: joining/leaving must preserve unique
participation and capacity; pairings must contain eligible players without
simultaneous duplicates or incomplete teams; roster changes require draft
revalidation; unpublished drafts require organizer permission; completed or
cancelled sessions reject prohibited mutations. Authentication and permission
checks must be tested when protected application operations are implemented.

## 15. Decisions needed before implementation

| Decision | Open question |
| --- | --- |
| Backend tooling | API database library, production build/deployment configuration |
| Organizer management | Setup only or a role-management UI |
| Participation | Self-service joining, capacity, roster locking |
| Match format | Singles, doubles, or both |
| Pairing priorities | Skill balance, variety, rest fairness, tie-breaking |
| Pairing lifecycle | Later rounds, corrections, match completion |
| Scores | Include now or defer |
| Updates | Manual refresh, polling, or immediate updates |
| Styling | CSS approach and component library |
| API contract | API style, schemas, routing, session transport |
| Development login | Resolved: Auth emulator by default; real project supported by configuration |
| Uploads | Whether the first release needs uploaded files |

Confirmed technology choices remain stable while these questions are resolved. Proposed features and unselected backend tooling are not implied commitments.
