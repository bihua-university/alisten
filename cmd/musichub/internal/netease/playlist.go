package netease

import (
	"encoding/json"
	"errors"
	"net/url"
	"strconv"

	pb "github.com/bihua-university/alisten/internal/proto/musichub"
	"github.com/tidwall/gjson"
)

const (
	detailBatchSize = 400
	playlistLimit   = 1000
)

// GetSongDetail 批量获取歌曲详情
func (c *Client) GetSongDetail(songIDs []string) ([]*pb.Music, error) {
	var valid []map[string]any
	for _, id := range songIDs {
		if n, err := strconv.ParseInt(id, 10, 64); err == nil && n > 0 {
			valid = append(valid, map[string]any{"id": n})
		}
	}
	if len(valid) == 0 {
		return nil, nil
	}

	byID := make(map[string]*pb.Music, len(valid))
	for i := 0; i < len(valid); i += detailBatchSize {
		end := min(i+detailBatchSize, len(valid))
		cJSON, _ := json.Marshal(valid[i:end])
		body, err := c.requestEAPI("/api/v3/song/detail", map[string]any{"c": string(cJSON)}, true)
		if err != nil {
			return nil, err
		}
		gjson.ParseBytes(body).Get("songs").ForEach(func(_, item gjson.Result) bool {
			m := parseMusic(item)
			byID[m.Id] = m
			return true
		})
	}

	data := make([]*pb.Music, 0, len(byID))
	for _, item := range valid {
		id := strconv.FormatInt(item["id"].(int64), 10)
		if m, ok := byID[id]; ok {
			data = append(data, m)
			delete(byID, id)
		}
	}
	return data, nil
}

// PlaylistSongs 获取歌单的全部歌曲
func (c *Client) PlaylistSongs(playlistID string) ([]*pb.Music, error) {
	body, err := c.requestWeb("/api/v6/playlist/detail", url.Values{
		"id": {playlistID},
		"n":  {strconv.Itoa(playlistLimit)},
	}, true)
	if err != nil {
		return nil, err
	}

	result := gjson.GetBytes(body, "playlist")
	if !result.Exists() {
		return nil, errors.New("netease playlist not found or unavailable")
	}

	var songIDs []string
	result.Get("trackIds").ForEach(func(_, tid gjson.Result) bool {
		songIDs = append(songIDs, tid.Get("id").String())
		return true
	})

	var data []*pb.Music
	for i := 0; i < len(songIDs); i += detailBatchSize {
		end := min(i+detailBatchSize, len(songIDs))
		batch, err := c.GetSongDetail(songIDs[i:end])
		if err != nil {
			continue // 跳过失败的批次，保持部分结果可用
		}
		data = append(data, batch...)
	}
	return data, nil
}
