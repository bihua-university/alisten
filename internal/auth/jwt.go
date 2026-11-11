package auth

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	// jwksCacheTTL is how long fetched signing keys are trusted before the next
	// refresh. Key rotation is still detected through the unknown-kid retry.
	jwksCacheTTL = 7 * 24 * time.Hour
	// jwksUnknownKeyRetry throttles refreshes caused by an unknown key ID.
	jwksUnknownKeyRetry = 30 * time.Second
)

type TokenAuthenticator interface {
	Parse(token string) (*Claims, error)
}

type Claims struct {
	jwt.RegisteredClaims
	Name      string `json:"name,omitempty"`
	Avatar    string `json:"avatar,omitempty"`
	Type      string `json:"typ"`
	SessionID string `json:"sid"`
}

type UserAuthenticator struct {
	baseURL   string
	resolve   func() (string, error)
	issuer    string
	audience  string
	maxTTL    time.Duration
	http      *http.Client
	mu        sync.Mutex
	keys      map[string]ed25519.PublicKey
	fetchedAt time.Time
}

func NewUserAuthenticator(baseURL, issuer, audience string, maxTTL time.Duration, client *http.Client) *UserAuthenticator {
	return newUserAuthenticator(nil, baseURL, issuer, audience, maxTTL, client)
}

// NewDiscoveringUserAuthenticator resolves the user service base URL on every
// key refresh, so a moved or restarted instance is picked up without a restart.
func NewDiscoveringUserAuthenticator(resolve func() (string, error), issuer, audience string, maxTTL time.Duration, client *http.Client) *UserAuthenticator {
	return newUserAuthenticator(resolve, "", issuer, audience, maxTTL, client)
}

func newUserAuthenticator(resolve func() (string, error), baseURL, issuer, audience string, maxTTL time.Duration, client *http.Client) *UserAuthenticator {
	if client == nil {
		client = &http.Client{Timeout: 5 * time.Second}
	}
	return &UserAuthenticator{baseURL: strings.TrimRight(baseURL, "/"), resolve: resolve, issuer: issuer, audience: audience, maxTTL: maxTTL, http: client, keys: make(map[string]ed25519.PublicKey)}
}

func (a *UserAuthenticator) jwksURL() (string, error) {
	baseURL := a.baseURL
	if a.resolve != nil {
		resolved, err := a.resolve()
		if err != nil {
			return "", err
		}
		baseURL = strings.TrimSpace(resolved)
	}
	if baseURL == "" {
		return "", ErrUnauthorized
	}
	return strings.TrimRight(baseURL, "/") + "/api/user/.well-known/jwks.json", nil
}

func (a *UserAuthenticator) refreshKeys() error {
	jwksURL, err := a.jwksURL()
	if err != nil {
		return err
	}
	request, err := http.NewRequest(http.MethodGet, jwksURL, nil)
	if err != nil {
		return err
	}
	response, err := a.http.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return ErrUnauthorized
	}
	var body struct {
		Keys []struct {
			Kty string `json:"kty"`
			Crv string `json:"crv"`
			Alg string `json:"alg"`
			Use string `json:"use"`
			Kid string `json:"kid"`
			X   string `json:"x"`
		} `json:"keys"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		return err
	}
	keys := make(map[string]ed25519.PublicKey, len(body.Keys))
	for _, key := range body.Keys {
		if key.Kty != "OKP" || key.Crv != "Ed25519" || key.Alg != "EdDSA" || key.Use != "sig" || key.Kid == "" {
			continue
		}
		decoded, err := base64.RawURLEncoding.DecodeString(key.X)
		if err == nil && len(decoded) == ed25519.PublicKeySize {
			keys[key.Kid] = ed25519.PublicKey(decoded)
		}
	}
	if len(keys) == 0 {
		return ErrUnauthorized
	}
	a.keys = keys
	a.fetchedAt = time.Now()
	return nil
}

func (a *UserAuthenticator) publicKey(kid string) (ed25519.PublicKey, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if key, ok := a.keys[kid]; ok && time.Since(a.fetchedAt) < jwksCacheTTL {
		return key, nil
	}
	if !a.fetchedAt.IsZero() && time.Since(a.fetchedAt) < jwksUnknownKeyRetry {
		if key, ok := a.keys[kid]; ok {
			return key, nil
		}
		return nil, ErrUnauthorized
	}
	if err := a.refreshKeys(); err != nil {
		return nil, ErrUnauthorized
	}
	key, ok := a.keys[kid]
	if !ok {
		return nil, ErrUnauthorized
	}
	return key, nil
}

func (a *UserAuthenticator) Parse(raw string) (*Claims, error) {
	claims := &Claims{}
	parsed, err := jwt.NewParser(
		jwt.WithValidMethods([]string{jwt.SigningMethodEdDSA.Alg()}),
		jwt.WithIssuer(a.issuer),
		jwt.WithAudience(a.audience),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithLeeway(30*time.Second),
	).ParseWithClaims(raw, claims, func(token *jwt.Token) (any, error) {
		if token.Method != jwt.SigningMethodEdDSA || token.Header["typ"] != "at+jwt" {
			return nil, ErrUnauthorized
		}
		kid, ok := token.Header["kid"].(string)
		if !ok {
			return nil, ErrUnauthorized
		}
		return a.publicKey(kid)
	})
	if err != nil || !parsed.Valid || claims.Type != "at+jwt" || !strings.HasPrefix(claims.Subject, "account:") || claims.SessionID == "" || claims.IssuedAt == nil || claims.ExpiresAt == nil {
		return nil, ErrUnauthorized
	}
	if a.maxTTL > 0 && claims.ExpiresAt.Sub(claims.IssuedAt.Time) > a.maxTTL+time.Minute {
		return nil, ErrUnauthorized
	}
	return claims, nil
}
