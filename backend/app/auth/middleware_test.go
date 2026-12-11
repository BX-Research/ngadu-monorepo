package auth

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gofiber/fiber/v3"
)

type stubVerifier struct {
	identity Identity
	err      error
	token    string
}

func (s *stubVerifier) Verify(_ context.Context, token string) (Identity, error) {
	s.token = token
	return s.identity, s.err
}

func TestRequireUserRejectsMissingAndMalformedHeaders(t *testing.T) {
	for _, tc := range []struct {
		name   string
		header string
	}{
		{"missing", ""},
		{"wrong scheme", "Basic abc"},
		{"bearer without token", "Bearer"},
		{"empty bearer", "Bearer   "},
	} {
		t.Run(tc.name, func(t *testing.T) {
			called := false
			app := fiber.New()
			app.Get("/", RequireUser(&stubVerifier{}), func(c fiber.Ctx) error {
				called = true
				return nil
			})
			req := httptest.NewRequest("GET", "/", nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			res, err := app.Test(req)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			body, _ := io.ReadAll(res.Body)
			if res.StatusCode != fiber.StatusUnauthorized {
				t.Fatalf("status = %d, want 401", res.StatusCode)
			}
			if got := res.Header.Get("WWW-Authenticate"); got != "Bearer" {
				t.Fatalf("WWW-Authenticate = %q, want Bearer", got)
			}
			if strings.Contains(string(body), "firebase-token") {
				t.Fatal("response echoed the token")
			}
			if called {
				t.Fatal("handler ran without a valid identity")
			}
		})
	}
}

func TestRequireUserRejectsInvalidToken(t *testing.T) {
	app := fiber.New()
	app.Get("/", RequireUser(&stubVerifier{err: ErrInvalidToken}), func(c fiber.Ctx) error {
		return c.SendStatus(fiber.StatusNoContent)
	})
	req := httptest.NewRequest("GET", "/", nil)
	req.Header.Set("Authorization", "Bearer firebase-token")
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != fiber.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", res.StatusCode)
	}
}

func TestRequireUserPassesVerifiedIdentity(t *testing.T) {
	verifier := &stubVerifier{identity: Identity{UID: "firebase-user-1", DisplayName: "Avery"}}
	app := fiber.New()
	app.Get("/", RequireUser(verifier), func(c fiber.Ctx) error {
		identity, ok := IdentityFrom(c)
		if !ok {
			return c.SendStatus(fiber.StatusInternalServerError)
		}
		return c.JSON(identity)
	})
	req := httptest.NewRequest("GET", "/", nil)
	req.Header.Set("Authorization", "Bearer firebase-token")
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var got Identity
	if err := json.NewDecoder(res.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != fiber.StatusOK {
		t.Fatalf("status = %d, want 200", res.StatusCode)
	}
	if got.UID != "firebase-user-1" || got.DisplayName != "Avery" {
		t.Fatalf("identity = %+v", got)
	}
	if verifier.token != "firebase-token" {
		t.Fatalf("verifier received token %q", verifier.token)
	}
}

func TestRequireUserReportsUnavailable(t *testing.T) {
	for _, tc := range []struct {
		name     string
		verifier Verifier
	}{
		{"not configured", nil},
		{"verifier outage", &stubVerifier{err: errors.New("key service offline")}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := fiber.New()
			app.Get("/", RequireUser(tc.verifier), func(c fiber.Ctx) error {
				return c.SendStatus(fiber.StatusNoContent)
			})
			req := httptest.NewRequest("GET", "/", nil)
			req.Header.Set("Authorization", "Bearer firebase-token")
			res, err := app.Test(req)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			if res.StatusCode != fiber.StatusServiceUnavailable {
				t.Fatalf("status = %d, want 503", res.StatusCode)
			}
		})
	}
}
