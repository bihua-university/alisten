package netease

import (
	"net/url"

	"github.com/tidwall/gjson"
)

// GetLyrics 优先使用网页歌词，为空或失败时回退桌面端 EAPI 歌词。
func (c *Client) GetLyrics(songID string) (string, error) {
	body, webErr := c.requestWeb("/api/song/lyric", url.Values{
		"id": {songID},
		"lv": {"1"},
		"tv": {"-1"},
	}, true)
	if webErr == nil {
		if lyric := gjson.GetBytes(body, "lrc.lyric").String(); lyric != "" {
			return lyric, nil
		}
	}

	params := map[string]any{
		"id": songID, "cp": false, "tv": 0, "lv": 0, "rv": 0, "kv": 0, "yv": 0, "ytv": 0, "yrv": 0,
	}
	desktop, eapiErr := c.requestEAPI("/api/song/lyric/v1", params, true)
	if eapiErr == nil {
		if lyric := gjson.GetBytes(desktop, "lrc.lyric").String(); lyric != "" || webErr == nil {
			return lyric, nil
		}
	}
	if webErr != nil {
		return "", webErr
	}
	return "", eapiErr
}
