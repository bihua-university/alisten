package service

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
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
	var privateView RoomListItem
	response = callJSON(t, handler, http.MethodGet, "/api/house/"+created.HouseID, "", nil, &privateView)
	if response.Code != http.StatusOK || privateView.ID != created.HouseID || privateView.HasPassword {
		t.Fatalf("anonymous read private room: %d %s", response.Code, response.Body.String())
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

func callGuestJSON(t *testing.T, handler http.Handler, method, path, guestID string, input any, target any) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	if input != nil {
		if err := json.NewEncoder(&body).Encode(input); err != nil {
			t.Fatal(err)
		}
	}
	request := httptest.NewRequest(method, path, &body)
	request.Header.Set("Content-Type", "application/json")
	if guestID != "" {
		request.Header.Set("X-Guest-Id", guestID)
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

func TestHashRoomPasswordAndGuestIDValidation(t *testing.T) {
	sum := sha256.Sum256([]byte("room1:secret"))
	if got := hashRoomPassword("room1", "secret"); got != hex.EncodeToString(sum[:]) || len(got) != 64 {
		t.Fatalf("password hash is not sha256(roomID:password): %s", got)
	}
	for _, id := range []string{"abcd1234", "12345678-90_abcd", strings.Repeat("a", 64)} {
		if !validGuestID(id) {
			t.Fatalf("valid guest id rejected: %q", id)
		}
	}
	for _, id := range []string{"short", "short12", "bad!char123", strings.Repeat("a", 65), "中文游客标识1234"} {
		if validGuestID(id) {
			t.Fatalf("invalid guest id accepted: %q", id)
		}
	}
}

func TestGuestRoomHTTPFlow(t *testing.T) {
	handler, _ := testHouseHandler(t)
	const guestID = "guest-abc-123456"
	profile := map[string]any{}
	response := callGuestJSON(t, handler, http.MethodPost, "/api/house/guest-profile", guestID, map[string]string{"name": "小客", "avatar": "https://img.test/a.png"}, &profile)
	if response.Code != http.StatusOK || profile["subject"] != "guest:"+guestID || profile["name"] != "小客" {
		t.Fatalf("save guest profile: %d %s", response.Code, response.Body.String())
	}
	var created struct {
		HouseID string `json:"houseId"`
	}
	response = callGuestJSON(t, handler, http.MethodPost, "/api/house/add", guestID, map[string]any{"name": "Guest room", "visibility": "public", "password": "pass123"}, &created)
	if response.Code != http.StatusOK || created.HouseID == "" {
		t.Fatalf("guest create room: %d %s", response.Code, response.Body.String())
	}
	var view RoomListItem
	response = callGuestJSON(t, handler, http.MethodGet, "/api/house/"+created.HouseID, "other-guest-123", nil, &view)
	if response.Code != http.StatusOK || !view.HasPassword || view.Role != RoleMember {
		t.Fatalf("public password room view: %d %s", response.Code, response.Body.String())
	}
	var policy RoomPolicy
	response = callJSON(t, handler, http.MethodGet, "/internal/rooms/"+created.HouseID+"/policy", "internal", nil, &policy)
	if response.Code != http.StatusOK || policy.PasswordHash != hashRoomPassword(created.HouseID, "pass123") || !policy.AllowGuests || len(policy.Members) != 1 {
		t.Fatalf("policy with password: %d %#v", response.Code, policy)
	}
	var members struct {
		Members []Member `json:"members"`
	}
	response = callGuestJSON(t, handler, http.MethodGet, "/api/house/"+created.HouseID+"/members", "", nil, &members)
	if response.Code != http.StatusOK || len(members.Members) != 1 || members.Members[0].Name != "小客" || members.Members[0].Avatar != "https://img.test/a.png" {
		t.Fatalf("members with guest profile: %d %s", response.Code, response.Body.String())
	}
	password := "new-pass"
	response = callGuestJSON(t, handler, http.MethodPatch, "/api/house/"+created.HouseID, guestID, map[string]any{"password": password}, nil)
	if response.Code != http.StatusOK {
		t.Fatalf("guest owner update password: %d %s", response.Code, response.Body.String())
	}
	emptyPassword := ""
	response = callGuestJSON(t, handler, http.MethodPatch, "/api/house/"+created.HouseID, guestID, map[string]any{"password": emptyPassword}, nil)
	if response.Code != http.StatusOK {
		t.Fatalf("guest owner clear password: %d %s", response.Code, response.Body.String())
	}
	response = callJSON(t, handler, http.MethodPatch, "/api/house/"+created.HouseID, "", map[string]any{"password": "x"}, nil)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous update room password: %d", response.Code)
	}
}
