package auth

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/gofiber/fiber/v3"
)

func RequireUser(verifier Verifier) fiber.Handler {
	return func(c fiber.Ctx) error {
		if verifier == nil {
			return unavailable(c)
		}
		fields := strings.Fields(strings.TrimSpace(c.Get(fiber.HeaderAuthorization)))
		if len(fields) != 2 || !strings.EqualFold(fields[0], "bearer") || fields[1] == "" {
			return unauthorized(c, "authentication required")
		}
		ctx, cancel := context.WithTimeout(c.Context(), 5*time.Second)
		defer cancel()
		identity, err := verifier.Verify(ctx, fields[1])
		if err != nil {
			if errors.Is(err, ErrInvalidToken) {
				return unauthorized(c, "invalid credentials")
			}
			return unavailable(c)
		}
		if identity.UID == "" {
			return unauthorized(c, "invalid credentials")
		}
		c.Locals(identityKey, identity)
		return c.Next()
	}
}

func unauthorized(c fiber.Ctx, message string) error {
	c.Set(fiber.HeaderWWWAuthenticate, "Bearer")
	return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": message})
}

func unavailable(c fiber.Ctx) error {
	return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": "authentication unavailable"})
}
