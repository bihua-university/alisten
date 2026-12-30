// Package service implements the livehouse-api HTTP handlers.
package service

import (
	"context"
	"errors"
	"hash/maphash"
	"net/http"
	"strings"
	"time"

	"github.com/bihua-university/alisten/internal/auth"
	"github.com/bihua-university/alisten/internal/httpx"
	"github.com/bihua-university/alisten/internal/logx"
	"github.com/bihua-university/alisten/internal/music"
	pb "github.com/bihua-university/alisten/internal/proto/musichub"
	livehouseRPC "github.com/bihua-university/alisten/internal/rpc/livehouse"
)

type MusicBackend interface {
	Load(context.Context, *pb.SongRequest) (*pb.Song, error)
	Search(context.Context, *pb.SearchRequest) (pb.MusicResult, error)
	Playlists(context.Context, *pb.SearchRequest) (pb.PlaylistResult, error)
	SongList(context.Context, *pb.SearchRequest) (pb.MusicResult, error)
	Similar(context.Context, string) ([]string, error)
}

type handler struct {
	music        MusicBackend
	livehouse    *livehouseRPC.Client
	users        TokenAuthenticator
	store        *Store
	debug        bool
	resolveGroup flightGroup[uint64, ResolvedSong]
	resolveCache *ttlCache[uint64, ResolvedSong]
	resolveSeed  maphash.Seed
	recommenders *recommenderStore
}

func NewHandler(musicBackend MusicBackend, livehouse *livehouseRPC.Client, users TokenAuthenticator, store *Store, debug bool, corsOrigins []string) http.Handler {
	h := &handler{
		music:        musicBackend,
		livehouse:    livehouse,
		users:        users,
		store:        store,
		debug:        debug,
		resolveCache: newTTLCache[uint64, ResolvedSong](5 * time.Second),
		resolveSeed:  maphash.MakeSeed(),
		recommenders: newRecommenderStore(),
	}
	router := httpx.NewRouter()
	router.GET("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	router.POST("/api/music/pick", h.pickMusic)
	router.POST("/api/music/search", h.searchMusic)
	router.POST("/api/music/searchsonglist", h.searchPlaylists)
	router.POST("/api/music/recommend", h.recommendMusic)
	router.POST("/api/music/resolve", h.resolveMusic)
	return httpx.CORS(httpx.CORSOptions{
		AllowedOrigins:   corsOrigins,
		AllowCredentials: true,
		Methods:          "POST, GET, OPTIONS, PUT, DELETE",
		Headers:          "token,content-type,accesstoken,authorization,x-guest-id",
		ExposeHeaders:    "Content-Length, Accept-Ranges, Content-Range",
	})(logMiddleware(router))
}

func (h *handler) optionalClaims(r *http.Request) (*Claims, error) {
	token := auth.Bearer(r)
	if token == "" || h.users == nil {
		return nil, nil
	}
	return h.users.Parse(token)
}

func musicSubject(r *http.Request, claims *Claims, bodyGuestID string) (Subject, string, error) {
	if claims != nil {
		return Subject(claims.Subject), "", nil
	}
	guestID := guestIDFromRequest(r)
	if guestID == "" {
		guestID = strings.TrimSpace(bodyGuestID)
	}
	if !validGuestID(guestID) {
		return "", guestID, ErrInvalid
	}
	return Subject("guest:" + guestID), guestID, nil
}

func writeMusicRoomError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		httpx.WriteJSON(w, http.StatusNotFound, ErrorResponse{Error: "房间不存在"})
	case errors.Is(err, ErrPasswordRequired):
		httpx.WriteJSON(w, http.StatusForbidden, ErrorResponse{Error: "请输入房间密码"})
	case errors.Is(err, ErrPasswordWrong):
		httpx.WriteJSON(w, http.StatusForbidden, ErrorResponse{Error: "房间密码错误"})
	default:
		writeError(w, err)
	}
}

func (h *handler) writeRPC(w http.ResponseWriter, r *http.Request, operation string, room RoomRequest, input any, target any, extraHeaders ...map[string]string) bool {
	return h.writeRPCCredential(w, r, operation, auth.Bearer(r), room, input, target, extraHeaders...)
}

func (h *handler) writeRPCCredential(w http.ResponseWriter, r *http.Request, operation, credential string, room RoomRequest, input any, target any, extraHeaders ...map[string]string) bool {
	if err := h.livehouse.Call(r.Context(), operation, room.HouseID, credential, input, target, extraHeaders...); err != nil {
		writeRPCError(w, err)
		return false
	}
	return true
}

func writeRPCError(w http.ResponseWriter, err error) {
	var rpcErr *livehouseRPC.Error
	if errors.As(err, &rpcErr) {
		httpx.WriteJSON(w, rpcErr.Status, ErrorResponse{Error: rpcErr.Message})
		return
	}
	httpx.WriteJSON(w, http.StatusInternalServerError, ErrorResponse{Error: "livehouse 请求失败"})
}

func (h *handler) pickMusic(w http.ResponseWriter, r *http.Request) {
	var request PickRequest
	if !decodeRequest(w, r, &request) {
		return
	}
	claims, err := h.optionalClaims(r)
	if err != nil {
		httpx.WriteJSON(w, http.StatusUnauthorized, ErrorResponse{Error: "请先登录或重新登录"})
		return
	}
	subject, guestID, err := musicSubject(r, claims, request.GuestID)
	if err != nil {
		httpx.WriteJSON(w, http.StatusBadRequest, ErrorResponse{Error: "缺少游客身份标识"})
		return
	}
	if len([]rune(strings.TrimSpace(request.UserName))) > 80 {
		httpx.WriteJSON(w, http.StatusBadRequest, ErrorResponse{Error: "昵称过长"})
		return
	}
	if h.store != nil {
		if _, err := h.store.VerifyRoomPassword(r.Context(), request.HouseID, subject, request.Password); err != nil {
			writeMusicRoomError(w, err)
			return
		}
	}
	source := music.ParseSource(request.Source)
	if source == music.Unknown || source.String() != request.Source {
		httpx.WriteJSON(w, http.StatusBadRequest, ErrorResponse{Error: "不支持的音乐来源"})
		return
	}
	id := strings.TrimSpace(request.ID)
	if id == "" {
		if strings.TrimSpace(request.Name) == "" {
			httpx.WriteJSON(w, http.StatusBadRequest, ErrorResponse{Error: "歌曲 ID 和名称至少填写一项"})
			return
		}
		result, err := h.performMusicSearch(r.Context(), SearchRequest{Source: request.Source, Keyword: request.Name, Page: 1, PageSize: 10})
		if err != nil || len(result.Data) == 0 || result.Data[0] == nil || result.Data[0].Id == "" {
			httpx.WriteJSON(w, http.StatusServiceUnavailable, ErrorResponse{Error: "点歌失败，无法搜索到音乐"})
			return
		}
		id = result.Data[0].Id
	}
	song, err := h.music.Load(r.Context(), &pb.SongRequest{Source: request.Source, Id: id, UseCache: true})
	if err != nil || song == nil || song.Url == "" {
		httpx.WriteJSON(w, http.StatusServiceUnavailable, ErrorResponse{Error: "点歌失败，无法获取音乐信息"})
		return
	}
	displayName, avatar, kind, credential := "", "", "", ""
	var extraHeaders map[string]string
	if claims != nil {
		displayName = strings.TrimSpace(claims.Name)
		if displayName == "" {
			displayName = "账号用户"
		}
		avatar = claims.Avatar
		kind = "account"
		credential = auth.Bearer(r)
	} else {
		trimmedName := strings.TrimSpace(request.UserName)
		if h.store != nil {
			if trimmedName != "" {
				if err := h.store.UpsertGuestProfile(r.Context(), subject, trimmedName, ""); err != nil {
					writeError(w, err)
					return
				}
			}
			storedName, storedAvatar, err := h.store.GuestProfile(r.Context(), subject)
			if err != nil {
				writeError(w, err)
				return
			}
			displayName, avatar = storedName, storedAvatar
		} else {
			displayName = trimmedName
		}
		if displayName == "" {
			displayName = defaultGuestName(guestID)
		}
		kind = "guest"
		extraHeaders = map[string]string{"X-Alisten-Guest-Id": guestID}
	}
	track := Track{
		Song: ProtocolSong{
			ID: id, Source: request.Source,
			Name:       song.Name,
			Artist:     song.Artist,
			Album:      song.Album,
			DurationMS: max(song.Duration, 0),
			PictureURL: song.PictureUrl,
		},
		User: ProtocolUser{Name: displayName, Avatar: avatar, Kind: kind}, Likes: 0,
	}
	room := RoomRequest{HouseID: request.HouseID}
	var result PickResult
	if !h.writeRPCCredential(w, r, "queue.enqueue", credential, room, track, &result, extraHeaders) {
		return
	}
	if request.Source == "netease" {
		h.recommenders.room(request.HouseID).recordNeteasePick(id)
	}
	httpx.WriteJSON(w, http.StatusOK, result)
}

func (h *handler) performMusicSearch(ctx context.Context, request SearchRequest) (pb.MusicResult, error) {
	option := &pb.SearchRequest{
		Id:       request.ID,
		Source:   int32(music.ParseSource(request.Source)),
		Keyword:  request.Keyword,
		Page:     request.Page,
		PageSize: request.PageSize,
	}
	if strings.HasPrefix(request.Keyword, "*") {
		option.Id = strings.TrimPrefix(request.Keyword, "*")
		return h.music.SongList(ctx, option)
	}
	return h.music.Search(ctx, option)
}

func (h *handler) searchMusic(w http.ResponseWriter, r *http.Request) {
	var request SearchRequest
	if !decodeRequest(w, r, &request) {
		return
	}
	result, err := h.performMusicSearch(r.Context(), request)
	if err != nil {
		h.writeProviderError(w, err)
		return
	}
	items := make([]ProtocolSong, 0, len(result.Data))
	for _, song := range result.Data {
		if song != nil {
			items = append(items, protocolSongFromMusic(song))
		}
	}
	httpx.WriteJSON(w, http.StatusOK, ItemsResponse[ProtocolSong]{Items: items, TotalSize: result.Total})
}

func protocolSongFromMusic(song *pb.Music) ProtocolSong {
	return ProtocolSong{
		ID:         song.Id,
		Source:     sourceName(song.Source),
		Name:       song.Name,
		Artist:     song.Artist,
		Album:      song.Album,
		DurationMS: max(song.Duration, 0),
		PictureURL: song.Cover,
	}
}

func (h *handler) searchPlaylists(w http.ResponseWriter, r *http.Request) {
	var request SearchRequest
	if !decodeRequest(w, r, &request) {
		return
	}
	result, err := h.music.Playlists(r.Context(), &pb.SearchRequest{
		Source:   int32(music.ParseSource(request.Source)),
		Keyword:  request.Keyword,
		Page:     request.Page,
		PageSize: request.PageSize,
	})
	if err != nil {
		h.writeProviderError(w, err)
		return
	}
	items := make([]Playlist, 0, len(result.Data))
	for _, playlist := range result.Data {
		if playlist != nil {
			items = append(items, Playlist{
				ID:          playlist.Id,
				Source:      request.Source,
				Name:        playlist.Name,
				PictureURL:  playlist.PictureUrl,
				Description: playlist.Desc,
				Creator:     playlist.Creator,
				CreatorID:   playlist.CreatorUid,
				PlayCount:   playlist.PlayCount,
				SongCount:   playlist.SongCount,
			})
		}
	}
	httpx.WriteJSON(w, http.StatusOK, ItemsResponse[Playlist]{Items: items, TotalSize: result.Total})
}

func (h *handler) recommendMusic(w http.ResponseWriter, r *http.Request) {
	var request RecommendRequest
	if !decodeRequest(w, r, &request) {
		return
	}
	claims, err := h.optionalClaims(r)
	if err != nil {
		httpx.WriteJSON(w, http.StatusUnauthorized, ErrorResponse{Error: "请先登录或重新登录"})
		return
	}
	var subject Subject
	var extraHeaders map[string]string
	if claims != nil {
		subject = Subject(claims.Subject)
	} else if guestID := guestIDFromRequest(r); guestID != "" {
		if !validGuestID(guestID) {
			httpx.WriteJSON(w, http.StatusBadRequest, ErrorResponse{Error: "请求参数无效"})
			return
		}
		subject = Subject("guest:" + guestID)
		extraHeaders = map[string]string{"X-Alisten-Guest-Id": guestID}
	}
	if h.store != nil {
		if _, err := h.store.VerifyRoomPassword(r.Context(), request.HouseID, subject, request.Password); err != nil {
			writeMusicRoomError(w, err)
			return
		}
	}
	recommender := h.recommenders.room(request.HouseID)
	recommender.mu.Lock()
	defer recommender.mu.Unlock()

	explicitID := request.ID != ""
	id := request.ID
	if id == "" {
		room := RoomRequest{HouseID: request.HouseID}
		var playback struct {
			Song *ProtocolSong `json:"song"`
		}
		if !h.writeRPC(w, r, "playback.get", room, struct{}{}, &playback, extraHeaders) {
			return
		}
		if playback.Song != nil && playback.Song.Source == "netease" {
			id = playback.Song.ID
		}
	}

	items := make([]ProtocolSong, 0)
	for _, seed := range recommender.seedCandidates(id, !explicitID) {
		recommender.markSeen(seed)
		ids, err := h.music.Similar(r.Context(), seed)
		if err != nil {
			h.writeProviderError(w, err)
			return
		}
		for _, recommendedID := range recommender.filterNew(ids) {
			song, err := h.music.Load(r.Context(), &pb.SongRequest{Source: "netease", Id: recommendedID, UseCache: true})
			if err != nil || song == nil {
				continue
			}
			recommender.markSeen(recommendedID)
			items = append(items, ProtocolSong{
				ID:         recommendedID,
				Source:     "netease",
				Name:       song.Name,
				Artist:     song.Artist,
				Album:      song.Album,
				DurationMS: max(song.Duration, 0),
				PictureURL: song.PictureUrl,
				WebURL:     song.WebUrl,
			})
		}
		if len(items) > 0 || explicitID {
			break
		}
	}
	httpx.WriteJSON(w, http.StatusOK, ItemsResponse[ProtocolSong]{Items: items, TotalSize: int64(len(items))})
}

func (h *handler) resolveKey(source, id string) uint64 {
	var hash maphash.Hash
	hash.SetSeed(h.resolveSeed)
	_, _ = hash.WriteString(source)
	_ = hash.WriteByte(0)
	_, _ = hash.WriteString(id)
	return hash.Sum64()
}

func (h *handler) resolveMusic(w http.ResponseWriter, r *http.Request) {
	var request ResolveRequest
	if !decodeRequest(w, r, &request) {
		return
	}
	source := music.ParseSource(request.Source)
	if source == music.Unknown || source.String() != request.Source || strings.TrimSpace(request.ID) == "" {
		httpx.WriteJSON(w, http.StatusBadRequest, ErrorResponse{Error: "歌曲来源或 ID 无效"})
		return
	}
	key := h.resolveKey(request.Source, request.ID)
	if cached, ok := h.resolveCache.get(key); ok {
		httpx.WriteJSON(w, http.StatusOK, cached)
		return
	}
	result, err := h.resolveGroup.do(r.Context(), key, func(ctx context.Context) (ResolvedSong, error) {
		if cached, ok := h.resolveCache.get(key); ok {
			return cached, nil
		}
		song, err := h.music.Load(ctx, &pb.SongRequest{Source: request.Source, Id: request.ID, UseCache: false})
		if err != nil || song == nil || song.Url == "" {
			return ResolvedSong{}, errors.New("无法获取最新播放地址")
		}
		resolved := ResolvedSong{
			ID:         request.ID,
			Source:     request.Source,
			Name:       song.Name,
			Artist:     song.Artist,
			Album:      song.Album,
			DurationMS: max(song.Duration, 0),
			PictureURL: song.PictureUrl,
			WebURL:     song.WebUrl,
			URL:        song.Url,
			Lyric:      song.Lyric,
		}
		if song.Gain.IsSome() {
			gain := song.Gain.Unwrap()
			resolved.Gain = &gain
		}
		h.resolveCache.set(key, resolved)
		return resolved, nil
	})
	if err != nil {
		h.writeProviderError(w, err)
		return
	}
	if result.Source != request.Source || result.ID != request.ID {
		h.writeProviderError(w, errors.New("歌曲解析键冲突"))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, result)
}

func sourceName(source int32) string {
	switch music.Source(source) {
	case music.QQ:
		return "qq"
	case music.NetEase:
		return "netease"
	case music.KuWo:
		return "kuwo"
	default:
		return "netease"
	}
}

func decodeRequest[T any](w http.ResponseWriter, r *http.Request, target *T) bool {
	if err := httpx.Decode(r, target); err != nil {
		httpx.WriteJSON(w, http.StatusBadRequest, ErrorResponse{Error: "请求数据格式错误"})
		return false
	}
	return true
}

func (h *handler) writeProviderError(w http.ResponseWriter, err error) {
	message := "音乐服务暂不可用"
	if h.debug && err != nil {
		message = err.Error()
	}
	httpx.WriteJSON(w, http.StatusServiceUnavailable, ErrorResponse{Error: message})
}

func logMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writer := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(writer, r)
		logx.Infof("%s \"%s %s\" %d", r.RemoteAddr, r.Method, r.URL.Path, writer.status)
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}
