package dal

import (
	"context"

	"github.com/BX-Research/ngadu-monorepo/backend/app/types"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Querier is the database capability required by user lookups.
type Querier interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Beginner is the database capability required by user provisioning.
type Beginner interface {
	Begin(context.Context) (pgx.Tx, error)
}

type Users struct {
	db Querier
}

func NewUsers(db Querier) *Users {
	return &Users{db: db}
}

func (u *Users) FindUser(ctx context.Context, id string) (types.UserInfo, error) {
	var user types.UserInfo
	err := u.db.QueryRow(ctx, `SELECT id::text, display_name FROM users WHERE id = $1`, id).
		Scan(&user.ID, &user.DisplayName)
	return user, err
}

type Provisioner struct {
	db Beginner
}

func NewProvisioner(db Beginner) *Provisioner {
	return &Provisioner{db: db}
}

// EnsureUser creates the application profile on first sign-in and reuses it
// afterwards. Existing display names are preserved so profile edits survive.
func (p *Provisioner) EnsureUser(ctx context.Context, firebaseUID, displayName string) (types.UserInfo, error) {
	tx, err := p.db.Begin(ctx)
	if err != nil {
		return types.UserInfo{}, err
	}
	defer tx.Rollback(ctx)

	var user types.UserInfo
	err = tx.QueryRow(ctx, `
		INSERT INTO users (id, firebase_uid, display_name)
		VALUES ($1, $2, $3)
		ON CONFLICT (firebase_uid) DO UPDATE SET firebase_uid = EXCLUDED.firebase_uid
		RETURNING id::text, display_name`, uuid.NewString(), firebaseUID, displayName).
		Scan(&user.ID, &user.DisplayName)
	if err != nil {
		return types.UserInfo{}, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO player_ratings (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, user.ID); err != nil {
		return types.UserInfo{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return types.UserInfo{}, err
	}
	return user, nil
}
