package seeds

import (
	"context"
	"testing"

	"github.com/BX-Research/ngadu-monorepo/backend/internal/testdb"
)

func TestNewRatingStartsAt150(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	const userID = "00000000-0000-4000-8000-0000000009ff"
	if _, err := db.Exec(ctx, `INSERT INTO users (id, firebase_uid, display_name) VALUES ($1, 'new-player', 'New Player')`, userID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `INSERT INTO player_ratings (user_id) VALUES ($1)`, userID); err != nil {
		t.Fatal(err)
	}
	var rating int
	if err := db.QueryRow(ctx, `SELECT rating FROM player_ratings WHERE user_id=$1`, userID).Scan(&rating); err != nil {
		t.Fatal(err)
	}
	if rating != 150 {
		t.Fatalf("new rating %d, want 150", rating)
	}
}
