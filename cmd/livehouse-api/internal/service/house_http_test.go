package service

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type fakeAuthenticator map[string]*Claims

func (f fakeAuthenticator) Parse(token string) (*Claims, error) {
	claims, ok := f[token]
	if !ok {
		return nil, ErrUnauthorized
	}
	return claims, nil
}

func testClaims(subject string) *Claims {
	return &Claims{RegisteredClaims: jwt.RegisteredClaims{Subject: subject, IssuedAt: jwt.NewNumericDate(time.Now())}, Type: "at+jwt", SessionID: "session"}
}

func testHouseHandler(t *testing.T) (http.Handler, *Store) {
	t.Helper()
	store := testStore(t)
	auth := fakeAuthenticator{"owner": testClaims("account:owner"), "member": testClaims("account:member")}
	return NewHouseHandler(store, auth, nil, nil, Options{InternalToken: "internal", PublicBaseURL: "https://app.test"}), store
}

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

func TestRoomHTTPFlow(t *testing.T) {
	handler, _ := testHouseHandler(t)
	var created struct {
		HouseID string `json:"houseId"`
	}
	response := callJSON(t, handler, http.MethodPost, "/api/house/add", "owner", map[string]string{"name": "Secret", "visibility": "private"}, &created)
	if response.Code != http.StatusOK || created.HouseID == "" {
		t.Fatalf("create room: %d %s", response.Code, response.Body.String())
	}
	var anonymous []RoomListItem
	callJSON(t, handler, http.MethodGet, "/api/house/search", "", nil, &anonymous)
	if len(anonymous) != 0 {
		t.Fatalf("private room returned to anonymous search: %#v", anonymous)
	}
	response = callJSON(t, handler, http.MethodGet, "/api/house/"+created.HouseID, "", nil, nil)
	if response.Code != http.StatusNotFound {
		t.Fatalf("anonymous read private room: %d", response.Code)
	}
	var daily struct {
		Code string `json:"code"`
		URL  string `json:"url"`
	}
	response = callJSON(t, handler, http.MethodGet, "/api/house/"+created.HouseID+"/code", "owner", nil, &daily)
	if response.Code != http.StatusOK || len(daily.Code) != 6 || daily.URL != "https://app.test/invite/"+daily.Code {
		t.Fatalf("get room code: %d %s", response.Code, response.Body.String())
	}
	var preview RoomCodePreview
	response = callJSON(t, handler, http.MethodGet, "/api/house/codes/"+daily.Code, "", nil, &preview)
	if response.Code != http.StatusOK || preview.HouseID != created.HouseID {
		t.Fatalf("preview room code: %d %s", response.Code, response.Body.String())
	}
	var accepted struct {
		HouseID string `json:"houseId"`
	}
	response = callJSON(t, handler, http.MethodPost, "/api/house/codes/"+daily.Code+"/accept", "member", nil, &accepted)
	if response.Code != http.StatusOK || accepted.HouseID != created.HouseID {
		t.Fatalf("accept room code: %d %s", response.Code, response.Body.String())
	}
	response = callJSON(t, handler, http.MethodPost, "/api/house/"+created.HouseID+"/invites", "owner", nil, nil)
	if response.Code != http.StatusNotFound {
		t.Fatalf("legacy invites must be removed: %d", response.Code)
	}
	var visible []RoomListItem
	callJSON(t, handler, http.MethodGet, "/api/house/search", "member", nil, &visible)
	if len(visible) != 1 || visible[0].Role != RoleMember {
		t.Fatalf("member search: %#v", visible)
	}
	var policy RoomPolicy
	response = callJSON(t, handler, http.MethodGet, "/internal/rooms/"+created.HouseID+"/policy", "internal", nil, &policy)
	if response.Code != http.StatusOK || len(policy.Members) != 2 || policy.Visibility != Private {
		t.Fatalf("policy: %d %#v", response.Code, policy)
	}
	response = callJSON(t, handler, http.MethodGet, "/internal/rooms/"+created.HouseID+"/policy", "", nil, nil)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("internal policy without token: %d", response.Code)
	}
}
