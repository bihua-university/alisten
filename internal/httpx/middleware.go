package httpx

import (
	"cmp"
	"net/http"
	"runtime/debug"
	"strings"

	"github.com/bihua-university/alisten/internal/logx"
)

// CORS 响应头名称均为 net/http 的规范 key，可以直接写入 Header map，
// 省去 textproto 每次 canonicalize 的开销。
const (
	headerAllowOrigin      = "Access-Control-Allow-Origin"
	headerAllowMethods     = "Access-Control-Allow-Methods"
	headerAllowHeaders     = "Access-Control-Allow-Headers"
	headerAllowCredentials = "Access-Control-Allow-Credentials"
	headerExposeHeaders    = "Access-Control-Expose-Headers"
	headerVary             = "Vary"
)

// CORSOptions 是 CORS 中间件的配置；Methods 和 Headers 为空时使用默认值。
type CORSOptions struct {
	AllowedOrigins   []string
	AllowAll         bool
	AllowCredentials bool
	Methods          string
	Headers          string
	ExposeHeaders    string
}

// corsHeader 是一条预计算的响应头；values 构造后只读，可安全跨请求复用。
type corsHeader struct {
	name   string
	values []string
}

// CORS 仅为 allowlist 中的 Origin（或 AllowAll 时任意 Origin）添加 CORS 响应头，
// 并直接以 204 响应预检请求，不再交给业务 handler。
//
// 响应头值在构造时预计算、跨请求复用，请求路径只做 map 赋值，不产生分配；
// Allow-Methods/Allow-Headers 只写在预检响应上。
// CORS 应作为最外层中间件使用：它直接设置 Vary: Origin。
func CORS(options CORSOptions) func(http.Handler) http.Handler {
	allowMethods := cmp.Or(options.Methods, "GET, POST, PATCH, DELETE, OPTIONS")
	allowHeaders := cmp.Or(options.Headers, "Authorization, Content-Type")
	// 每个 Origin 只差 Allow-Origin 的值，其余响应头共用。
	var wildcard []string
	var allowed map[string][]string
	if options.AllowAll {
		wildcard = []string{"*"}
	} else {
		allowed = make(map[string][]string, len(options.AllowedOrigins))
		for _, origin := range options.AllowedOrigins {
			if origin = strings.TrimSpace(origin); origin != "" {
				allowed[origin] = []string{origin}
			}
		}
	}
	var common []corsHeader
	if !options.AllowAll {
		common = append(common, corsHeader{headerVary, []string{"Origin"}})
	}
	if options.ExposeHeaders != "" {
		common = append(common, corsHeader{headerExposeHeaders, []string{options.ExposeHeaders}})
	}
	if options.AllowCredentials {
		common = append(common, corsHeader{headerAllowCredentials, []string{"true"}})
	}
	preflightOnly := []corsHeader{
		{headerAllowMethods, []string{allowMethods}},
		{headerAllowHeaders, []string{allowHeaders}},
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			preflight := r.Method == http.MethodOptions
			var allowOrigin []string
			if origin := r.Header.Get("Origin"); origin != "" {
				allowOrigin = wildcard
				if allowOrigin == nil {
					allowOrigin = allowed[origin]
				}
			}
			if allowOrigin != nil {
				h := w.Header()
				h[headerAllowOrigin] = allowOrigin
				for _, header := range common {
					h[header.name] = header.values
				}
				if preflight {
					for _, header := range preflightOnly {
						h[header.name] = header.values
					}
				}
			}
			if preflight {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// RecoverPanic 捕获 handler panic，记录堆栈并返回 500 JSON 响应。
func RecoverPanic(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recovered := recover(); recovered != nil {
				logx.Errorf("%s %s panic: %v\n%s", r.Method, r.URL.Path, recovered, debug.Stack())
				WriteJSON(w, http.StatusInternalServerError, map[string]string{"error": "服务暂不可用"})
			}
		}()
		next.ServeHTTP(w, r)
	})
}
