package user

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"testing"
	"time"
)

func testStore(t *testing.T) *Store {
	t.Helper()
	store, err := OpenStore(context.Background(), ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return store
}

func testAuth(t *testing.T) *Auth {
	t.Helper()
	store := testStore(t)
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	key := Key{Kid: "test", private: private, public: private.Public().(ed25519.PublicKey), PrivateKey: base64.RawURLEncoding.EncodeToString(private.Seed())}
	return NewAuth(store, &Keyring{Keys: []Key{key}, Active: "test"}, "urn:alisten:test", "alisten-api", time.Hour)
}

func TestAccessTokenAndRefreshRotation(t *testing.T) {
	ctx := context.Background()
	auth := testAuth(t)
	user, access, refresh, err := auth.Register(ctx, "person@example.test", "correct horse battery", "Person")
	if err != nil {
		t.Fatal(err)
	}
	claims, err := auth.Parse(access)
	if err != nil || claims.Subject != user.Subject || claims.Type != "at+jwt" || claims.SessionID == "" {
		t.Fatalf("parse access token: %v %#v", err, claims)
	}
	if _, _, _, err := auth.Login(ctx, "person@example.test", "correct horse battery"); err != nil {
		t.Fatalf("correct password rejected: %v", err)
	}
	nextAccess, nextRefresh, err := auth.Refresh(ctx, refresh)
	if err != nil || nextRefresh == refresh {
		t.Fatalf("rotate refresh: %v", err)
	}
	if _, err := auth.Parse(nextAccess); err != nil {
		t.Fatal(err)
	}
	if _, _, err := auth.Refresh(ctx, nextRefresh); err != nil {
		t.Fatalf("new refresh rejected: %v", err)
	}
	if err := auth.Logout(ctx, nextRefresh); err != nil {
		t.Fatal(err)
	}
	if _, _, err := auth.Refresh(ctx, nextRefresh); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("logged out session refreshed: %v", err)
	}
}

func TestRejectsWrongAudienceAndPassword(t *testing.T) {
	ctx := context.Background()
	auth := testAuth(t)
	_, access, _, err := auth.Register(ctx, "person@example.test", "correct horse battery", "Person")
	if err != nil {
		t.Fatal(err)
	}
	other := NewAuth(auth.store, auth.keys, "urn:alisten:test", "other-api", time.Hour)
	if _, err := other.Parse(access); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("wrong audience accepted: %v", err)
	}
	if _, _, _, err := auth.Login(ctx, "person@example.test", "wrong password"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("wrong password accepted: %v", err)
	}
}
