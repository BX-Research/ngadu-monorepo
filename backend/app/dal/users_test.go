package dal

import (
	"context"
	"os"
	"sync"
	"testing"

	"github.com/BX-Research/ngadu-monorepo/backend/internal/testdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestEnsureUserCreatesProfileAndRating(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	user, err := NewProvisioner(db).EnsureUser(ctx, "firebase-new-user", "Avery")
	if err != nil {
		t.Fatal(err)
	}
	if user.ID == "" || user.DisplayName != "Avery" {
		t.Fatalf("user = %+v", user)
	}
	var users int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM users WHERE firebase_uid=$1`, "firebase-new-user").Scan(&users); err != nil {
		t.Fatal(err)
	}
	var rating, wins, losses int
	if err := db.QueryRow(ctx, `SELECT rating,wins,losses FROM player_ratings WHERE user_id=$1`, user.ID).Scan(&rating, &wins, &losses); err != nil {
		t.Fatal(err)
	}
	if users != 1 || rating != 1200 || wins != 0 || losses != 0 {
		t.Fatalf("users=%d rating=%d wins=%d losses=%d", users, rating, wins, losses)
	}
}

func TestEnsureUserPreservesEditedDisplayName(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	provisioner := NewProvisioner(db)
	user, err := provisioner.EnsureUser(ctx, "firebase-edited-user", "Avery")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `UPDATE users SET display_name='Edited' WHERE id=$1`, user.ID); err != nil {
		t.Fatal(err)
	}
	again, err := provisioner.EnsureUser(ctx, "firebase-edited-user", "Avery From Google")
	if err != nil {
		t.Fatal(err)
	}
	var users int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM users WHERE firebase_uid=$1`, "firebase-edited-user").Scan(&users); err != nil {
		t.Fatal(err)
	}
	if again.ID != user.ID || again.DisplayName != "Edited" || users != 1 {
		t.Fatalf("again=%+v users=%d", again, users)
	}
}

func TestEnsureUserConcurrentFirstSignIn(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	var schema string
	if err := db.QueryRow(ctx, `SELECT current_schema()`).Scan(&schema); err != nil {
		t.Fatal(err)
	}
	config, err := pgxpool.ParseConfig(os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	config.AfterConnect = func(ctx context.Context, conn *pgx.Conn) error {
		_, err := conn.Exec(ctx, `SET search_path TO `+pgx.Identifier{schema}.Sanitize())
		return err
	}
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	provisioner := NewProvisioner(pool)

	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := provisioner.EnsureUser(ctx, "firebase-concurrent-user", "Avery")
			errs <- err
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}

	var users, ratings int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM users WHERE firebase_uid=$1`, "firebase-concurrent-user").Scan(&users); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, `SELECT count(*) FROM player_ratings WHERE user_id=(SELECT id FROM users WHERE firebase_uid=$1)`, "firebase-concurrent-user").Scan(&ratings); err != nil {
		t.Fatal(err)
	}
	if users != 1 || ratings != 1 {
		t.Fatalf("users=%d ratings=%d", users, ratings)
	}
}
