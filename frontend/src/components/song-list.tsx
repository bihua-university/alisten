import type { Song } from '@/types'
import type { Source } from '@/types/livehouse-protocol'
import { createSignal, For, Show } from 'solid-js'
import { playerStore } from '@/stores/player-store'
import { websocketStore } from '@/stores/websocket-store'
import { css } from '@/styles'
import { brand, compact, font, foreground, muted, surfaceHover } from '@/theme'
import { formatTime } from '@/utils/time'
import { SongArtwork } from './song-artwork'
import { AsyncIconButton } from './ui'

export function SongRow(props: {
  song: Song
  index: number
  queue?: boolean
  disabled?: boolean
  compact?: boolean
}) {
  const mobile = () => compact() || props.compact
  const [hover, setHover] = createSignal(false)
  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={css({
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 68,
        gap: mobile() ? 8 : 12,
        paddingHorizontal: 8,
        paddingVertical: 10,
        borderRadius: 8,
        backgroundColor: hover() ? surfaceHover : 'transparent',
        transition: 'background-color 120ms ease',
      })}
    >
      <Show when={!mobile()}>
        <span style={css(font(-2), { width: 22, flexShrink: 0, color: muted })}>{String(props.index + 1).padStart(2, '0')}</span>
      </Show>
      <SongArtwork song={props.song} />
      <div style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 })}>
        <span class="truncate" style={css(font(), { color: foreground, fontWeight: '600' })}>{props.song.title}</span>
        <span class="truncate" style={css(font(-2), { color: muted })}>{`${props.song.artist}${props.song.requestedBy ? ` · ${props.song.requestedBy.name} 点播` : ''}`}</span>
      </div>
      <Show when={!mobile()}>
        <span class="truncate" style={css(font(-2), { width: 150, maxWidth: '22%', flexShrink: 0, color: muted })}>{props.song.album}</span>
        <span style={css(font(-2), { flexShrink: 0, color: muted, fontVariant: 'tabular-nums' })}>{formatTime(props.song.duration / 1000)}</span>
      </Show>
      <Show
        when={props.queue}
        fallback={(
          <AsyncIconButton
            icon="CirclePlus"
            label={`点播 ${props.song.title}`}
            color={brand}
            disabled={props.disabled}
            onAction={() => playerStore.pickMusic(props.song)}
          />
        )}
      >
        <div style={css({ flexShrink: 0, display: 'flex', flexDirection: 'row', alignItems: 'center' })}>
          <AsyncIconButton
            icon="Heart"
            label={`赞 ${props.song.title}`}
            color={brand}
            disabled={props.disabled || !props.song.id}
            onAction={() => websocketStore.sendSongLike(props.song.id!, (props.song.source || 'netease') as Source)}
          />
          <AsyncIconButton
            icon="Trash2"
            label={`移除 ${props.song.title}`}
            color={brand}
            disabled={props.disabled || !props.song.id}
            onAction={() => websocketStore.sendDeleteSong(props.song.id!, (props.song.source || 'netease') as Source)}
          />
        </div>
      </Show>
    </div>
  )
}

export function SongList(props: {
  songs: Song[]
  queue?: boolean
  disabled?: boolean
  compact?: boolean
}) {
  return (
    <div>
      <For each={props.songs}>
        {(song, index) => <SongRow song={song} index={index()} queue={props.queue} disabled={props.disabled} compact={props.compact} />}
      </For>
    </div>
  )
}
