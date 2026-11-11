package httpx

import (
	"net"
	"net/http"
	"strings"
)

// ClientIP 返回客户端 IP。gateway 会把真实地址追加到 X-Forwarded-For 末尾，
// 因此取最后一段，客户端自行伪造的前缀不会影响限流 key。
func ClientIP(r *http.Request) string {
	forwarded := r.Header.Get("X-Forwarded-For")
	if ip := strings.TrimSpace(forwarded[strings.LastIndexByte(forwarded, ',')+1:]); ip != "" {
		return ip
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
