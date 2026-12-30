package netease

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/tidwall/gjson"
)

// DownloadInfo 包含同一音频文件的播放地址与可选的 ReplayGain (dB)。
type DownloadInfo struct {
	URL  string
	Gain *float64
}

// GetDownloadURL 获取歌曲下载链接。
func (c *Client) GetDownloadURL(songID string) (string, error) {
	info, err := c.GetDownloadInfo(songID)
	return info.URL, err
}

// GetDownloadInfo 使用桌面 EAPI 获取播放地址，与参考插件的客户端身份保持一致。
func (c *Client) GetDownloadInfo(songID string) (DownloadInfo, error) {
	idNum, err := strconv.ParseInt(songID, 10, 64)
	if err != nil || idNum <= 0 {
		return DownloadInfo{}, fmt.Errorf("invalid song id: %s", songID)
	}
	body, err := c.requestEAPI("/api/song/enhance/player/url/v1", map[string]any{
		"ids":        fmt.Sprintf("[%d]", idNum),
		"level":      "exhigh",
		"encodeType": "mp3",
	}, false)
	if err != nil {
		return DownloadInfo{}, err
	}
	data := gjson.GetBytes(body, "data.0")
	if code := data.Get("code"); code.Exists() && code.Int() != 200 {
		return DownloadInfo{}, fmt.Errorf("netease playback unavailable: code %d", code.Int())
	}
	if trial := data.Get("freeTrialInfo"); trial.Exists() && trial.Type != gjson.Null {
		return DownloadInfo{}, errors.New("netease song only has trial playback permission")
	}
	info := DownloadInfo{URL: secureURL(strings.TrimSpace(data.Get("url").String()))}
	if info.URL == "" {
		return DownloadInfo{}, errors.New("download url not found (might be vip or copyright restricted)")
	}
	if gain := data.Get("gain"); gain.Type == gjson.Number {
		value := gain.Float()
		if !math.IsNaN(value) && !math.IsInf(value, 0) {
			info.Gain = &value
		}
	}
	return info, nil
}
