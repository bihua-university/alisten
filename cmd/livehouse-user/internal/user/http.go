package user

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/bihua-university/alisten/internal/auth"
	"github.com/bihua-university/alisten/internal/httpx"
)

// refreshHeader carries the rotating refresh token. Cross-site frontends (for
// example a separate site from the API) cannot rely on SameSite cookies, so the
// token is exposed and accepted as a request header as well.
const refreshHeader = "Alisten-Refresh-Token"

type Options struct {
	CookieName    string
	CORSOrigins   []string
	InternalToken string
}

type Handler struct {
	store   *Store
	auth    *Auth
	options Options
	limiter *httpx.RateLimiter
	origins map[string]bool
}

func NewHandler(store *Store, auth *Auth, options Options) http.Handler {
	if options.CookieName == "" {
		options.CookieName = "__Secure-alisten_refresh"
	}
	h := &Handler{store: store, auth: auth, options: options, limiter: httpx.NewRateLimiter(), origins: make(map[string]bool)}
	for _, origin := range options.CORSOrigins {
		h.origins[strings.TrimSpace(origin)] = true
	}
	router := httpx.NewRouter()
	router.GET("/healthz", h.health)
	router.GET("/readyz", h.ready)
	router.POST("/api/user/register", h.register)
	router.POST("/api/user/login", h.login)
	router.POST("/api/user/refresh", h.refresh)
	router.POST("/api/user/logout", h.logout)
	router.GET("/api/user/me", h.me)
	router.PATCH("/api/user/me", h.updateMe)
	router.POST("/api/user/password", h.password)
	router.GET("/api/user/.well-known/jwks.json", h.jwks)
	router.POST("/internal/users/lookup", h.lookupUsers)
	return httpx.CORS(httpx.CORSOptions{
		AllowedOrigins:   options.CORSOrigins,
		AllowCredentials: true,
		Headers:          "Authorization, Content-Type, X-Guest-Id, " + refreshHeader,
		ExposeHeaders:    refreshHeader,
	})(httpx.RecoverPanic(router))
}

func (h *Handler) originAllowed(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	parsed, err := url.Parse(origin)
	return err == nil && (h.origins[origin] || strings.EqualFold(parsed.Host, r.Host))
}

func writeError(w http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	message := "服务暂不可用"
	switch {
	case errors.Is(err, ErrNotFound):
		status, message = http.StatusNotFound, "用户不存在或登录状态无效"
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

func (h *Handler) requiredClaims(r *http.Request) (*Claims, error) {
	token := auth.Bearer(r)
	if token == "" {
		return nil, ErrUnauthorized
	}
	return h.auth.Parse(token)
}

func (h *Handler) health(w http.ResponseWriter, _ *http.Request) {
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Handler) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), time.Second)
	defer cancel()
	if err := h.store.Ping(ctx); err != nil {
		httpx.WriteJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unavailable"})
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}

func (h *Handler) jwks(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "public, max-age=604800")
	httpx.WriteJSON(w, http.StatusOK, h.auth.keys.JWKS())
}

func (h *Handler) authorizeInternal(w http.ResponseWriter, r *http.Request) bool {
	expected := h.options.InternalToken
	provided := auth.Bearer(r)
	if expected == "" || subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) != 1 {
		httpx.WriteJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return false
	}
	return true
}

// lookupUsers serves livehouse-api's batch member profile lookup. It is only
// mounted in-cluster; the gateway never routes /internal/*.
func (h *Handler) lookupUsers(w http.ResponseWriter, r *http.Request) {
	if !h.authorizeInternal(w, r) {
		return
	}
	var input struct {
		IDs []string `json:"ids"`
	}
	if !decode(w, r, &input) {
		return
	}
	profiles, err := h.store.LookupProfiles(r.Context(), input.IDs)
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"users": profiles})
}

type authResponse struct {
	AccessToken string `json:"accessToken"`
	ExpiresAt   int64  `json:"expiresAt"`
	User        User   `json:"user"`
}

func (h *Handler) issueRefresh(w http.ResponseWriter, token string) {
	w.Header().Set(refreshHeader, token)
	h.setRefreshCookie(w, token)
}

func (h *Handler) setRefreshCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name: h.options.CookieName, Value: token, Path: "/api/user",
		HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode,
		MaxAge: int(h.auth.refreshTTL.Seconds()), Expires: time.Now().Add(h.auth.refreshTTL),
	})
}

func (h *Handler) clearRefreshCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name: h.options.CookieName, Value: "", Path: "/api/user",
		HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode,
		MaxAge: -1, Expires: time.Unix(1, 0),
	})
}

func (h *Handler) refreshToken(r *http.Request) string {
	if value := strings.TrimSpace(r.Header.Get(refreshHeader)); value != "" {
		return value
	}
	cookie, err := r.Cookie(h.options.CookieName)
	if err != nil {
		return ""
	}
	return cookie.Value
}

func (h *Handler) register(w http.ResponseWriter, r *http.Request) {
	if !h.limiter.Allow("register:"+httpx.ClientIP(r), 10, time.Minute) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "请求过于频繁"})
		return
	}
	var input struct {
		Email    string `json:"email"`
		Password string `json:"password"`
		Name     string `json:"name"`
	}
	if !decode(w, r, &input) {
		return
	}
	user, access, refresh, err := h.auth.Register(r.Context(), input.Email, input.Password, input.Name)
	if err != nil {
		writeError(w, err)
		return
	}
	h.issueRefresh(w, refresh)
	httpx.WriteJSON(w, http.StatusOK, authResponse{AccessToken: access, ExpiresAt: time.Now().Add(h.auth.accessTTL).UnixMilli(), User: user})
}

func (h *Handler) login(w http.ResponseWriter, r *http.Request) {
	if !h.limiter.Allow("login:"+httpx.ClientIP(r), 20, time.Minute) {
		httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "请求过于频繁"})
		return
	}
	var input struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if !decode(w, r, &input) {
		return
	}
	user, access, refresh, err := h.auth.Login(r.Context(), input.Email, input.Password)
	if err != nil {
		writeError(w, err)
		return
	}
	h.issueRefresh(w, refresh)
	httpx.WriteJSON(w, http.StatusOK, authResponse{AccessToken: access, ExpiresAt: time.Now().Add(h.auth.accessTTL).UnixMilli(), User: user})
}

func (h *Handler) refresh(w http.ResponseWriter, r *http.Request) {
	if !h.originAllowed(r) {
		writeError(w, ErrForbidden)
		return
	}
	access, refresh, err := h.auth.Refresh(r.Context(), h.refreshToken(r))
	if err != nil {
		h.clearRefreshCookie(w)
		writeError(w, ErrUnauthorized)
		return
	}
	claims, err := h.auth.Parse(access)
	if err != nil {
		writeError(w, err)
		return
	}
	user, err := h.auth.Me(r.Context(), Subject(claims.Subject))
	if err != nil {
		writeError(w, err)
		return
	}
	h.issueRefresh(w, refresh)
	httpx.WriteJSON(w, http.StatusOK, authResponse{AccessToken: access, ExpiresAt: claims.ExpiresAt.UnixMilli(), User: user})
}

func (h *Handler) logout(w http.ResponseWriter, r *http.Request) {
	if !h.originAllowed(r) {
		writeError(w, ErrForbidden)
		return
	}
	_ = h.auth.Logout(r.Context(), h.refreshToken(r))
	h.clearRefreshCookie(w)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}

func (h *Handler) me(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	user, err := h.auth.Me(r.Context(), Subject(claims.Subject))
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, user)
}

func (h *Handler) updateMe(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	var input struct {
		Name   *string `json:"name"`
		Avatar *string `json:"avatar"`
	}
	if !decode(w, r, &input) {
		return
	}
	user, err := h.auth.UpdateProfile(r.Context(), Subject(claims.Subject), input.Name, input.Avatar)
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, user)
}

func (h *Handler) password(w http.ResponseWriter, r *http.Request) {
	claims, err := h.requiredClaims(r)
	if err != nil {
		writeError(w, err)
		return
	}
	var input struct {
		OldPassword string `json:"oldPassword"`
		NewPassword string `json:"newPassword"`
	}
	if !decode(w, r, &input) {
		return
	}
	if err := h.auth.ChangePassword(r.Context(), Subject(claims.Subject), input.OldPassword, input.NewPassword); err != nil {
		writeError(w, err)
		return
	}
	h.clearRefreshCookie(w)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{})
}
