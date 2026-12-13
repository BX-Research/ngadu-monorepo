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
| S 1490 | D 150 | S wins (upset) | +10 (capped at 1500) | -25 |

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

## 4. Alternatives considered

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

## 5. Backend shape

- `backend/internal/rating/rating.go`: pure functions `Tier(rating int) string`
  and `Delta(winnerRating, loserRating int) int`. No database, no HTTP.
- Result recording (authorization, transaction, updating both players and
  `wins`/`losses`) belongs in `backend/app/services` once the match-result
  endpoint exists.
- No migration needed: `ratings.rating` is already an integer with `wins` and
  `losses`.
- Unit tests: a table-driven test over the example rows above, asserting exact
  deltas and floor/cap behavior.

## 6. Open questions for evaluation

1. Is `K = 50` enough drama? (D beating S = +50 vs +25 for an even match.)
2. Doubles as a team average, or some other combination?
3. Starting rating for a new player: 150, or something else?
4. Seasons and rating resets: deferred, but the algorithm must stay stateless
   per match so a reset is just deleting rows.
5. `docs/functional-spec.md` section 7 should link here and drop its
   "score-driven rating updates remain outside this implementation" line once
   this is approved.
