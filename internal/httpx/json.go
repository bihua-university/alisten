package httpx

import (
	"encoding/json"
	"io"
	"net/http"
)

// maxBodySize 是单个 JSON 请求体的读取上限。
const maxBodySize = 1 << 20

// WriteJSON 以 JSON 响应 value；编码失败时返回 500，避免写出半截响应。
func WriteJSON(w http.ResponseWriter, status int, value any) {
	body, err := json.Marshal(value)
	if err != nil {
		http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

// Decode 读取 JSON 请求体，忽略未知字段。
func Decode(r *http.Request, target any) error {
	return decode(r, target, false)
}

// DecodeStrict 读取 JSON 请求体，拒绝未知字段。
func DecodeStrict(r *http.Request, target any) error {
	return decode(r, target, true)
}

func decode(r *http.Request, target any, strict bool) error {
	defer r.Body.Close()
	decoder := json.NewDecoder(io.LimitReader(r.Body, maxBodySize))
	if strict {
		decoder.DisallowUnknownFields()
	}
	return decoder.Decode(target)
}
