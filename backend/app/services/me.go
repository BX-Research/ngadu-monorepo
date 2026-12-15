package services

import (
	"context"
	"time"

	"github.com/BX-Research/ngadu-monorepo/backend/app/auth"
	"github.com/BX-Research/ngadu-monorepo/backend/app/types"
	"github.com/gofiber/fiber/v3"
)

type UserProvisioner interface {
	EnsureUser(ctx context.Context, firebaseUID, displayName string) (types.UserInfo, error)
}

func GetMe(users UserProvisioner) fiber.Handler {
	return func(c fiber.Ctx) error {
		c.Set("Cache-Control", "no-store")
		identity, ok := auth.IdentityFrom(c)
		if !ok || users == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "authentication required"})
		}
		ctx, cancel := context.WithTimeout(c.Context(), 3*time.Second)
		defer cancel()
		user, err := users.EnsureUser(ctx, identity.UID, identity.DisplayName)
		if err != nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "profile unavailable"})
		}
		return c.JSON(user)
	}
}
