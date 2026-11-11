package user

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func callJSON(t *testing.T, handler http.Handler, method, path, token string, input any, target any) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	if input != nil {
		if err := json.NewEncoder(&body).Encode(input); err != nil {
			t.Fatal(err)
		}
	}
	request := httptest.NewRequest(method, path, &body)
	request.Header.Set("Content-Type", "application/json")
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if target != nil && response.Code < 300 {
		if err := json.Unmarshal(response.Body.Bytes(), target); err != nil {
			t.Fatalf("decode %s %s: %v: %s", method, path, err, response.Body.String())
		}
	}
	return response
}

func TestRefreshCookieFlow(t *testing.T) {
	auth := testAuth(t)
	handler := NewHandler(auth.store, auth, Options{CookieName: "refresh"})
	var registered authResponse
	response := callJSON(t, handler, http.MethodPost, "/api/user/register", "", map[string]string{"email": "owner@example.test", "password": "correct horse", "name": "Owner"}, &registered)
	cookies := response.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || !cookies[0].Secure {
		t.Fatalf("refresh cookie flags: %#v", cookies)
	}
	cookie := cookies[0]
	if cookie.Path != "/api/user" || cookie.MaxAge != 30*86400 || cookie.Expires.Before(time.Now().Add(29*24*time.Hour)) {
		t.Fatalf("refresh cookie is not persistent: %#v", cookie)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/user/refresh", nil)
	request.AddCookie(cookie)
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("refresh: %d %s", recorder.Code, response.Body.String())
	}
	var refreshed authResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &refreshed); err != nil || refreshed.ExpiresAt <= time.Now().UnixMilli() {
		t.Fatalf("refresh response: %v %#v", err, refreshed)
	}
	refreshedCookies := recorder.Result().Cookies()
	if len(refreshedCookies) != 1 {
		t.Fatalf("rotated refresh cookie: %#v", refreshedCookies)
	}
	logoutRequest := httptest.NewRequest(http.MethodPost, "/api/user/logout", nil)
	logoutRequest.AddCookie(refreshedCookies[0])
	logoutRecorder := httptest.NewRecorder()
	handler.ServeHTTP(logoutRecorder, logoutRequest)
	if logoutRecorder.Code != http.StatusOK {
		t.Fatalf("logout: %d %s", logoutRecorder.Code, logoutRecorder.Body.String())
	}
	clearedCookies := logoutRecorder.Result().Cookies()
	if len(clearedCookies) != 1 || clearedCookies[0].MaxAge >= 0 {
		t.Fatalf("logout cookie was not cleared: %#v", clearedCookies)
	}
	retryRequest := httptest.NewRequest(http.MethodPost, "/api/user/refresh", nil)
	retryRequest.AddCookie(refreshedCookies[0])
	retryRecorder := httptest.NewRecorder()
	handler.ServeHTTP(retryRecorder, retryRequest)
	if retryRecorder.Code != http.StatusUnauthorized {
		t.Fatalf("logged out session refreshed: %d", retryRecorder.Code)
	}
}

func TestUserServiceDoesNotServeRooms(t *testing.T) {
	auth := testAuth(t)
	handler := NewHandler(auth.store, auth, Options{})
	response := callJSON(t, handler, http.MethodGet, "/api/house/search", "", nil, nil)
	if response.Code != http.StatusNotFound {
		t.Fatalf("house route must not be served by livehouse-user: %d", response.Code)
	}
}
