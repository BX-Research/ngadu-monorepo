// Package rating holds the MMR algorithm. See docs/mmr-rating-system.md.
package rating

import "math"

const (
	kFactor   = 50
	minDelta  = 25
	scale     = 400
	minRating = 0
	maxRating = 1500
)

// Tier maps a rating to its display tier.
func Tier(r int) string {
	switch {
	case r <= 300:
		return "D"
	case r <= 600:
		return "C"
	case r <= 900:
		return "B"
	case r <= 1200:
		return "A"
	default:
		return "S"
	}
}

// Delta returns the winner's gain; the loser gives up the same amount. Beating
// a weaker opponent pays the floor, beating a stronger one pays more.
func Delta(winner, loser int) int {
	expected := 1 / (1 + math.Pow(10, float64(loser-winner)/scale))
	delta := int(math.Round(kFactor * (1 - expected)))
	if delta < minDelta {
		return minDelta
	}
	return delta
}

// Apply adds a signed delta and keeps the rating on the 0..1500 ladder.
func Apply(r, delta int) int {
	return min(max(r+delta, minRating), maxRating)
}
