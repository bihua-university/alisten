package httpx

import (
	"testing"
	"time"
)

func TestRateLimiterPerKey(t *testing.T) {
	limiter := NewRateLimiter()
	if !limiter.Allow("account:a", 1, time.Minute) {
		t.Fatal("first request rejected")
	}
	if limiter.Allow("account:a", 1, time.Minute) {
		t.Fatal("second request allowed")
	}
	if !limiter.Allow("account:b", 1, time.Minute) {
		t.Fatal("request from another key rejected")
	}
}
