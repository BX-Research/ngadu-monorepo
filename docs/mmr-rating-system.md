# MMR and tier system

Status: proposed, awaiting evaluation. Doc only; no logic is implemented yet.
All rating logic lives in the Go backend. The frontend only displays rating and
tier.

## 1. Tiers

Rating is a single integer per player, bounded to `0..1500`.

| Tier | Range |
| --- | --- |
| D | 0-300 |
| C | 301-600 |
| B | 601-900 |
| A | 901-1200 |
| S | 1201-1500 |

Tier is **derived** from the rating with one function (`tier(rating)`) and never
stored, so the tier and the number can never disagree. Tier index `0..4`
(D..S) is used by the formulas below.

## 2. Chosen algorithm: rating-difference Elo with a +25 floor

### Inputs

- Each side's rating is the arithmetic mean of its players (a singles match is
  the mean of one). Doubles teams are treated as one strength number.
- The winner's rating and the loser's rating at the moment the result is
  recorded.

### Formula

```
gap       = loserRating - winnerRating
expected  = 1 / (1 + 10^(gap / 400))
rawDelta  = 50 * (1 - expected)
delta     = round(rawDelta), clamped to a minimum of 25
winner    += delta
loser     -= delta
newRating = clamp(rating, 0, 1500)
```

Constants: `K = 50`, scale `400`, floor `25`. All integers on the wire and in
the database; `math.Round` on the single intermediate.

Why it fits the requirement: the expected score drops as the winner's rating
drops, so **a lower-rated (lower-tier) winner takes more and the higher-rated
loser gives up the same amount**. Beating an equal opponent always pays the
floor of 25; beating a much stronger one pays up to 50.

### Gain by rating gap

Winner's gain at `K = 50` (loser loses the same number):

| Opponent - winner | Winner gain |
| --- | --- |
| -400 or lower | 25 (floor) |
| -300 | 25 (floor) |
| 0 | 25 |
| +100 | 32 |
| +200 | 38 |
| +300 | 42 |
| +400 | 45 |
| +600 | 48 |
| +900 or higher | 50 |

The gap is the only input, so a 600-rated C beating a 601-rated B pays 25, not a
tier-sized bonus. Tier only explains the number, it does not change it.

### Worked examples

| Winner | Loser | Result | Winner | Loser |
| --- | --- | --- | --- | --- |
| D 150 | D 150 | D wins | +25 | -25 |
| D 150 | S 1350 | D wins (upset) | +50 | -50 |
| S 1350 | D 150 | S wins (expected) | +25 | -25 |
| C 300 | S 1201 | C wins (upset) | +50 | -50 |
| B 750 | A 1050 | B wins | +42 | -42 |
| A 1050 | B 750 | A wins (expected) | +25 | -25 |
| D 150 + A 1050 (avg 600) | B 750 + B 750 (avg 750) | first pair wins | +35 each | -35 each |
| S 1490 | D 150 | S wins (expected) | +10 (capped at 1500) | -25 |

### Boundary behavior

- Ratings never leave `0..1500`.
- Near a cap the match is not exactly zero-sum: at 1490 a winner can only
  receive 10 while the loser still gives 25. Accepted for now; the alternative
  is clipping the loser's loss to the winner's remaining headroom, which is
  more code for the same rare case.

## 3. Rules that come with the algorithm

- Zero-sum by construction: every point gained is taken from the loser, so the
  ladder total only moves when a rating hits 0 or 1500.
- No draw handling: badminton matches always have a winner.
- Wins and losses counters increment for every player on each side.
- A doubles team splits one rating change, applied identically to both players.
- A player's first rated match needs a starting rating; starting everyone at
  150 (D, middle of the lowest tier) is the simple choice. Placement matches
  are deferred.

## 4. Result confirmation (anti-abuse)

MMR changes only when a **published match** is confirmed by both sides. Nothing
else moves a rating: no report, a dispute, an expiry, or a void leaves every
rating untouched.

### States

| State | Meaning | MMR |
| --- | --- | --- |
| `scheduled` | Published pairing, no result reported | none |
| `awaiting_confirm` | A player on the winning side reported "we won" | none |
| `confirmed` | A player on the losing side confirmed "we lost", or an organizer resolved a dispute | applied once |
| `disputed` | The other side reported the opposite winner or rejected the report | frozen |
| `expired` | No confirmation within the window | none |
| `voided` | An organizer cancelled or reversed the result | none, or the stored delta reversed |

```
scheduled         -- winning side reports --->   awaiting_confirm
awaiting_confirm  -- losing side confirms --->   confirmed        (MMR applied once)
awaiting_confirm  -- opponent disputes ------>   disputed
awaiting_confirm  -- window passes ---------->   expired
disputed          -- organizer resolves ----->   confirmed | voided
expired           -- organizer resolves ----->   confirmed | voided
confirmed         -- organizer corrects ----->   voided (delta reversed)
```

Default window: 48 hours. Auto-approve on timeout is explicitly rejected: it
lets anyone claim a win against an inactive opponent. A missed confirmation
costs the honest winner points, so the organizer can resolve an expired match
manually.

### Rules

1. A result attaches only to an existing published match. The server knows its
   players; the client never creates a match at result time.
2. Only a player in that match may report or confirm, checked from the Firebase
   ID token. The player who reports cannot also confirm the same report.
3. One player per side is enough to act for that side: doubles partners share
   one outcome. Both teammates confirming is allowed but idempotent.
4. The first confirmation counts. One match can be confirmed once, enforced by a
   unique row per match, so a concurrent double-click or retry cannot apply the
   delta twice.
5. Everything is audited: who reported, who confirmed, when, the winner's and
   loser's ratings before the match, and the delta applied. A correction after
   `confirmed` reverses the stored delta instead of recomputing from current
   ratings.
6. The score (e.g. 21-18) is optional and never affects MMR. A disputed score
   goes to the organizer; only the winner matters for the rating.
7. An organizer can resolve a disputed or expired match and can void a confirmed
   one. Organizers do not enter new results on players' behalf; that was
   rejected because it puts all of match day on one person and removes the
   second signature.

### Stored data

One row per match (unique `match_id`): state, winning side, optional score,
`reported_by`, `reported_at`, `confirmed_by`, `confirmed_at`, `resolved_by`,
`winner_rating_before`, `loser_rating_before`, `rating_delta`, `applied_at`.
The rating snapshots are what make an exact reversal possible.

### Accepted risk

Friends who collude (deliberately trading wins) cannot be stopped technically.
The defenses are published pairings, organizer visibility, and a visible match
history. Anti-farming rules (unique-opponent minimums, decay) are out of scope
for the first version.

## 5. Alternatives considered

### A. Tier-gap table

```
n     = loserTierIndex - winnerTierIndex
delta = max(25, 25 + 15 * n)
```

| Match | Winner gain |
| --- | --- |
| same tier | 25 |
| one tier up | 40 |
| two tiers up | 55 |
| three tiers up | 70 |
| four tiers up (D beats S) | 85 |

Trades off: dramatic tier upsets and trivial to explain, but ignores the
rating inside a tier (0-rated and 300-rated D players are identical) and makes
the 600-vs-601 boundary a 15-point cliff. Rejected in favor of the Elo formula
because it is coarser for the same amount of code.

### B. Hybrid (Elo + tier multiplier)

Multiply the Elo delta by `1 + 0.1 * tierGap`. More upset drama without the
cliff, but two knobs instead of one and the floor interacts badly with the
multiplier. Rejected: not worth the extra parameter until the base numbers
prove too flat.

If the base swing feels too small after evaluation, `K` is the one constant to
raise (e.g. `K = 64` widens the band to roughly 25-64).

## 6. Backend shape

- `backend/internal/rating/rating.go`: pure functions `Tier(rating int) string`
  and `Delta(winnerRating, loserRating int) int`. No database, no HTTP.
- `backend/app/services/results.go`: the state machine. Report, confirm,
  dispute, expire, resolve. Every transition is one transaction that locks the
  match result row.
- Confirm applies the delta, increments `wins`/`losses`, and stores the rating
  snapshots in the same transaction. The unique row per match makes a second
  application impossible.
- Migration: new `match_results` (or equivalent) table from section 4. The
  published-match table itself is still only conceptual in the functional spec,
  so it has to exist first or this ships against the session/round shape that
  spec settles on. `ratings.rating` stays an integer.
- Tests: a table-driven rating test over the example rows in section 2, plus
  service tests for confirm-once, wrong-player rejection, dispute freezes the
  ladder, expiry leaves it untouched, and reversal restores the snapshots.

## 7. Open questions for evaluation

1. Is `K = 50` enough drama? (D beating S = +50 vs +25 for an even match.)
2. Doubles as a team average, or some other combination?
3. Starting rating for a new player: 150, or something else?
4. 48-hour confirmation window: fine, or shorter (a session ends that night)?
5. Can an organizer who played in the match resolve its dispute? (Audited, but
   self-resolution is a loophole.)
6. Seasons and rating resets: deferred, but the algorithm must stay stateless
   per match so a reset is just deleting rows.
7. `docs/functional-spec.md` section 7 should link here and drop its
   "score-driven rating updates remain outside this implementation" line once
   this is approved.
