package routes

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/BX-Research/ngadu-monorepo/backend/app/auth"
	"github.com/BX-Research/ngadu-monorepo/backend/app/types"
	"github.com/gofiber/fiber/v3"
)

type meVerifier struct {
	identity auth.Identity
	err      error
	token    string
}

func (v *meVerifier) Verify(_ context.Context, token string) (auth.Identity, error) {
	v.token = token
	if token == "uid-a" {
		return auth.Identity{UID: "uid-a", DisplayName: "Avery"}, nil
	}
	if token == "uid-b" {
		return auth.Identity{UID: "uid-b", DisplayName: "Blake"}, nil
	}
	return v.identity, v.err
}

type provisionerStub struct {
	user   types.UserInfo
	err    error
	uid    string
	name   string
	called int
}

func (p *provisionerStub) EnsureUser(_ context.Context, uid, name string) (types.UserInfo, error) {
	p.called++
	p.uid, p.name = uid, name
	return p.user, p.err
}

func TestMeReturnsProvisionedProfile(t *testing.T) {
	verifier := &meVerifier{identity: auth.Identity{UID: "uid-1", DisplayName: "Avery"}}
	users := &provisionerStub{user: types.UserInfo{ID: "user-1", DisplayName: "Avery"}}
	app := fiber.New()
	MeRoutes(app, verifier, users)

	req := httptest.NewRequest("GET", "/api/me", nil)
	req.Header.Set("Authorization", "Bearer token")
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != fiber.StatusOK {
		t.Fatalf("status = %d, want 200", res.StatusCode)
	}
	if got := res.Header.Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var body types.UserInfo
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if body.ID != "user-1" || body.DisplayName != "Avery" {
		t.Fatalf("body = %+v", body)
	}
	if users.uid != "uid-1" || users.name != "Avery" {
		t.Fatalf("provisioner received uid=%q name=%q", users.uid, users.name)
	}
}

func TestMeRequiresAuthentication(t *testing.T) {
	app := fiber.New()
	MeRoutes(app, &meVerifier{}, &provisionerStub{})
	res, err := app.Test(httptest.NewRequest("GET", "/api/me", nil))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != fiber.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", res.StatusCode)
	}
}

func TestMeRejectsInvalidToken(t *testing.T) {
	app := fiber.New()
	MeRoutes(app, &meVerifier{err: auth.ErrInvalidToken}, &provisionerStub{})
	req := httptest.NewRequest("GET", "/api/me", nil)
	req.Header.Set("Authorization", "Bearer token")
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != fiber.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", res.StatusCode)
	}
}

func TestMeReportsVerifierOutage(t *testing.T) {
	app := fiber.New()
	MeRoutes(app, &meVerifier{err: errors.New("key service offline")}, &provisionerStub{})
	req := httptest.NewRequest("GET", "/api/me", nil)
	req.Header.Set("Authorization", "Bearer token")
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != fiber.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", res.StatusCode)
	}
}

func TestMeHidesProvisioningFailure(t *testing.T) {
	app := fiber.New()
	MeRoutes(app, &meVerifier{identity: auth.Identity{UID: "uid-1", DisplayName: "Avery"}},
		&provisionerStub{err: errors.New("database offline")})
	req := httptest.NewRequest("GET", "/api/me", nil)
	req.Header.Set("Authorization", "Bearer token")
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != fiber.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", res.StatusCode)
	}
	if strings.Contains(string(body), "database offline") {
		t.Fatal("response leaked the database error")
	}
}

func TestMeRateLimitsPerUID(t *testing.T) {
	app := fiber.New()
	MeRoutes(app, &meVerifier{}, &provisionerStub{user: types.UserInfo{ID: "user-1", DisplayName: "Avery"}})

	limited := false
	for range 31 {
		req := httptest.NewRequest("GET", "/api/me", nil)
		req.Header.Set("Authorization", "Bearer uid-a")
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode == fiber.StatusTooManyRequests {
			limited = true
		}
	}
	if !limited {
		t.Fatal("31st request for one UID was not rate limited")
	}

	req := httptest.NewRequest("GET", "/api/me", nil)
	req.Header.Set("Authorization", "Bearer uid-b")
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != fiber.StatusOK {
		t.Fatalf("second UID status = %d, want 200", res.StatusCode)
	}
}
