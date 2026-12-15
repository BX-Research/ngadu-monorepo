package routes

import (
	"time"

	"github.com/BX-Research/ngadu-monorepo/backend/app/auth"
	"github.com/BX-Research/ngadu-monorepo/backend/app/services"
	"github.com/gofiber/fiber/v3"
	"github.com/gofiber/fiber/v3/middleware/limiter"
)

func MeRoutes(app fiber.Router, verifier auth.Verifier, users services.UserProvisioner) {
	app.Get("/api/me",
		auth.RequireUser(verifier),
		limiter.New(limiter.Config{
			Max:        30,
			Expiration: time.Minute,
			KeyGenerator: func(c fiber.Ctx) string {
				if identity, ok := auth.IdentityFrom(c); ok {
					return identity.UID
				}
				return c.IP()
			},
		}),
		services.GetMe(users),
	)
}
