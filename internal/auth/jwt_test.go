package auth

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestUserAuthenticatorValidatesRemoteJWKS(t *testing.T) {
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{
			"kty": "OKP", "crv": "Ed25519", "alg": "EdDSA", "use": "sig", "kid": "current",
			"x": base64.RawURLEncoding.EncodeToString(public),
		}}})
	}))
	defer server.Close()
	authenticator := NewUserAuthenticator(server.URL, "urn:alisten:test", "alisten-api", time.Hour, server.Client())
	now := time.Now()
	claims := Claims{RegisteredClaims: jwt.RegisteredClaims{
		Issuer: "urn:alisten:test", Audience: jwt.ClaimStrings{"alisten-api"}, Subject: "account:user",
		IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
	}, Type: "at+jwt", SessionID: "session", Name: "User"}
	token := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	token.Header["kid"] = "current"
	token.Header["typ"] = "at+jwt"
	signed, err := token.SignedString(private)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := authenticator.Parse(signed)
	if err != nil || parsed.Subject != "account:user" || parsed.Name != "User" {
		t.Fatalf("remote JWKS parse: %v %#v", err, parsed)
	}
	otherClaims := claims
	otherClaims.Audience = jwt.ClaimStrings{"other"}
	otherToken := jwt.NewWithClaims(jwt.SigningMethodEdDSA, otherClaims)
	otherToken.Header["kid"] = "current"
	otherToken.Header["typ"] = "at+jwt"
	otherSigned, err := otherToken.SignedString(private)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := authenticator.Parse(otherSigned); err == nil {
		t.Fatal("wrong audience accepted")
	}
}
