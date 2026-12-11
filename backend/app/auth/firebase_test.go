package auth

import (
	"context"
	"errors"
	"strings"
	"testing"

	firebaseauth "firebase.google.com/go/v4/auth"
)

type stubTokenClient struct {
	token *firebaseauth.Token
	err   error
}

func (s stubTokenClient) VerifyIDToken(context.Context, string) (*firebaseauth.Token, error) {
	return s.token, s.err
}

func TestDisplayNameFallsBackFromClaims(t *testing.T) {
	long := strings.Repeat("a", 120)
	for _, tc := range []struct {
		name   string
		claims map[string]any
		want   string
	}{
		{"name", map[string]any{"name": "  Avery Demo  "}, "Avery Demo"},
		{"email", map[string]any{"email": "avery@example.com"}, "avery"},
		{"missing", map[string]any{}, "Player"},
		{"blank name", map[string]any{"name": "   "}, "Player"},
		{"too long", map[string]any{"name": long}, strings.Repeat("a", 100)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := displayName(tc.claims); got != tc.want {
				t.Fatalf("displayName(%v) = %q, want %q", tc.claims, got, tc.want)
			}
		})
	}
}

func TestVerifyReturnsIdentityAndMapsClientFailures(t *testing.T) {
	client := stubTokenClient{token: &firebaseauth.Token{UID: "uid-1", Claims: map[string]any{"name": "Avery"}}}
	identity, err := newFirebaseVerifier(client).Verify(context.Background(), "token")
	if err != nil {
		t.Fatal(err)
	}
	if identity.UID != "uid-1" || identity.DisplayName != "Avery" {
		t.Fatalf("identity = %+v", identity)
	}

	for _, tc := range []struct {
		name string
		err  error
	}{
		{"client outage", errors.New("key service offline")},
		{"deadline", context.DeadlineExceeded},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := newFirebaseVerifier(stubTokenClient{err: tc.err}).Verify(context.Background(), "token")
			if !errors.Is(err, ErrUnavailable) {
				t.Fatalf("error = %v, want ErrUnavailable", err)
			}
		})
	}
}
