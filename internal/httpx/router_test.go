package httpx

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRouterStaticPriorityAndParameters(t *testing.T) {
	router := NewRouter()
	router.GET("/api/house/{id}", func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, "room:%s", r.PathValue("id"))
	})
	router.GET("/api/house/{id}/code", func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, "daily:%s", r.PathValue("id"))
	})
	router.GET("/api/house/codes/{code}", func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, "preview:%s", r.PathValue("code"))
	})
	router.POST("/api/house/codes/{code}/accept", func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, "accept:%s", r.PathValue("code"))
	})
	for _, test := range []struct {
		method string
		path   string
		want   string
	}{
		{http.MethodGet, "/api/house/room", "room:room"},
		{http.MethodGet, "/api/house/room/", "room:room"},
		{http.MethodGet, "/api/house/room/code", "daily:room"},
		{http.MethodGet, "/api/house/codes/ABC123", "preview:ABC123"},
		{http.MethodPost, "/api/house/codes/ABC123/accept", "accept:ABC123"},
		{http.MethodHead, "/api/house/room", "room:room"},
	} {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(test.method, test.path, nil))
		if response.Body.String() != test.want {
			t.Fatalf("%s %s = %q, want %q", test.method, test.path, response.Body.String(), test.want)
		}
	}
}

func TestRouterNotFoundAndMethodNotAllowed(t *testing.T) {
	router := NewRouter()
	router.GET("/api/house/{id}", func(http.ResponseWriter, *http.Request) {})
	router.POST("/api/house/{id}/members", func(http.ResponseWriter, *http.Request) {})

	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodDelete, "/api/house/room", nil))
	if response.Code != http.StatusMethodNotAllowed || response.Header().Get("Allow") != "GET" {
		t.Fatalf("method status = %d, allow = %q", response.Code, response.Header().Get("Allow"))
	}
	for _, path := range []string{"/missing", "/api/house", "/api/house/room/nope"} {
		response = httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if response.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d", path, response.Code)
		}
	}
}
