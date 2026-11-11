package service

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/bihua-university/alisten/internal/acl"
	"github.com/bihua-university/alisten/internal/auth"
	"github.com/bihua-university/alisten/internal/httpx"
	"github.com/bihua-university/alisten/internal/logx"
)

type Options struct {
	InternalToken string
	PublicBaseURL string
	CORSOrigins   []string
}

type HouseHandler struct {
	store    *Store
	auth     auth.TokenAuthenticator
	worker   *WorkerClient
	profiles ProfileLookup
	options  Options
	limiter  *httpx.RateLimiter
	origins  map[string]bool
}

func NewHouseHandler(store *Store, auth auth.TokenAuthenticator, worker *WorkerClient, profiles ProfileLookup, options Options) http.Handler {
	h := &HouseHandler{store: store, auth: auth, worker: worker, profiles: profiles, options: options, limiter: httpx.NewRateLimiter(), origins: make(map[string]bool)}
	for _, origin := range options.CORSOrigins {
		h.origins[strings.TrimSpace(origin)] = true
	}
	router := httpx.NewRouter()
	router.GET("/healthz", h.health)
	router.GET("/readyz", h.ready)
	router.POST("/api/house/add", h.createRoom)
	router.GET("/api/house/search", h.searchRooms)
	router.POST("/api/house/search", h.searchRooms)
	router.GET("/api/house/codes/{code}", h.previewRoomCode)
	router.POST("/api/house/codes/{code}/accept", h.acceptRoomCode)
	router.GET("/api/house/{id}", h.getRoom)
	router.PATCH("/api/house/{id}", h.updateRoom)
	router.DELETE("/api/house/{id}", h.deleteRoom)
	router.GET("/api/house/{id}/members", h.members)
	router.DELETE("/api/house/{id}/members/{subject}", h.removeMember)
	router.PATCH("/api/house/{id}/members/{subject}", h.setRole)
	router.POST("/api/house/{id}/transfer", h.transfer)
	router.POST("/api/house/{id}/leave", h.leave)
	router.GET("/api/house/{id}/code", h.roomCode)
	router.GET("/internal/rooms/{id}/policy", h.policy)
	router.GET("/internal/rooms/{id}/members", h.internalMembers)
	return httpx.CORS(httpx.CORSOptions{AllowedOrigins: options.CORSOrigins, AllowCredentials: true})(httpx.RecoverPanic(router))
}

func writeError(w http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	message := "服务暂不可用"
	switch {
	case errors.Is(err, ErrNotFound):
		status, message = http.StatusNotFound, "房间不存在或需要邀请"
	case errors.Is(err, ErrUnauthorized):
		status, message = http.StatusUnauthorized, "请先登录或重新登录"
	case errors.Is(err, ErrForbidden):
		status, message = http.StatusForbidden, "没有执行此操作的权限"
	case errors.Is(err, ErrConflict):
		status, message = http.StatusConflict, "操作与当前状态冲突"
	case errors.Is(err, ErrInvalid):
		status, message = http.StatusBadRequest, "请求参数无效"
	}
	httpx.WriteJSON(w, status, map[string]string{"error": message})
}

func decode[T any](w http.ResponseWriter, r *http.Request, target *T) bool {
	if err := httpx.DecodeStrict(r, target); err != nil {
		writeError(w, ErrInvalid)
		return false
	}
	return true
}

func bearer(r *http.Request) string {
	return auth.Bearer(r)
}

func (h *HouseHandler) optionalClaims(r *http.Request) (*auth.Claims, error) {
	if bearer(r) == "" {
		return nil, nil
	}
	return h.auth.Parse(bearer(r))
}

func (h *HouseHandler) requiredClaims(r *http.Request) (*auth.Claims, error) {
	if bearer(r) == "" {
		return nil, ErrUnauthorized
	}
	return h.auth.Parse(bearer(r))
}

func recent(claims *auth.Claims) bool {
	return auth.Recent(claims, 10*time.Minute)
}

func validID(value string) bool {
	if value == "" || len(value) > 128 {
		return false
	}
	for _, char := range value {
		if !(char >= 'a' && char <= 'z' || char >= 'A' && char <= 'Z' || char >= '0' && char <= '9' || strings.ContainsRune(":_-", char)) {
			return false
		}
	}
	return true
}

func (h *HouseHandler) health(w http.ResponseWriter, _ *http.Request) {
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *HouseHandler) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), time.Second)
	defer cancel()
	if err := h.store.Ping(ctx); err != nil {
		httpx.WriteJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unavailable"})
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}

func (h *HouseHandler) createRoom(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if !h.limiter.Allow("create:"+claims.Subject, 5, time.Hour) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "创建房间过于频繁"})
		return
	}
	var input struct {
		Name       string     `json:"name"`
		Desc       string     `json:"desc"`
		Visibility Visibility `json:"visibility"`
	}
	if !decode(w, r, &input) {
		return
	}
	room, err := h.store.CreateRoom(r.Context(), Subject(claims.Subject), CreateRoomInput{Name: input.Name, Description: input.Desc, Visibility: input.Visibility})
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"houseId": room.ID})
}

func (h *HouseHandler) searchRooms(w http.ResponseWriter, r *http.Request) {
	claims, err := h.optionalClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	keyword := r.URL.Query().Get("keyword")
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if r.Method == http.MethodPost {
		var input struct {
			Keyword string `json:"keyword"`
			Limit   int    `json:"limit"`
			Offset  int    `json:"offset"`
		}
		if !decode(w, r, &input) {
			return
		}
		keyword, limit, offset = input.Keyword, input.Limit, input.Offset
	}
	if !h.limiter.Allow("search:"+httpx.ClientIP(r), 120, time.Minute) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "请求过于频繁"})
		return
	}
	var viewer *Subject
	if claims != nil {
		subject := Subject(claims.Subject)
		viewer = &subject
	}
	rooms, _, err := h.store.SearchVisible(r.Context(), viewer, keyword, limit, offset)
	if err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		if runtimeRooms, err := h.worker.ListRooms(r.Context()); err == nil {
			populations := make(map[string]int, len(runtimeRooms))
			for _, room := range runtimeRooms {
				populations[room.ID] = room.Population
			}
			for index := range rooms {
				rooms[index].Population = populations[rooms[index].ID]
			}
		}
	}
	httpx.WriteJSON(w, http.StatusOK, rooms)
}

func (h *HouseHandler) visibleRoom(r *http.Request, claims *auth.Claims) (Room, acl.Role, error) {
	room, err := h.store.GetRoom(r.Context(), r.PathValue("id"))
	if err != nil {
		return Room{}, "", err
	}
	var stored Role
	if claims != nil {
		stored, err = h.store.Role(r.Context(), room.ID, Subject(claims.Subject))
		if err != nil {
			return Room{}, "", err
		}
	}
	role := acl.ResolveRole(room.Visibility, claims != nil, stored)
	if !acl.CanView(room.Visibility, claims != nil, stored) {
		return Room{}, "", ErrNotFound
	}
	return room, role, nil
}

func (h *HouseHandler) getRoom(w http.ResponseWriter, r *http.Request) {
	claims, err := h.optionalClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	room, role, err := h.visibleRoom(r, claims)
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, RoomListItem{ID: room.ID, Name: room.Name, Description: room.Description, Visibility: room.Visibility, CreateTime: room.CreatedAt, Ultimate: room.Ultimate, Role: role, CanEnter: true})
}

func (h *HouseHandler) updateRoom(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	var input struct {
		Name       *string     `json:"name"`
		Desc       *string     `json:"desc"`
		Visibility *Visibility `json:"visibility"`
	}
	if !decode(w, r, &input) {
		return
	}
	if input.Visibility != nil && !recent(claims) {
		writeError(w, ErrUnauthorized)
		return
	}
	room, err := h.store.UpdateRoom(r.Context(), r.PathValue("id"), Subject(claims.Subject), RoomPatch{Name: input.Name, Description: input.Desc, Visibility: input.Visibility})
	if err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil && input.Visibility != nil {
		h.worker.InvalidatePolicy(r.Context(), room.ID)
	}
	httpx.WriteJSON(w, http.StatusOK, room)
}

func (h *HouseHandler) deleteRoom(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if !recent(claims) {
		writeError(w, ErrUnauthorized)
		return
	}
	if err := h.store.DeleteRoom(r.Context(), r.PathValue("id"), Subject(claims.Subject)); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.DeleteRoom(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) members(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if _, _, err := h.visibleRoom(r, claims); err != nil {
		writeError(w, err)
		return
	}
	members, err := h.store.ListMembers(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, err)
		return
	}
	h.attachProfiles(r.Context(), members)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"members": members})
}

// attachProfiles fills member names and avatars from livehouse-user. A lookup
// failure degrades to subjects only instead of failing room management.
func (h *HouseHandler) attachProfiles(ctx context.Context, members []Member) {
	if h.profiles == nil || len(members) == 0 {
		return
	}
	ids := make([]string, 0, len(members))
	for _, member := range members {
		if id, ok := accountID(member.Subject); ok {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return
	}
	profiles, err := h.profiles.Lookup(ctx, ids)
	if err != nil {
		logx.Errorf("lookup user profiles: %v", err)
		return
	}
	for index := range members {
		if id, ok := accountID(members[index].Subject); ok {
			if profile, ok := profiles[id]; ok {
				members[index].Name = profile.Name
				members[index].Avatar = profile.Avatar
			}
		}
	}
}

func accountID(subject string) (string, bool) {
	id, ok := strings.CutPrefix(subject, "account:")
	return id, ok && id != ""
}

// accountExists reports whether livehouse-user knows the account. A lookup
// failure is logged and treated as existing so room management keeps working
// while the user service is unavailable.
func (h *HouseHandler) accountExists(ctx context.Context, id string) bool {
	if h.profiles == nil {
		return true
	}
	profiles, err := h.profiles.Lookup(ctx, []string{id})
	if err != nil {
		logx.Errorf("lookup account %s: %v", id, err)
		return true
	}
	_, ok := profiles[id]
	return ok
}

func (h *HouseHandler) removeMember(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := h.store.RemoveMember(r.Context(), r.PathValue("id"), Subject(claims.Subject), Subject(r.PathValue("subject"))); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.InvalidatePolicy(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) setRole(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	var input struct {
		Role Role `json:"role"`
	}
	if !decode(w, r, &input) {
		return
	}
	target := Subject(r.PathValue("subject"))
	if id, ok := accountID(string(target)); ok {
		if !h.accountExists(r.Context(), id) {
			writeError(w, ErrNotFound)
			return
		}
	}
	if err := h.store.SetMemberRole(r.Context(), r.PathValue("id"), Subject(claims.Subject), target, input.Role); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.InvalidatePolicy(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) transfer(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if !recent(claims) {
		writeError(w, ErrUnauthorized)
		return
	}
	var input struct {
		Subject Subject `json:"subject"`
	}
	if !decode(w, r, &input) {
		return
	}
	if err := h.store.Transfer(r.Context(), r.PathValue("id"), Subject(claims.Subject), input.Subject); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.InvalidatePolicy(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) leave(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := h.store.Leave(r.Context(), r.PathValue("id"), Subject(claims.Subject)); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.InvalidatePolicy(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) roomCode(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if !h.limiter.Allow("room-code-read:"+claims.Subject, 60, time.Hour) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "获取房间码过于频繁"})
		return
	}
	daily, err := h.store.GetRoomCode(r.Context(), r.PathValue("id"), Subject(claims.Subject))
	if err != nil {
		writeError(w, err)
		return
	}
	base, err := url.Parse(h.options.PublicBaseURL)
	if err != nil {
		writeError(w, err)
		return
	}
	base.Path = strings.TrimRight(base.Path, "/") + "/invite/" + daily.Code
	if r.URL.Query().Get("env") == "canary" {
		base.RawQuery = "env=canary"
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"url": base.String(), "code": daily.Code, "expiresAt": daily.ExpiresAt})
}

func (h *HouseHandler) previewRoomCode(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Referrer-Policy", "no-referrer")
	if !h.limiter.Allow("room-code-preview:"+httpx.ClientIP(r), 30, time.Minute) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "请求过于频繁"})
		return
	}
	preview, err := h.store.PreviewRoomCode(r.Context(), r.PathValue("code"))
	if err != nil {
		writeError(w, ErrNotFound)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, preview)
}

func (h *HouseHandler) acceptRoomCode(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if !h.limiter.Allow("room-code-accept:"+claims.Subject, 10, time.Minute) || !h.limiter.Allow("room-code-accept-ip:"+httpx.ClientIP(r), 30, time.Minute) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "请求过于频繁"})
		return
	}
	roomID, err := h.store.AcceptRoomCode(r.Context(), r.PathValue("code"), Subject(claims.Subject))
	if err != nil {
		writeError(w, ErrNotFound)
		return
	}
	if h.worker != nil {
		h.worker.InvalidatePolicy(r.Context(), roomID)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"houseId": roomID})
}

func (h *HouseHandler) internal(w http.ResponseWriter, r *http.Request) bool {
	expected := h.options.InternalToken
	provided := bearer(r)
	if expected == "" || subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) != 1 {
		writeError(w, ErrUnauthorized)
		return false
	}
	return true
}

func (h *HouseHandler) policy(w http.ResponseWriter, r *http.Request) {
	if !h.internal(w, r) {
		return
	}
	policy, err := h.store.Policy(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, policy)
}

func (h *HouseHandler) internalMembers(w http.ResponseWriter, r *http.Request) {
	if !h.internal(w, r) {
		return
	}
	members, err := h.store.ListMembers(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"members": members})
}
