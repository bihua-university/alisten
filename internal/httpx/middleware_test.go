package httpx

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCORSAllowlist(t *testing.T) {
	handler := CORS(CORSOptions{AllowedOrigins: []string{"https://app.test"}, AllowCredentials: true})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("Origin", "https://app.test")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Header().Get("Access-Control-Allow-Origin") != "https://app.test" || response.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("allowed origin headers: %#v", response.Header())
	}
	request = httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("Origin", "https://other.test")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("unexpected origin: %#v", response.Header())
	}
}

func TestCORSAllowlistPreflight(t *testing.T) {
	handler := CORS(CORSOptions{AllowedOrigins: []string{"https://app.test"}})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Fatal("preflight reached the application")
	}))
	request := httptest.NewRequest(http.MethodOptions, "/", nil)
	request.Header.Set("Origin", "https://app.test")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	header := response.Header()
	if response.Code != http.StatusNoContent || header.Get("Access-Control-Allow-Origin") != "https://app.test" || header.Get("Vary") != "Origin" {
		t.Fatalf("allowlist preflight: %d %#v", response.Code, header)
	}
	if header.Get("Access-Control-Allow-Methods") == "" || header.Get("Access-Control-Allow-Headers") == "" {
		t.Fatalf("missing preflight headers: %#v", header)
	}
}

func TestCORSWildcardPreflight(t *testing.T) {
	handler := CORS(CORSOptions{AllowAll: true, Methods: "POST, GET, OPTIONS", ExposeHeaders: "Content-Length"})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Fatal("preflight reached the application")
	}))
	request := httptest.NewRequest(http.MethodOptions, "/", nil)
	request.Header.Set("Origin", "https://app.test")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent || response.Header().Get("Access-Control-Allow-Origin") != "*" || response.Header().Get("Access-Control-Expose-Headers") != "Content-Length" || response.Header().Get("Access-Control-Allow-Methods") != "POST, GET, OPTIONS" {
		t.Fatalf("wildcard preflight: %d %#v", response.Code, response.Header())
	}
}

// 预检专属的头不应出现在实际请求上；连续请求也要复用到正确的值。
func TestCORSActualRequest(t *testing.T) {
	handler := CORS(CORSOptions{AllowAll: true, Methods: "POST, GET, OPTIONS", ExposeHeaders: "Content-Length"})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	for i := 0; i < 2; i++ {
		request := httptest.NewRequest(http.MethodGet, "/", nil)
		request.Header.Set("Origin", "https://app.test")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		header := response.Header()
		if header.Get("Access-Control-Allow-Origin") != "*" || header.Get("Access-Control-Expose-Headers") != "Content-Length" {
			t.Fatalf("actual request headers: %#v", header)
		}
		if header.Get("Access-Control-Allow-Methods") != "" || header.Get("Access-Control-Allow-Headers") != "" {
			t.Fatalf("preflight headers leaked into actual request: %#v", header)
		}
	}
}

func TestCORSIgnoresRequestsWithoutOrigin(t *testing.T) {
	handler := CORS(CORSOptions{AllowAll: true})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/", nil))
	if response.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("non-CORS request headers: %#v", response.Header())
	}
}

func TestRecoverPanic(t *testing.T) {
	handler := RecoverPanic(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("boom")
	}))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/", nil))
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("panic status = %d", response.Code)
	}
}
