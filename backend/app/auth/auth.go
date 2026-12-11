// Package auth verifies Firebase identities and exposes them to handlers.
package auth

import (
	"context"
	"errors"

	"github.com/gofiber/fiber/v3"
)

const identityKey = "auth.identity"

var (
	ErrInvalidToken = errors.New("invalid token")
	ErrUnavailable  = errors.New("authentication unavailable")
)

type Identity struct {
	UID         string `json:"uid"`
	DisplayName string `json:"display_name"`
}

type Verifier interface {
	Verify(ctx context.Context, idToken string) (Identity, error)
}

func IdentityFrom(c fiber.Ctx) (Identity, bool) {
	identity, ok := c.Locals(identityKey).(Identity)
	return identity, ok
}
