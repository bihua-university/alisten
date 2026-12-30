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
	router.POST("/api/house/guest-profile", h.saveGuestProfile)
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
	return httpx.CORS(httpx.CORSOptions{AllowedOrigins: options.CORSOrigins, AllowCredentials: true, Headers: "Authorization, Content-Type, X-Guest-Id"})(httpx.RecoverPanic(router))
}

func writeError(w http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	message := "服务暂不可用"
	switch {
	case errors.Is(err, ErrNotFound):
		status, message = http.StatusNotFound, "房间不存在或需要邀请"
	case errors.Is(err, ErrUnauthorized):
		status, message = http.StatusUnauthorized, "请先登录或重新登录"
	case errors.Is(err, ErrPasswordRequired):
		status, message = http.StatusForbidden, "请输入房间密码"
	case errors.Is(err, ErrPasswordWrong):
		status, message = http.StatusForbidden, "房间密码错误"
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

func guestIDFromRequest(r *http.Request) string {
	if id := strings.TrimSpace(r.Header.Get("X-Guest-Id")); id != "" {
		return id
	}
	return strings.TrimSpace(r.URL.Query().Get("guestId"))
}

func defaultGuestName(guestID string) string {
	if len(guestID) > 8 {
		guestID = guestID[len(guestID)-8:]
	}
	return "游客(" + guestID + ")"
}

func (h *HouseHandler) subjectFor(r *http.Request) (Subject, *auth.Claims, error) {
	if token := bearer(r); token != "" {
		if h.auth == nil {
			return "", nil, ErrUnauthorized
		}
		claims, err := h.auth.Parse(token)
		if err != nil || claims == nil {
			return "", nil, ErrUnauthorized
		}
		return Subject(claims.Subject), claims, nil
	}
	guestID := guestIDFromRequest(r)
	if guestID == "" {
		return "", nil, nil
	}
	if !validGuestID(guestID) {
		return "", nil, ErrInvalid
	}
	return Subject("guest:" + guestID), nil, nil
}

func (h *HouseHandler) requiredSubject(r *http.Request) (Subject, error) {
	subject, _, err := h.subjectFor(r)
	if err != nil {
		return "", err
	}
	if subject == "" {
		return "", ErrUnauthorized
	}
	return subject, nil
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

func (h *HouseHandler) saveGuestProfile(w http.ResponseWriter, r *http.Request) {
	guestID := strings.TrimSpace(r.Header.Get("X-Guest-Id"))
	if guestID == "" {
		writeError(w, ErrUnauthorized)
		return
	}
	if !validGuestID(guestID) {
		writeError(w, ErrInvalid)
		return
	}
	var input struct {
		Name   string `json:"name"`
		Avatar string `json:"avatar"`
	}
	if !decode(w, r, &input) {
		return
	}
	subject := Subject("guest:" + guestID)
	if err := h.store.UpsertGuestProfile(r.Context(), subject, input.Name, input.Avatar); err != nil {
		writeError(w, err)
		return
	}
	name, avatar, err := h.store.GuestProfile(r.Context(), subject)
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"subject": string(subject), "name": name, "avatar": avatar})
}

func (h *HouseHandler) createRoom(w http.ResponseWriter, r *http.Request) {
	subject, _, err := h.subjectFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if subject == "" {
		writeError(w, ErrUnauthorized)
		return
	}
	if !h.limiter.Allow("create:"+string(subject), 10, time.Hour) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "创建房间过于频繁"})
		return
	}
	var input struct {
		Name       string     `json:"name"`
		Desc       string     `json:"desc"`
		Visibility Visibility `json:"visibility"`
		Password   string     `json:"password"`
		OwnerName  string     `json:"ownerName"`
	}
	if !decode(w, r, &input) {
		return
	}
	visibility := input.Visibility
	if visibility == "" {
		visibility = Public
	}
	room, err := h.store.CreateRoom(r.Context(), subject, CreateRoomInput{Name: input.Name, Description: input.Desc, Visibility: visibility, Password: input.Password, OwnerName: input.OwnerName})
	if err != nil {
		writeError(w, err)
		return
	}
	if strings.HasPrefix(string(subject), "guest:") && strings.TrimSpace(input.OwnerName) == "" {
		if name, _, err := h.store.GuestProfile(r.Context(), subject); err == nil && name == "" {
			_ = h.store.UpsertGuestProfile(r.Context(), subject, defaultGuestName(strings.TrimPrefix(string(subject), "guest:")), "")
		}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"houseId": room.ID})
}

func (h *HouseHandler) searchRooms(w http.ResponseWriter, r *http.Request) {
	subject, _, err := h.subjectFor(r)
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
	if subject != "" {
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

func (h *HouseHandler) visibleRoom(r *http.Request, subject Subject) (Room, acl.Role, error) {
	room, err := h.store.GetRoom(r.Context(), r.PathValue("id"))
	if err != nil {
		return Room{}, "", err
	}
	var stored Role
	if subject != "" {
		stored, err = h.store.Role(r.Context(), room.ID, subject)
		if err != nil {
			return Room{}, "", err
		}
	}
	role := acl.ResolveRole(room.Visibility, subject != "", stored)
	return room, role, nil
}

func (h *HouseHandler) getRoom(w http.ResponseWriter, r *http.Request) {
	subject, _, err := h.subjectFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	room, role, err := h.visibleRoom(r, subject)
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, RoomListItem{ID: room.ID, Name: room.Name, Description: room.Description, Visibility: room.Visibility, CreateTime: room.CreatedAt, Ultimate: room.Ultimate, Role: role, CanEnter: true, HasPassword: room.HasPassword})
}

func (h *HouseHandler) updateRoom(w http.ResponseWriter, r *http.Request) {
	subject, err := h.requiredSubject(r)
	if err != nil {
		writeError(w, err)
		return
	}
	var input struct {
		Name       *string     `json:"name"`
		Desc       *string     `json:"desc"`
		Visibility *Visibility `json:"visibility"`
		Password   *string     `json:"password"`
	}
	if !decode(w, r, &input) {
		return
	}
	room, err := h.store.UpdateRoom(r.Context(), r.PathValue("id"), subject, RoomPatch{Name: input.Name, Description: input.Desc, Visibility: input.Visibility, Password: input.Password})
	if err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil && (input.Visibility != nil || input.Password != nil) {
		h.worker.InvalidatePolicy(r.Context(), room.ID)
	}
	httpx.WriteJSON(w, http.StatusOK, room)
}

func (h *HouseHandler) deleteRoom(w http.ResponseWriter, r *http.Request) {
	subject, err := h.requiredSubject(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := h.store.DeleteRoom(r.Context(), r.PathValue("id"), subject); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.DeleteRoom(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) members(w http.ResponseWriter, r *http.Request) {
	subject, _, err := h.subjectFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if _, _, err := h.visibleRoom(r, subject); err != nil {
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

// attachProfiles fills account member names and avatars from livehouse-user. A
// lookup failure degrades to stored data instead of failing room management.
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
	subject, err := h.requiredSubject(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := h.store.RemoveMember(r.Context(), r.PathValue("id"), subject, Subject(r.PathValue("subject"))); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.InvalidatePolicy(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) setRole(w http.ResponseWriter, r *http.Request) {
	subject, err := h.requiredSubject(r)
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
	if err := h.store.SetMemberRole(r.Context(), r.PathValue("id"), subject, target, input.Role); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.InvalidatePolicy(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) transfer(w http.ResponseWriter, r *http.Request) {
	subject, err := h.requiredSubject(r)
	if err != nil {
		writeError(w, err)
		return
	}
	var input struct {
		Subject Subject `json:"subject"`
	}
	if !decode(w, r, &input) {
		return
	}
	if err := h.store.Transfer(r.Context(), r.PathValue("id"), subject, input.Subject); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.InvalidatePolicy(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) leave(w http.ResponseWriter, r *http.Request) {
	subject, err := h.requiredSubject(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := h.store.Leave(r.Context(), r.PathValue("id"), subject); err != nil {
		writeError(w, err)
		return
	}
	if h.worker != nil {
		h.worker.InvalidatePolicy(r.Context(), r.PathValue("id"))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *HouseHandler) roomCode(w http.ResponseWriter, r *http.Request) {
	subject, err := h.requiredSubject(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if !h.limiter.Allow("room-code-read:"+string(subject), 60, time.Hour) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "获取房间码过于频繁"})
		return
	}
	daily, err := h.store.GetRoomCode(r.Context(), r.PathValue("id"), subject)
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
	subject, err := h.requiredSubject(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if !h.limiter.Allow("room-code-accept:"+string(subject), 10, time.Minute) || !h.limiter.Allow("room-code-accept-ip:"+httpx.ClientIP(r), 30, time.Minute) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "请求过于频繁"})
		return
	}
	roomID, err := h.store.AcceptRoomCode(r.Context(), r.PathValue("code"), subject)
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
