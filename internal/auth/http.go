package auth

import (
	"net/http"
	"strings"
	"time"
)

func Bearer(r *http.Request) string {
	value := r.Header.Get("Authorization")
	if len(value) > 7 && strings.EqualFold(value[:7], "Bearer ") {
		return strings.TrimSpace(value[7:])
	}
	return ""
}

func Recent(claims *Claims, maxAge time.Duration) bool {
	return claims != nil && claims.IssuedAt != nil && time.Since(claims.IssuedAt.Time) <= maxAge
}
