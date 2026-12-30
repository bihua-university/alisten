// Package netease 是网易云音乐 API 的低层客户端。
package netease

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/bihua-university/alisten/internal/music"
	pb "github.com/bihua-university/alisten/internal/proto/musichub"
	"github.com/hashicorp/golang-lru/v2/expirable"
	"github.com/tidwall/gjson"
)

const (
	siteURL    = "https://music.163.com"
	eapiHost   = "https://interfacepc.music.163.com"
	webUA      = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
	eapiAppVer = "3.1.17.204416"
	eapiUA     = "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/" + eapiAppVer

	maxResponseSize = 32 << 20
	requestTimeout  = 12 * time.Second
)

var sessionCookieNames = []string{"MUSIC_U", "__csrf", "NMTID"}

// Client 是网易云音乐 API 客户端
type Client struct {
	httpClient *http.Client
	cache      *expirable.LRU[string, []byte]
	deviceID   string
	siteBase   string
	eapiBase   string

	mu      sync.Mutex
	cookies map[string]string
}

// New 创建一个新的网易云客户端
func New(cookie string) *Client {
	raw := make([]byte, 26)
	_, _ = rand.Read(raw)
	deviceID := strings.ToUpper(hex.EncodeToString(raw))
	c := &Client{
		httpClient: &http.Client{
			Timeout: requestTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		cache:    expirable.NewLRU[string, []byte](512, nil, 30*time.Minute),
		deviceID: deviceID,
		siteBase: siteURL,
		eapiBase: eapiHost,
	}
	c.SetCookie(cookie)
	return c
}

// CleanCookie 只保留网易云会话需要的 Cookie 字段，重复字段取最后一个值。
func CleanCookie(raw string) string {
	allowed := make(map[string]bool, len(sessionCookieNames))
	for _, name := range sessionCookieNames {
		allowed[name] = true
	}
	values := make(map[string]string, len(sessionCookieNames))
	for _, part := range strings.Split(raw, ";") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) == 2 && allowed[kv[0]] && kv[1] != "" {
			values[kv[0]] = kv[1]
		}
	}
	parts := make([]string, 0, len(sessionCookieNames))
	for _, name := range sessionCookieNames {
		if v := values[name]; v != "" {
			parts = append(parts, name+"="+v)
		}
	}
	return strings.Join(parts, "; ")
}

// SetCookie 更新请求携带的 Cookie，立即生效。
func (c *Client) SetCookie(cookie string) {
	cleaned := CleanCookie(cookie)
	cookies := make(map[string]string)
	for _, part := range strings.Split(cleaned, ";") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) == 2 {
			cookies[kv[0]] = kv[1]
		}
	}
	c.mu.Lock()
	c.cookies = cookies
	c.mu.Unlock()
	// Cookie 变化后旧缓存可能失效，直接清空
	c.cache.Purge()
}

func (c *Client) cookieHeader() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	var parts []string
	for _, name := range sessionCookieNames {
		if v, ok := c.cookies[name]; ok && v != "" {
			parts = append(parts, name+"="+v)
		}
	}
	return strings.Join(parts, "; ")
}

func (c *Client) eapiHeader() map[string]any {
	now := time.Now()
	header := map[string]any{
		"osver":       "Microsoft-Windows-10-Professional-build-19045-64bit",
		"os":          "pc",
		"appver":      eapiAppVer,
		"versioncode": "140",
		"resolution":  "1920x1080",
		"channel":     "netease",
		"deviceId":    c.deviceID,
		"mobilename":  "",
		"buildver":    strconv.FormatInt(now.Unix(), 10),
		"requestId":   fmt.Sprintf("%d_%04d", now.UnixMilli(), time.Now().Nanosecond()%1000),
		"__csrf":      "",
	}
	c.mu.Lock()
	for k, v := range c.cookies {
		header[k] = v
	}
	c.mu.Unlock()
	return header
}

func (c *Client) acceptCookies(lines []string) {
	allowed := make(map[string]bool, len(sessionCookieNames))
	for _, name := range sessionCookieNames {
		allowed[name] = true
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, line := range lines {
		first, _, _ := strings.Cut(line, ";")
		name, value, ok := strings.Cut(strings.TrimSpace(first), "=")
		name = strings.TrimSpace(name)
		if !ok || !allowed[name] {
			continue
		}
		expired := false
		for _, attr := range strings.Split(line, ";")[1:] {
			k, v, _ := strings.Cut(strings.TrimSpace(attr), "=")
			switch strings.ToLower(k) {
			case "max-age":
				if secs, err := strconv.Atoi(strings.TrimSpace(v)); err == nil && secs <= 0 {
					expired = true
				}
			case "expires":
				if t, err := http.ParseTime(strings.TrimSpace(v)); err == nil && t.Before(time.Now()) {
					expired = true
				}
			}
		}
		if expired || value == "" {
			delete(c.cookies, name)
		} else {
			c.cookies[name] = value
		}
	}
}

func (c *Client) do(req *http.Request) ([]byte, error) {
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseSize+1))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("netease HTTP %d for %s", resp.StatusCode, req.URL.Path)
	}
	if len(data) > maxResponseSize {
		return nil, errors.New("netease response too large")
	}
	c.acceptCookies(resp.Header.Values("Set-Cookie"))
	return data, nil
}

func checkBody(data []byte) error {
	if !gjson.ValidBytes(data) || !gjson.ParseBytes(data).IsObject() {
		return errors.New("netease returned non-JSON response")
	}
	if code := gjson.GetBytes(data, "code").Int(); code != 200 {
		return fmt.Errorf("netease api error code: %d", code)
	}
	return nil
}

// requestWeb 调用 https://music.163.com 下未加密的 /api/ 接口，只缓存业务成功响应。
func (c *Client) requestWeb(path string, params url.Values, useCache bool) ([]byte, error) {
	key := "web:" + path + "?" + params.Encode()
	if useCache {
		if v, ok := c.cache.Get(key); ok {
			return v, nil
		}
	}
	u := c.siteBase + path
	if encoded := params.Encode(); encoded != "" {
		u += "?" + encoded
	}
	req, err := http.NewRequest(http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", webUA)
	req.Header.Set("Referer", siteURL+"/")
	if cookie := c.cookieHeader(); cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	data, err := c.do(req)
	if err != nil {
		return nil, err
	}
	if err := checkBody(data); err != nil {
		return nil, err
	}
	if useCache {
		c.cache.Add(key, data)
	}
	return data, nil
}

// requestEAPI 调用 interfacepc.music.163.com 的桌面 EAPI 接口。
func (c *Client) requestEAPI(path string, params map[string]any, useCache bool) ([]byte, error) {
	payloadForKey, _ := json.Marshal(params)
	key := "eapi:" + path + "|" + string(payloadForKey)
	if useCache {
		if v, ok := c.cache.Get(key); ok {
			return v, nil
		}
	}
	for attempt := 0; ; attempt++ {
		payload := make(map[string]any, len(params)+2)
		for k, v := range params {
			payload[k] = v
		}
		header := c.eapiHeader()
		payload["header"] = header
		payload["e_r"] = false
		text, _ := json.Marshal(payload)
		encrypted := encryptEApi(path, string(text))

		endpoint := c.eapiBase + strings.Replace(path, "/api/", "/eapi/", 1)
		form := url.Values{"params": {encrypted}}
		req, err := http.NewRequest(http.MethodPost, endpoint, strings.NewReader(form.Encode()))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("User-Agent", eapiUA)
		req.Header.Set("Referer", siteURL+"/")
		cookieParts := make([]string, 0, len(header))
		for k, v := range header {
			cookieParts = append(cookieParts, url.QueryEscape(k)+"="+url.QueryEscape(fmt.Sprint(v)))
		}
		req.Header.Set("Cookie", strings.Join(cookieParts, "; "))

		data, err := c.do(req)
		if err != nil {
			return nil, err
		}
		if !gjson.ValidBytes(data) || !gjson.ParseBytes(data).IsObject() {
			return nil, errors.New("netease EAPI returned non-JSON response")
		}
		code := gjson.GetBytes(data, "code").Int()
		if code == 200 {
			if useCache {
				c.cache.Add(key, data)
			}
			return data, nil
		}
		if (code == 460 || code == -460) && attempt == 0 {
			// 拒绝响应里可能已经刷新 NMTID，换用更新后的 Cookie 重试一次。
			time.Sleep(time.Second)
			continue
		}
		return nil, fmt.Errorf("netease api error code: %d", code)
	}
}

func secureURL(raw string) string {
	return strings.Replace(raw, "http://", "https://", 1)
}

// parseMusic 从单曲数据解析 Music
func parseMusic(item gjson.Result) *pb.Music {
	return &pb.Music{
		Id:       item.Get("id").String(),
		Name:     item.Get("name").String(),
		Artist:   parseArtists(item),
		Album:    item.Get("al.name").String(),
		Duration: item.Get("dt").Int(),
		Cover:    secureURL(item.Get("al.picUrl").String()),
		Source:   int32(music.NetEase),
	}
}

// parseArtists 拼接歌手名称
func parseArtists(item gjson.Result) string {
	var names []string
	item.Get("ar").ForEach(func(_, ar gjson.Result) bool {
		if name := ar.Get("name").String(); name != "" {
			names = append(names, name)
		}
		return true
	})
	return strings.Join(names, ", ")
}
