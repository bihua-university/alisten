package httpx

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestClientIPUsesLastForwardedEntry(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.RemoteAddr = "10.0.0.1:1234"
	request.Header.Set("X-Forwarded-For", "203.0.113.9, 198.51.100.7")
	if ip := ClientIP(request); ip != "198.51.100.7" {
		t.Fatalf("forwarded client ip = %q", ip)
	}
}

func TestClientIPFallsBackToRemoteAddr(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.RemoteAddr = "10.0.0.1:1234"
	if ip := ClientIP(request); ip != "10.0.0.1" {
		t.Fatalf("remote client ip = %q", ip)
	}
}
