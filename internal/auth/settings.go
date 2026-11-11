package auth

import "time"

// Settings is the JWT configuration shared by the token issuer
// (livehouse-user) and the verifier (livehouse-api).
type Settings struct {
	Issuer           string `json:"issuer"`
	Audience         string `json:"audience"`
	AccessTTLSeconds int    `json:"accessTtlSeconds"`
}

// AccessTTL returns the access token lifetime, defaulting to one hour.
func (s Settings) AccessTTL() time.Duration {
	if s.AccessTTLSeconds <= 0 {
		return time.Hour
	}
	return time.Duration(s.AccessTTLSeconds) * time.Second
}
