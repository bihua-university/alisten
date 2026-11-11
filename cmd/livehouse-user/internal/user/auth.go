package user

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/argon2"
)

type Key struct {
	Kid        string `json:"kid"`
	PrivateKey string `json:"privateKey"`
	PublicKey  string `json:"publicKey"`
	private    ed25519.PrivateKey
	public     ed25519.PublicKey
}

type keyringFile struct {
	Keys []Key `json:"keys"`
}

type Keyring struct {
	Keys   []Key
	Active string
}

func decodeKey(value string) ([]byte, error) {
	for _, encoding := range []*base64.Encoding{
		base64.RawURLEncoding,
		base64.URLEncoding,
		base64.StdEncoding,
		base64.RawStdEncoding,
	} {
		decoded, err := encoding.DecodeString(value)
		if err == nil {
			return decoded, nil
		}
	}
	return nil, ErrInvalid
}

func LoadKeyring(path, active string) (*Keyring, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var file keyringFile
	if err := json.Unmarshal(data, &file); err != nil || len(file.Keys) == 0 {
		return nil, fmt.Errorf("invalid auth keyring")
	}
	seen := make(map[string]bool)
	for index := range file.Keys {
		key := &file.Keys[index]
		if key.Kid == "" || seen[key.Kid] {
			return nil, fmt.Errorf("invalid or duplicate kid")
		}
		seen[key.Kid] = true
		private, err := decodeKey(key.PrivateKey)
		if err != nil || len(private) != ed25519.SeedSize && len(private) != ed25519.PrivateKeySize {
			return nil, fmt.Errorf("invalid Ed25519 private key for %s", key.Kid)
		}
		if len(private) == ed25519.SeedSize {
			key.private = ed25519.NewKeyFromSeed(private)
		} else {
			key.private = ed25519.PrivateKey(private)
		}
		key.public = key.private.Public().(ed25519.PublicKey)
		if key.PublicKey != "" {
			public, err := decodeKey(key.PublicKey)
			if err != nil || len(public) != ed25519.PublicKeySize || subtle.ConstantTimeCompare(public, key.public) != 1 {
				return nil, fmt.Errorf("public key mismatch for %s", key.Kid)
			}
		}
	}
	if active == "" {
		active = file.Keys[0].Kid
	}
	if !seen[active] {
		return nil, fmt.Errorf("active kid is not present")
	}
	return &Keyring{Keys: file.Keys, Active: active}, nil
}

func (k *Keyring) active() (*Key, error) {
	for index := range k.Keys {
		if k.Keys[index].Kid == k.Active {
			return &k.Keys[index], nil
		}
	}
	return nil, ErrUnauthorized
}

func (k *Keyring) byID(id string) (*Key, error) {
	for index := range k.Keys {
		if k.Keys[index].Kid == id {
			return &k.Keys[index], nil
		}
	}
	return nil, ErrUnauthorized
}

func (k *Keyring) JWKS() map[string]any {
	keys := make([]map[string]string, 0, len(k.Keys))
	for _, key := range k.Keys {
		keys = append(keys, map[string]string{
			"kty": "OKP",
			"crv": "Ed25519",
			"alg": "EdDSA",
			"use": "sig",
			"kid": key.Kid,
			"x":   base64.RawURLEncoding.EncodeToString(key.public),
		})
	}
	return map[string]any{"keys": keys}
}

type Auth struct {
	store      *Store
	keys       *Keyring
	issuer     string
	audience   string
	accessTTL  time.Duration
	refreshTTL time.Duration
}

func NewAuth(store *Store, keys *Keyring, issuer, audience string, accessTTL time.Duration) *Auth {
	return &Auth{store: store, keys: keys, issuer: issuer, audience: audience, accessTTL: accessTTL, refreshTTL: 30 * 24 * time.Hour}
}

func passwordHash(password string) (string, error) {
	if len(password) < 8 || len(password) > 128 {
		return "", ErrInvalid
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	const memory = 64 * 1024
	const iterations = 3
	const parallelism = 2
	hash := argon2.IDKey([]byte(password), salt, iterations, memory, parallelism, 32)
	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s", memory, iterations, parallelism, base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(hash)), nil
}

func verifyPassword(encoded, password string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var version int
	var memory uint32
	var iterations uint32
	var parallelism uint8
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != 19 {
		return false
	}
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &parallelism); err != nil {
		return false
	}
	saltBytes, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false
	}
	expectedBytes, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil || len(expectedBytes) == 0 {
		return false
	}
	actual := argon2.IDKey([]byte(password), saltBytes, iterations, memory, parallelism, uint32(len(expectedBytes)))
	return subtle.ConstantTimeCompare(actual, expectedBytes) == 1
}

func randomRefresh() (string, []byte, error) {
	value := make([]byte, 32)
	if _, err := rand.Read(value); err != nil {
		return "", nil, err
	}
	hash := sha256.Sum256(value)
	return base64.RawURLEncoding.EncodeToString(value), hash[:], nil
}

func (a *Auth) audit(ctx context.Context, actor, action, target string) {
	_, _ = a.store.db.ExecContext(ctx, "INSERT INTO audit_events(at,actor,action,target,result) VALUES(?,?,?,?,'ok')", nowMillis(), actor, action, target)
}

func scanUser(row rowScanner) (User, string, error) {
	var user User
	var hash string
	err := row.Scan(&user.ID, &user.Email, &hash, &user.Name, &user.Avatar, &user.CreatedAt)
	user.Subject = "account:" + user.ID
	return user, hash, err
}

func (a *Auth) user(ctx context.Context, id string) (User, string, error) {
	user, hash, err := scanUser(a.store.db.QueryRowContext(ctx, "SELECT id,email,password_hash,name,avatar,created_at FROM users WHERE id=? AND status='active'", id))
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, "", ErrNotFound
	}
	return user, hash, err
}

func (a *Auth) Register(ctx context.Context, email, password, name string) (User, string, string, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	name = strings.TrimSpace(name)
	if len(email) < 3 || len(email) > 320 || !strings.Contains(email, "@") || name == "" || len([]rune(name)) > 80 {
		return User{}, "", "", ErrInvalid
	}
	hash, err := passwordHash(password)
	if err != nil {
		return User{}, "", "", err
	}
	id, err := newID()
	if err != nil {
		return User{}, "", "", err
	}
	now := nowMillis()
	_, err = a.store.db.ExecContext(ctx, "INSERT INTO users(id,email,password_hash,name,created_at,updated_at) VALUES(?,?,?,?,?,?)", id, email, hash, name, now, now)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return User{}, "", "", ErrConflict
		}
		return User{}, "", "", err
	}
	user, _, err := a.user(ctx, id)
	if err != nil {
		return User{}, "", "", err
	}
	a.audit(ctx, user.Subject, "account.register", user.ID)
	access, refresh, err := a.createSession(ctx, user)
	return user, access, refresh, err
}

func (a *Auth) Login(ctx context.Context, email, password string) (User, string, string, error) {
	var id string
	var hash string
	err := a.store.db.QueryRowContext(ctx, "SELECT id,password_hash FROM users WHERE email=? COLLATE NOCASE AND status='active'", strings.ToLower(strings.TrimSpace(email))).Scan(&id, &hash)
	if err != nil || !verifyPassword(hash, password) {
		return User{}, "", "", ErrUnauthorized
	}
	user, _, err := a.user(ctx, id)
	if err != nil {
		return User{}, "", "", ErrUnauthorized
	}
	a.audit(ctx, user.Subject, "account.login", user.ID)
	access, refresh, err := a.createSession(ctx, user)
	return user, access, refresh, err
}

func (a *Auth) createSession(ctx context.Context, user User) (string, string, error) {
	refresh, hash, err := randomRefresh()
	if err != nil {
		return "", "", err
	}
	sid, err := newID()
	if err != nil {
		return "", "", err
	}
	now := time.Now()
	_, err = a.store.db.ExecContext(ctx, "INSERT INTO sessions(id,subject,current_hash,expires_at,created_at,rotated_at) VALUES(?,?,?,?,?,?)", sid, user.Subject, hash, now.Add(a.refreshTTL).UnixMilli(), now.UnixMilli(), now.UnixMilli())
	if err != nil {
		return "", "", err
	}
	access, err := a.sign(user, sid, now)
	return access, refresh, err
}

func (a *Auth) sign(user User, sid string, now time.Time) (string, error) {
	key, err := a.keys.active()
	if err != nil {
		return "", err
	}
	claims := Claims{RegisteredClaims: jwt.RegisteredClaims{
		Issuer: a.issuer, Audience: jwt.ClaimStrings{a.audience}, Subject: user.Subject,
		IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(a.accessTTL)),
	}, Name: user.Name, Avatar: user.Avatar, Type: "at+jwt", SessionID: sid}
	token := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	token.Header["kid"] = key.Kid
	token.Header["typ"] = "at+jwt"
	return token.SignedString(key.private)
}

func (a *Auth) Parse(token string) (*Claims, error) {
	claims := &Claims{}
	parsed, err := jwt.NewParser(
		jwt.WithValidMethods([]string{jwt.SigningMethodEdDSA.Alg()}),
		jwt.WithIssuer(a.issuer),
		jwt.WithAudience(a.audience),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithLeeway(30*time.Second),
	).ParseWithClaims(token, claims, func(token *jwt.Token) (any, error) {
		if token.Method != jwt.SigningMethodEdDSA || token.Header["typ"] != "at+jwt" {
			return nil, ErrUnauthorized
		}
		kid, ok := token.Header["kid"].(string)
		if !ok {
			return nil, ErrUnauthorized
		}
		key, err := a.keys.byID(kid)
		if err != nil {
			return nil, err
		}
		return key.public, nil
	})
	if err != nil || !parsed.Valid || claims.Type != "at+jwt" ||
		!strings.HasPrefix(claims.Subject, "account:") || claims.SessionID == "" ||
		claims.IssuedAt == nil || claims.ExpiresAt == nil {
		return nil, ErrUnauthorized
	}
	if claims.ExpiresAt.Sub(claims.IssuedAt.Time) > a.accessTTL+time.Minute {
		return nil, ErrUnauthorized
	}
	return claims, nil
}

func (a *Auth) Me(ctx context.Context, subject Subject) (User, error) {
	user, _, err := a.user(ctx, strings.TrimPrefix(string(subject), "account:"))
	return user, err
}

func (a *Auth) UpdateProfile(ctx context.Context, subject Subject, name, avatar *string) (User, error) {
	if name != nil {
		trimmed := strings.TrimSpace(*name)
		if trimmed == "" || len([]rune(trimmed)) > 80 {
			return User{}, ErrInvalid
		}
		if _, err := a.store.db.ExecContext(ctx, "UPDATE users SET name=?,updated_at=? WHERE id=?", trimmed, nowMillis(), strings.TrimPrefix(string(subject), "account:")); err != nil {
			return User{}, err
		}
	}
	if avatar != nil {
		if len(*avatar) > 2048 {
			return User{}, ErrInvalid
		}
		if _, err := a.store.db.ExecContext(ctx, "UPDATE users SET avatar=?,updated_at=? WHERE id=?", strings.TrimSpace(*avatar), nowMillis(), strings.TrimPrefix(string(subject), "account:")); err != nil {
			return User{}, err
		}
	}
	return a.Me(ctx, subject)
}

func (a *Auth) ChangePassword(ctx context.Context, subject Subject, oldPassword, newPassword string) error {
	user, hash, err := a.user(ctx, strings.TrimPrefix(string(subject), "account:"))
	if err != nil || !verifyPassword(hash, oldPassword) {
		return ErrUnauthorized
	}
	newHash, err := passwordHash(newPassword)
	if err != nil {
		return err
	}
	tx, err := a.store.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "UPDATE users SET password_hash=?,updated_at=? WHERE id=?", newHash, nowMillis(), user.ID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE sessions SET revoked_at=? WHERE subject=? AND revoked_at IS NULL", nowMillis(), user.Subject); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO audit_events(at,actor,action,target,result) VALUES(?,?,'account.password',?,'ok')", nowMillis(), user.Subject, user.ID); err != nil {
		return err
	}
	return tx.Commit()
}

func (a *Auth) Refresh(ctx context.Context, raw string) (string, string, error) {
	decoded, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil || len(decoded) != 32 {
		return "", "", ErrUnauthorized
	}
	hash := sha256.Sum256(decoded)
	tx, err := a.store.db.BeginTx(ctx, nil)
	if err != nil {
		return "", "", err
	}
	defer tx.Rollback()
	var sid, subject string
	var previousExpiry, expires int64
	var revoked sql.NullInt64
	err = tx.QueryRowContext(ctx, "SELECT id,subject,previous_expires_at,expires_at,revoked_at FROM sessions WHERE current_hash=?", hash[:]).Scan(&sid, &subject, &previousExpiry, &expires, &revoked)
	current := err == nil
	if errors.Is(err, sql.ErrNoRows) {
		err = tx.QueryRowContext(ctx, "SELECT id,subject,previous_expires_at,expires_at,revoked_at FROM sessions WHERE previous_hash=?", hash[:]).Scan(&sid, &subject, &previousExpiry, &expires, &revoked)
	}
	if err != nil || revoked.Valid || nowMillis() >= expires || !current && nowMillis() >= previousExpiry {
		if sid != "" {
			_, _ = tx.ExecContext(ctx, "UPDATE sessions SET revoked_at=? WHERE id=?", nowMillis(), sid)
			_ = tx.Commit()
		}
		return "", "", ErrUnauthorized
	}
	refresh, nextHash, err := randomRefresh()
	if err != nil {
		return "", "", err
	}
	now := nowMillis()
	_, err = tx.ExecContext(ctx, "UPDATE sessions SET previous_hash=current_hash,current_hash=?,previous_expires_at=?,rotated_at=? WHERE id=?", nextHash, now+30000, now, sid)
	if err != nil {
		return "", "", err
	}
	user, _, err := scanUser(tx.QueryRowContext(ctx, "SELECT id,email,password_hash,name,avatar,created_at FROM users WHERE id=? AND status='active'", strings.TrimPrefix(subject, "account:")))
	if err != nil {
		return "", "", ErrUnauthorized
	}
	if err := tx.Commit(); err != nil {
		return "", "", err
	}
	a.audit(ctx, user.Subject, "account.refresh", sid)
	access, err := a.sign(user, sid, time.Now())
	return access, refresh, err
}

func (a *Auth) Logout(ctx context.Context, raw string) error {
	decoded, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return nil
	}
	hash := sha256.Sum256(decoded)
	var subject string
	_ = a.store.db.QueryRowContext(ctx, "SELECT subject FROM sessions WHERE current_hash=? OR previous_hash=?", hash[:], hash[:]).Scan(&subject)
	_, err = a.store.db.ExecContext(ctx, "UPDATE sessions SET revoked_at=? WHERE current_hash=? OR previous_hash=?", nowMillis(), hash[:], hash[:])
	if subject != "" {
		a.audit(ctx, subject, "account.logout", "")
	}
	return err
}
