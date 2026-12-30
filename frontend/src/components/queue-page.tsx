import { Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { playerStore } from '@/stores/player-store'
import { websocketStore } from '@/stores/websocket-store'
import { css } from '@/styles'
import { accent, brand, compact, font, foreground, muted } from '@/theme'
import { SongArtwork } from './song-artwork'
import { SongList } from './song-list'
import { EmptyState, TextButton } from './ui'

export default function QueuePage(props: {
  onSearch: () => void
  compact?: boolean
}) {
  const songs = useStore(playerStore, state => state.playlist)
  const current = useStore(playerStore, state => state.currentSong)
  const connected = useStore(websocketStore, state => state.connectionStatus === 'connected')
  return (
    <div class="scroll-y" aria-label="待播队列" style={css({ flex: 1, minHeight: 0, padding: props.compact ? 16 : 24, paddingHorizontal: props.compact ? 16 : compact() ? 16 : 32 })}>
      <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16 })}>
        <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'baseline', gap: 6 })}>
          <span style={css(font(props.compact ? 0 : 14), { color: foreground, fontWeight: '600' })}>播放列表</span>
          <span style={css(font(-2), { color: muted })}>{songs().length}</span>
        </div>
        <TextButton title="搜索" variant="ghost" disabled={!connected()} onPress={props.onSearch} />
      </div>
      <Show when={current()}>
        {song => (
          <div style={css({ display: 'flex', flexDirection: 'row', gap: 12, alignItems: 'center', marginBottom: 20, padding: 12, backgroundColor: accent, borderRadius: 12 })}>
            <SongArtwork song={song()} size={48} />
            <div style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 })}>
              <span style={css(font(-4), { color: brand })}>当前歌曲</span>
              <span class="truncate" style={css(font(), { color: foreground, fontWeight: '600' })}>{song().title}</span>
              <span class="truncate" style={css(font(-2), { color: muted })}>{song().artist}</span>
            </div>
          </div>
        )}
      </Show>
      <Show
        when={songs().length}
        fallback={<EmptyState icon="ListMusic" title="队列还是空的" action={<TextButton title="搜索音乐" variant="secondary" disabled={!connected()} onPress={props.onSearch} />}>每个人都可以点歌，一起决定下一首。</EmptyState>}
      >
        <SongList songs={songs()} queue compact={props.compact} disabled={!connected()} />
      </Show>
    </div>
  )
}
