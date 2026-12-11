package auth

import (
	"context"
	"strings"

	firebase "firebase.google.com/go/v4"
	firebaseauth "firebase.google.com/go/v4/auth"
)

type tokenClient interface {
	VerifyIDToken(context.Context, string) (*firebaseauth.Token, error)
}

type firebaseVerifier struct {
	client tokenClient
}

// NewFirebaseVerifier verifies tokens with the Firebase Admin SDK. The SDK reads
// FIREBASE_AUTH_EMULATOR_HOST itself when the emulator is configured.
func NewFirebaseVerifier(ctx context.Context, projectID string) (Verifier, error) {
	app, err := firebase.NewApp(ctx, &firebase.Config{ProjectID: projectID})
	if err != nil {
		return nil, err
	}
	client, err := app.Auth(ctx)
	if err != nil {
		return nil, err
	}
	return newFirebaseVerifier(client), nil
}

func newFirebaseVerifier(client tokenClient) *firebaseVerifier {
	return &firebaseVerifier{client: client}
}

func (v *firebaseVerifier) Verify(ctx context.Context, idToken string) (Identity, error) {
	token, err := v.client.VerifyIDToken(ctx, idToken)
	if err != nil {
		if firebaseauth.IsIDTokenInvalid(err) || firebaseauth.IsIDTokenExpired(err) || firebaseauth.IsIDTokenRevoked(err) {
			return Identity{}, ErrInvalidToken
		}
		return Identity{}, ErrUnavailable
	}
	return Identity{UID: token.UID, DisplayName: displayName(token.Claims)}, nil
}

func displayName(claims map[string]any) string {
	name, _ := claims["name"].(string)
	if name = strings.TrimSpace(name); name != "" {
		return truncate(name, 100)
	}
	email, _ := claims["email"].(string)
	local, _, _ := strings.Cut(strings.TrimSpace(email), "@")
	if local = strings.TrimSpace(local); local != "" {
		return truncate(local, 100)
	}
	return "Player"
}

func truncate(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return string(runes[:limit])
}
