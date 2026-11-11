package httpx

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// BenchmarkCORS 覆盖当前两种用法：music 服务的通配实例，以及 user/house 的 allowlist 实例。
// 数字包含 httptest.ResponseRecorder 自身开销（约 50ns、3 allocs），用于比较中间件的增量成本。
func BenchmarkCORS(b *testing.B) {
	cases := []struct {
		name    string
		options CORSOptions
		method  string
		origin  string
	}{
		{"wildcard/actual", CORSOptions{AllowAll: true, Methods: "POST, GET, OPTIONS, PUT, DELETE", Headers: "token,content-type,accesstoken,authorization", ExposeHeaders: "Content-Length, Accept-Ranges, Content-Range"}, http.MethodGet, "https://app.test"},
		{"wildcard/preflight", CORSOptions{AllowAll: true, Methods: "POST, GET, OPTIONS, PUT, DELETE", Headers: "token,content-type,accesstoken,authorization", ExposeHeaders: "Content-Length, Accept-Ranges, Content-Range"}, http.MethodOptions, "https://app.test"},
		{"allowlist/actual", CORSOptions{AllowedOrigins: []string{"https://app.test"}, AllowCredentials: true}, http.MethodPost, "https://app.test"},
		{"allowlist/miss", CORSOptions{AllowedOrigins: []string{"https://app.test"}, AllowCredentials: true}, http.MethodPost, "https://other.test"},
		{"no-origin", CORSOptions{AllowAll: true}, http.MethodGet, ""},
	}
	for _, tc := range cases {
		handler := CORS(tc.options)(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
		request := httptest.NewRequest(tc.method, "/api/music/search", nil)
		if tc.origin != "" {
			request.Header.Set("Origin", tc.origin)
		}
		b.Run(tc.name, func(b *testing.B) {
			b.ReportAllocs()
			for i := 0; i < b.N; i++ {
				handler.ServeHTTP(httptest.NewRecorder(), request)
			}
		})
	}
}
