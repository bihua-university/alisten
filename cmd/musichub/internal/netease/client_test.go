package netease

import (
	"crypto/aes"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestSetCookieKeepsOnlySessionFields(t *testing.T) {
	c := New("MUSIC_U=first; P_INFO=secret@example.com; __csrf=old; NMTID=nid; __csrf=new")
	header := c.eapiHeader()
	if header["MUSIC_U"] != "first" || header["__csrf"] != "new" || header["NMTID"] != "nid" {
		t.Fatalf("unexpected session cookies: MUSIC_U=%v __csrf=%v NMTID=%v", header["MUSIC_U"], header["__csrf"], header["NMTID"])
	}
	if _, ok := header["P_INFO"]; ok {
		t.Fatal("non-session cookie P_INFO leaked into EAPI header")
	}
}

func TestWebCachingCounts(t *testing.T) {
	hits := 0
	mode := "http403"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		switch mode {
		case "http403":
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte("<html>403</html>"))
		case "bizError":
			_, _ = w.Write([]byte(`{"code":-460}`))
		default:
			_, _ = w.Write([]byte(`{"code":200,"result":{"ok":true}}`))
		}
	}))
	defer server.Close()

	c := New("MUSIC_U=token; other=1")
	c.siteBase = server.URL
	params := url.Values{"s": {"test"}}

	for i := 0; i < 2; i++ {
		if _, err := c.requestWeb("/api/cloudsearch/pc", params, true); err == nil {
			t.Fatal("expected error")
		}
	}
	if hits != 2 {
		t.Fatalf("HTTP 403 must not be cached, hits=%d", hits)
	}

	mode = "bizError"
	for i := 0; i < 2; i++ {
		if _, err := c.requestWeb("/api/cloudsearch/pc", params, true); err == nil {
			t.Fatal("expected business error")
		}
	}
	if hits != 4 {
		t.Fatalf("business error must not be cached, hits=%d", hits)
	}

	mode = "ok"
	for i := 0; i < 2; i++ {
		if _, err := c.requestWeb("/api/cloudsearch/pc", params, true); err != nil {
			t.Fatal(err)
		}
	}
	if hits != 5 {
		t.Fatalf("success response should be cached once, hits=%d", hits)
	}
}

func TestRequestEAPIEncryptsAndChecksCode(t *testing.T) {
	hits := 0
	code := 200
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if r.URL.Path != "/eapi/song/enhance/player/url/v1" {
			t.Errorf("path = %s", r.URL.Path)
		}
		if r.Header.Get("User-Agent") != eapiUA {
			t.Errorf("unexpected EAPI UA: %s", r.Header.Get("User-Agent"))
		}
		if !strings.Contains(r.Header.Get("Cookie"), "MUSIC_U=token") {
			t.Errorf("expected session cookie in EAPI header")
		}
		_ = r.ParseForm()
		raw, err := hex.DecodeString(r.Form.Get("params"))
		if err != nil || len(raw) == 0 {
			t.Errorf("params is not valid hex: %v", err)
		} else if block, err := aes.NewCipher([]byte(eapiKey)); err == nil {
			plain := make([]byte, len(raw))
			for i := 0; i < len(raw); i += block.BlockSize() {
				block.Decrypt(plain[i:i+block.BlockSize()], raw[i:i+block.BlockSize()])
			}
			pad := int(plain[len(plain)-1])
			if pad > 0 && pad <= aes.BlockSize {
				plain = plain[:len(plain)-pad]
			}
			text := string(plain)
			if !strings.HasPrefix(text, "/api/song/enhance/player/url/v1-36cd479b6b5-{") || strings.Count(text, "-36cd479b6b5-") != 2 {
				t.Errorf("unexpected decrypted EAPI payload: %.120s", text)
			}
		}
		if code != 200 {
			_, _ = w.Write([]byte(`{"code":-400}`))
			return
		}
		_, _ = w.Write([]byte(`{"code":200,"data":[{"id":1,"url":"http://m701.music.126.net/a.mp3","code":200}]}`))
	}))
	defer server.Close()

	c := New("MUSIC_U=token")
	c.eapiBase = server.URL
	params := map[string]any{"ids": "[1]", "level": "exhigh", "encodeType": "mp3"}

	if _, err := c.requestEAPI("/api/song/enhance/player/url/v1", params, true); err != nil {
		t.Fatal(err)
	}
	if _, err := c.requestEAPI("/api/song/enhance/player/url/v1", params, true); err != nil {
		t.Fatal(err)
	}
	if hits != 1 {
		t.Fatalf("expected cached EAPI result, hits=%d", hits)
	}

	code = 500
	failParams := map[string]any{"ids": "[2]"}
	if _, err := c.requestEAPI("/api/song/enhance/player/url/v1", failParams, true); err == nil {
		t.Fatal("expected EAPI error")
	}
	if _, err := c.requestEAPI("/api/song/enhance/player/url/v1", failParams, true); err == nil {
		t.Fatal("expected EAPI error again")
	}
	if hits != 3 {
		t.Fatalf("failed EAPI response must not be cached, hits=%d", hits)
	}
}
