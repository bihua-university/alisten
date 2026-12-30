import type { MusicSearchSelection, SearchResult } from '@/types'
import type { Playlist, Song as ProtocolSong } from '@/types/livehouse-protocol'
import { createMemo, createSignal, createTrackedEffect, For, onCleanup, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { historyStore } from '@/stores/history-store'
import { playerStore } from '@/stores/player-store'
import { searchStore } from '@/stores/search-store'
import { websocketStore } from '@/stores/websocket-store'
import { css } from '@/styles'
import { brand, card, compact, content, font, foreground, inputBorder, muted, surface } from '@/theme'
import { searchMusic as searchMusicAPI, searchPlaylists as searchPlaylistsAPI } from '@/utils/api'
import { localStorage } from '@/utils/storage'
import { Icon } from './icon'
import { MusicSourcePicker } from './music-source-picker'
import { SongArtwork } from './song-artwork'
import { SongList } from './song-list'
import { Artwork, AsyncIconButton, EmptyState, IconButton, Input, Skeleton, TextButton } from './ui'

type SearchMode = MusicSearchSelection['mode']
let sessionQuery = ''
let sessionMode: SearchMode = 'all'
let sessionSource: MusicSearchSelection['source'] = 'netease'
try {
  if (JSON.parse(localStorage.getItem('music-modal-platform') || '"netease"') === 'qq')
    sessionSource = 'qq'
}
catch {}

function toSong(song: ProtocolSong): SearchResult {
  return { id: song.id, originalId: song.id, title: song.name, artist: song.artist || '未知艺术家', album: song.album, cover: song.pictureUrl, source: song.source, duration: song.durationMs, webUrl: song.webUrl }
}

function toPlaylist(list: Playlist): SearchResult {
  return { id: list.id, originalId: list.id, title: list.name, artist: list.creator, album: `${list.songCount} 首歌曲`, cover: list.pictureUrl, source: list.source, duration: 0 }
}

export default function SearchPage(props: {
  initialQuery?: string
  initialSearch?: MusicSearchSelection
  onSearch: (selection: Omit<MusicSearchSelection, 'id'>) => void
}) {
  const query = () => props.initialSearch?.keyword ?? sessionQuery
  const queryLabel = () => props.initialSearch?.label || query()
  const mode = () => props.initialSearch?.mode ?? sessionMode
  const source = () => props.initialSearch?.source ?? sessionSource
  const [busy, setBusy] = createSignal(false)
  const [songsLoading, setSongsLoading] = createSignal(false)
  const [playlistsLoading, setPlaylistsLoading] = createSignal(false)
  const [error, setError] = createSignal('')
  const [ai, setAi] = createSignal(false)
  const [draft, setDraft] = createSignal(props.initialQuery ?? queryLabel())
  const [playlists, setPlaylists] = createSignal<SearchResult[]>([])
  const [contentWidth, setContentWidth] = createSignal(1000)
  let widthObserver: ResizeObserver | undefined
  let sequence = 0
  let consumedInitial: number | undefined
  const results = useStore(searchStore, state => state.searchResults)
  const page = useStore(searchStore, state => state.currentPage)
  const totalPages = useStore(searchStore, state => state.totalPages)
  const count = useStore(searchStore, state => state.searchCounts)
  const searchHistory = useStore(historyStore, state => state.searchHistory)
  const historyEnabled = useStore(historyStore, state => state.enableSearchHistory)
  const recommendations = useStore(playerStore, state => state.recommendations)
  const connected = useStore(websocketStore, state => state.connectionStatus === 'connected')

  onCleanup(() => {
    sequence++
    widthObserver?.disconnect()
  })

  const search = async (nextPage = 1) => {
    if (!query().trim())
      return
    const requestId = ++sequence
    const searchMode = mode()
    setBusy(true)
    setSongsLoading(searchMode !== 'playlist')
    setPlaylistsLoading(searchMode !== 'song')
    searchStore.clearSearchResults()
    setPlaylists([])
    setError('')
    setAi(false)
    sessionQuery = query()
    sessionMode = mode()
    sessionSource = source()
    localStorage.setItem('music-modal-platform', JSON.stringify(source()))
    searchStore.setPage(nextPage)
    historyStore.addToSearchHistory(query(), source(), mode())
    const data = { keyword: query().trim(), source: source(), pageIndex: nextPage, pageSize: searchStore.state.pageSize }
    const [songsResponse, playlistsResponse] = await Promise.allSettled([
      searchMode === 'playlist'
        ? Promise.resolve(null)
        : searchMusicAPI(data).then((songs) => {
            if (requestId === sequence) {
              searchStore.updateSearchResults(songs.items.map(toSong), songs.totalSize)
              setSongsLoading(false)
            }
            return songs
          }),
      searchMode === 'song'
        ? Promise.resolve(null)
        : searchPlaylistsAPI(data).then((lists) => {
            if (requestId === sequence) {
              setPlaylists(lists.items.map(toPlaylist))
              if (searchMode === 'playlist')
                searchStore.updateSearchResults(lists.items.map(toPlaylist), lists.totalSize)
              setPlaylistsLoading(false)
            }
            return lists
          }),
    ])
    if (requestId !== sequence)
      return
    setSongsLoading(false)
    setPlaylistsLoading(false)
    const failures = [songsResponse, playlistsResponse].flatMap(response => response.status === 'rejected'
      ? [response.reason instanceof Error ? response.reason.message : '搜索失败，请重试']
      : [])
    setError([...new Set(failures)].join('；'))
    setBusy(false)
  }

  createTrackedEffect(() => {
    const initial = props.initialSearch
    if (initial && consumedInitial !== initial.id) {
      consumedInitial = initial.id
      setDraft(props.initialQuery ?? initial.label ?? initial.keyword)
      void search()
    }
  })

  const refine = (nextMode: SearchMode, nextSource = source()) => {
    const leavingPlaylist = nextMode === 'playlist' && query().trimStart().startsWith('*')
    props.onSearch({
      keyword: leavingPlaylist ? (props.initialQuery ?? queryLabel()) : query(),
      label: leavingPlaylist ? undefined : props.initialSearch?.label,
      mode: nextMode,
      source: nextSource,
    })
  }
  const recommend = async () => {
    const requestId = ++sequence
    setAi(true)
    setBusy(true)
    setError('')
    await playerStore.pullRecommendations()
    if (requestId === sequence)
      setBusy(false)
  }
  const openPlaylist = (list: SearchResult) => {
    props.onSearch({ keyword: `*${list.id}`, label: list.title, mode: 'song', source: list.source === 'qq' ? 'qq' : 'netease' })
  }
  const featured = () => results()[0]
  const listResults = () => mode() === 'playlist' ? results() : playlists()
  const hasResults = () => results().length > 0 || (mode() === 'all' && playlists().length > 0)
  const mobile = compact
  const columns = createMemo(() => contentWidth() <= 480 ? 2 : contentWidth() <= 720 ? 3 : 5)

  return (
    <div
      ref={(el) => {
        setContentWidth(el.getBoundingClientRect().width)
        if (typeof ResizeObserver !== 'undefined') {
          widthObserver = new ResizeObserver(() => setContentWidth(el.getBoundingClientRect().width))
          widthObserver.observe(el)
        }
      }}
      style={css({ display: 'flex', flexDirection: 'column', width: '100%', maxWidth: 1400, marginHorizontal: 'auto', paddingHorizontal: mobile() ? 16 : 32, paddingTop: mobile() ? 8 : 16, paddingBottom: 48 })}
    >
      <div style={css({ display: 'flex', flexDirection: 'column', position: 'sticky', top: 0, zIndex: 2, gap: mobile() ? 8 : 16, paddingTop: 8, paddingBottom: mobile() ? 12 : 16, backgroundColor: content })}>
        <Show when={mobile()}>
          <div style={css({ display: 'flex', height: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, borderWidth: 1, borderColor: inputBorder, borderRadius: 24, backgroundColor: surface })}>
            <Icon name="Search" size={20} />
            <Input
              value={draft()}
              accessibilityLabel="搜索音乐"
              placeholder="歌手、歌曲或歌单"
              returnKeyType="search"
              onChange={({ value }) => setDraft(value)}
              onSubmit={() => {
                const keyword = draft().trim()
                if (keyword && connected())
                  props.onSearch({ keyword, mode: ai() ? 'all' : mode(), source: source() })
              }}
              style={{ flex: 1, minWidth: 0, color: foreground, fontSize: 16 }}
            />
            <Show when={draft()}>
              <IconButton
                icon="X"
                label="清空搜索"
                onPress={() => {
                  setDraft('')
                  props.onSearch({ keyword: '', mode: mode(), source: source() })
                }}
              />
            </Show>
          </div>
        </Show>
        <div style={css({ display: 'flex', flexDirection: mobile() ? 'column' : 'row', alignItems: mobile() ? 'stretch' : 'center', justifyContent: 'space-between', gap: 8 })}>
          <div class="no-scrollbar" style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8, overflowX: 'auto', flex: mobile() ? undefined : 1, minWidth: 0, width: mobile() ? '100%' : undefined, height: mobile() ? 48 : 40 })}>
            <FilterChip title="全部" selected={mode() === 'all' && !ai()} onPress={() => refine('all')} />
            <FilterChip title="歌曲" selected={mode() === 'song' && !ai()} onPress={() => refine('song')} />
            <FilterChip title="歌单" selected={mode() === 'playlist' && !ai()} onPress={() => refine('playlist')} />
            <FilterChip title="个性化推荐" icon selected={ai()} disabled={busy() && ai()} onPress={() => void recommend()} />
          </div>
          <Show when={!ai()}>
            <MusicSourcePicker
              value={source()}
              onChange={value => refine(mode(), value)}
            />
          </Show>
        </div>
      </div>
      <div style={css({ display: 'flex', flexDirection: 'column', marginTop: 16, marginBottom: 28, gap: 6 })}>
        <span style={css(font(14), { color: foreground, fontWeight: '600' })}>{ai() ? '为你推荐' : query() ? '搜索结果' : '搜索'}</span>
        <span style={css(font(-1), { color: muted })}>{ai() ? '发现下一首想听的歌。' : query() ? `“${queryLabel()}” · ${source() === 'qq' ? 'QQ音乐' : '网易云音乐'}` : '搜索歌名、歌手或歌单，或从下面的分类开始。'}</span>
        <Show when={ai() && mobile()}>
          <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 6 })}>
            <Icon name="Sparkles" size={14} color={brand} />
            <span style={css(font(-1), { color: muted })}>根据房间播放历史推荐相似歌曲</span>
          </div>
        </Show>
      </div>
      <Show when={error()}>
        <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginBottom: 24 })}>
          <span style={css(font(-1), { color: '#ff929a', flex: 1 })}>{error()}</span>
          <TextButton title="重试" variant="secondary" disabled={busy()} onPress={() => void search()} />
        </div>
      </Show>
      <Show when={!connected()}>
        <span style={css(font(-1), { color: muted, marginBottom: 16 })}>搜索与推荐可直接使用；连接房间后即可点歌。</span>
      </Show>
      <Show
        when={!busy() || (!ai() && hasResults())}
        fallback={(
          <div style={css({ display: 'grid', gridTemplateColumns: mode() === 'all' && !ai() && contentWidth() > 720 ? 'minmax(240px, .85fr) minmax(0, 1.5fr)' : 'minmax(0, 1fr)', gap: 24 })}>
            <Show when={mode() === 'all' && !ai()}>
              <div style={css({ display: 'flex', flexDirection: 'column', gap: 16, padding: 20, minHeight: 260, borderRadius: 12, backgroundColor: card })}>
                <div style={css({ width: 88, height: 88, borderRadius: 8, backgroundColor: surface })} />
                <div style={css({ width: '60%', height: 14, borderRadius: 4, backgroundColor: surface })} />
                <div style={css({ width: '45%', height: 14, borderRadius: 4, backgroundColor: surface })} />
              </div>
            </Show>
            <Skeleton rows={6} />
          </div>
        )}
      >
        <Show
          when={!ai()}
          fallback={(
            <div>
              <SectionHeading title="歌曲" action="换一批" onAction={() => void recommend()} />
              <Show when={recommendations().length} fallback={<EmptyState icon="Sparkles" title="暂时没有推荐">稍后再获取一组新推荐。</EmptyState>}>
                <SongList songs={recommendations()} disabled={!connected()} />
              </Show>
            </div>
          )}
        >
          <Show
            when={hasResults()}
            fallback={query()
              ? <EmptyState icon="Search" title={error() ? '暂时无法搜索' : '没有找到匹配结果'}>试试另一个歌名、歌手或音乐平台。</EmptyState>
              : (
                  <div>
                    <Show when={historyEnabled() && searchHistory().length > 0} fallback={<EmptyState icon="Search" title="你想听哪首歌？">在顶部搜索歌名、歌手或歌单。</EmptyState>}>
                      <SectionHeading title="最近搜索" action="清除" onAction={() => historyStore.clearSearchHistory()} />
                      <div style={css({ display: 'grid', gridTemplateColumns: contentWidth() <= 480 ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))', gap: 12 })}>
                        <For each={searchHistory().slice(0, 8)}>
                          {item => (
                            <button
                              type="button"
                              aria-label={item.query}
                              onClick={() => props.onSearch({ keyword: item.query, mode: item.searchMode === 'all' ? 'all' : item.searchMode === 'playlist' ? 'playlist' : 'song', source: item.platform === 'qq' ? 'qq' : 'netease' })}
                              style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 16, padding: 16, borderRadius: 8, backgroundColor: card, textAlign: 'left' })}
                            >
                              <Icon name="Clock3" size={20} />
                              <span style={css({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, gap: 3 })}>
                                <span class="truncate" style={css(font(), { color: foreground, fontWeight: '600' })}>{item.query}</span>
                                <span style={css(font(-1), { color: muted })}>{item.platform === 'qq' ? 'QQ音乐' : '网易云音乐'}</span>
                              </span>
                              <Icon name="ArrowRight" size={18} />
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                    <p style={css(font(-1), { color: muted, marginTop: 24 })}>也可以搜索 *歌单ID 或 @用户ID，查找歌单。</p>
                  </div>
                )}
          >
            <Show
              when={mode() === 'all'}
              fallback={(
                <div>
                  <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 })}>
                    <span style={css(font(4), { color: foreground, fontWeight: '600' })}>{mode() === 'song' ? '歌曲' : '歌单'}</span>
                    <span style={css(font(-1), { color: muted })}>{`${count()} 个结果`}</span>
                  </div>
                  <Show when={mode() === 'song'} fallback={<PlaylistGrid lists={results()} columns={columns()} onOpen={openPlaylist} />}>
                    <SongList songs={results()} disabled={!connected()} />
                  </Show>
                  <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20, paddingTop: 24 })}>
                    <IconButton icon="ArrowLeft" label="上一页" disabled={page() <= 1 || !connected()} onPress={() => void search(page() - 1)} />
                    <span style={css(font(-2), { color: muted })}>{`${page()} / ${Math.max(1, totalPages())}`}</span>
                    <IconButton icon="ArrowRight" label="下一页" disabled={page() >= totalPages() || !connected()} onPress={() => void search(page() + 1)} />
                  </div>
                </div>
              )}
            >
              <Show when={songsLoading()}>
                <div style={css({ marginBottom: 24 })}>
                  <SectionHeading title="歌曲" />
                  <Skeleton rows={4} />
                </div>
              </Show>
              <Show when={featured()}>
                {match => (
                  <div style={css({ display: 'grid', gridTemplateColumns: contentWidth() <= 720 ? 'minmax(0, 1fr)' : 'minmax(240px, .85fr) minmax(0, 1.5fr)', gap: 24 })}>
                    <div>
                      <p style={css(font(4), { color: foreground, fontWeight: '600', marginBottom: 16 })}>最佳匹配</p>
                      <div style={css({ display: 'flex', flexDirection: 'column', padding: 20, borderRadius: 12, backgroundColor: card })}>
                        <SongArtwork song={match()} size={88} />
                        <span class="truncate" style={css(font(14), { color: foreground, fontWeight: '600', marginTop: 16 })}>{match().title}</span>
                        <span class="truncate" style={css(font(-1), { color: muted })}>{match().artist}</span>
                        <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 })}>
                          <span style={css(font(-1), { color: foreground })}>歌曲</span>
                          <AsyncIconButton icon="CirclePlus" label={`点播首条结果 ${match().title}`} color={brand} disabled={!connected()} onAction={() => playerStore.pickMusic(match())} />
                        </div>
                      </div>
                    </div>
                    <div>
                      <SectionHeading title="歌曲" action="显示全部" onAction={() => refine('song')} />
                      <SongList songs={results().slice(0, 4)} disabled={!connected()} compact />
                    </div>
                  </div>
                )}
              </Show>
              <Show when={listResults().length > 0}>
                <div style={css({ marginTop: 32 })}>
                  <SectionHeading title="歌单" action="显示全部" onAction={() => refine('playlist')} />
                  <PlaylistGrid lists={listResults().slice(0, mobile() ? 4 : 5)} columns={mobile() ? 2 : columns()} onOpen={openPlaylist} />
                </div>
              </Show>
              <Show when={playlistsLoading()}>
                <div style={css({ marginTop: 32 })}>
                  <SectionHeading title="歌单" />
                  <Skeleton rows={2} />
                </div>
              </Show>
            </Show>
          </Show>
        </Show>
      </Show>
    </div>
  )
}

function FilterChip(props: { title: string, selected: boolean, disabled?: boolean, icon?: boolean, onPress: () => void }) {
  return (
    <button
      type="button"
      aria-label={props.title}
      aria-pressed={props.selected ? 'true' : 'false'}
      disabled={props.disabled}
      onClick={props.onPress}
      style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', whiteSpace: 'nowrap', gap: 6, minHeight: compact() ? 44 : 34, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, backgroundColor: props.selected ? foreground : surface, color: props.selected ? content : foreground, flexShrink: 0 })}
    >
      <Show when={props.icon}>
        <Icon name="Sparkles" size={14} color={props.selected ? content : brand} />
      </Show>
      <span style={css(font(-1), { color: props.selected ? content : foreground })}>{props.title}</span>
    </button>
  )
}

function SectionHeading(props: { title: string, action?: string, onAction?: () => void }) {
  return (
    <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16 })}>
      <span style={css(font(4), { color: foreground, fontWeight: '600' })}>{props.title}</span>
      <Show when={props.action}>
        <button type="button" aria-label={props.action} onClick={props.onAction} style={css({ paddingVertical: 4 })}>
          <span style={css(font(-1), { color: muted })}>{props.action}</span>
        </button>
      </Show>
    </div>
  )
}

function PlaylistGrid(props: { lists: SearchResult[], columns: number, onOpen: (list: SearchResult) => void }) {
  return (
    <div style={css({ display: 'grid', gridTemplateColumns: `repeat(${props.columns}, minmax(0, 1fr))`, gap: 12 })}>
      <For each={props.lists}>
        {list => <PlaylistCard list={list} onOpen={props.onOpen} />}
      </For>
    </div>
  )
}

function PlaylistCard(props: { list: SearchResult, onOpen: (list: SearchResult) => void }) {
  const [hovered, setHovered] = createSignal(false)
  return (
    <button
      type="button"
      aria-label={props.list.title}
      onClick={() => props.onOpen(props.list)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      style={css({ display: 'flex', flexDirection: 'column', minWidth: 0, gap: 5, padding: 10, borderRadius: 12, textAlign: 'left' })}
    >
      <div style={css({ position: 'relative', width: '100%' })}>
        <PlaylistArtwork src={props.list.cover} title={props.list.title} />
        <div style={css({ position: 'absolute', right: 10, bottom: 16, width: 36, height: 36, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: brand, opacity: hovered() ? 1 : 0, transition: 'opacity 150ms ease' })}>
          <Icon name="ArrowRight" size={20} color="#122412" />
        </div>
      </div>
      <span class="truncate" style={css(font(), { width: '100%', color: foreground, fontWeight: '600' })}>{props.list.title}</span>
      <span class="truncate" style={css(font(-1), { width: '100%', color: muted })}>{`${props.list.artist || '未知创建者'} · ${props.list.album}`}</span>
    </button>
  )
}

function PlaylistArtwork(props: { src: string, title: string }) {
  return (
    <div style={css({ width: '100%', aspectRatio: 1 })}>
      <Artwork src={props.src} title={props.title} size={88} fill />
    </div>
  )
}
