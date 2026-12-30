package service

type ErrorResponse struct {
	Error string `json:"error"`
}

type ItemsResponse[T any] struct {
	Items     []T   `json:"items"`
	TotalSize int64 `json:"totalSize"`
}

type RoomRequest struct {
	HouseID string `json:"houseId"`
}

type ProtocolUser struct {
	Name   string `json:"name"`
	Avatar string `json:"avatar,omitempty"`
	Kind   string `json:"kind,omitempty"`
}

type ProtocolSong struct {
	ID         string `json:"id"`
	Source     string `json:"source"`
	Name       string `json:"name"`
	Artist     string `json:"artist"`
	Album      string `json:"album"`
	DurationMS int64  `json:"durationMs"`
	PictureURL string `json:"pictureUrl"`
	WebURL     string `json:"webUrl,omitempty"`
}

type ResolvedSong struct {
	ID         string   `json:"id"`
	Source     string   `json:"source"`
	Name       string   `json:"name"`
	Artist     string   `json:"artist"`
	Album      string   `json:"album"`
	DurationMS int64    `json:"durationMs"`
	PictureURL string   `json:"pictureUrl"`
	WebURL     string   `json:"webUrl,omitempty"`
	URL        string   `json:"url,omitempty"`
	Lyric      string   `json:"lyric,omitempty"`
	Gain       *float64 `json:"gain,omitempty"`
}

type Track struct {
	Song  ProtocolSong `json:"song"`
	User  ProtocolUser `json:"user"`
	Likes uint64       `json:"likes"`
}

type PickRequest struct {
	HouseID  string `json:"houseId"`
	ID       string `json:"id"`
	Name     string `json:"name"`
	Source   string `json:"source"`
	Password string `json:"password"`
	UserName string `json:"userName"`
	GuestID  string `json:"guestId"`
}

type PickResult struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Artist string `json:"artist"`
	Source string `json:"source"`
}

type SearchRequest struct {
	ID       string `json:"id"`
	Source   string `json:"source"`
	Keyword  string `json:"keyword"`
	Page     int64  `json:"pageIndex"`
	PageSize int64  `json:"pageSize"`
}

type Playlist struct {
	ID          string `json:"id"`
	Source      string `json:"source"`
	Name        string `json:"name"`
	PictureURL  string `json:"pictureUrl"`
	Description string `json:"description"`
	Creator     string `json:"creator"`
	CreatorID   string `json:"creatorId"`
	PlayCount   int64  `json:"playCount"`
	SongCount   int64  `json:"songCount"`
}

type RecommendRequest struct {
	ID       string `json:"id"`
	HouseID  string `json:"houseId"`
	Password string `json:"password"`
}

type ResolveRequest struct {
	Source string `json:"source"`
	ID     string `json:"id"`
}
