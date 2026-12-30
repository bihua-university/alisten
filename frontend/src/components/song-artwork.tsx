import type { Song } from '@/types'
import { Show } from 'solid-js'
import { css } from '@/styles'
import { brand } from '@/theme'
import { Icon } from './icon'
import { Artwork } from './ui'

export function SongArtwork(props: { song?: Song, size?: number }) {
  const href = () => {
    try {
      const url = new URL(props.song?.webUrl || '')
      if (url.protocol === 'https:' || url.protocol === 'http:')
        return url.href
    }
    catch {}
    return undefined
  }
  const size = () => props.size ?? 42
  return (
    <>
      <Show when={href()} fallback={<Artwork src={props.song?.cover} title={props.song?.title || '暂无歌曲'} size={size()} />}>
        {url => (
          <a
            href={url()}
            target="_blank"
            rel="noopener noreferrer"
            class="artwork-link cursor-pointer"
            aria-label={`在音乐源打开 ${props.song?.title || '歌曲'}（新标签页）`}
            style={css({ position: 'relative', display: 'block', width: `${size()}px`, height: `${size()}px`, borderRadius: 8, flexShrink: 0 })}
          >
            <Artwork src={props.song?.cover} title={props.song?.title || '暂无歌曲'} size={size()} />
            <div
              class="artwork-overlay"
              style={css({
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: 'rgba(0,0,0,0.55)',
                borderRadius: 8,
                pointerEvents: 'none',
              })}
            >
              <Icon name="ExternalLink" size={16} color={brand} />
            </div>
          </a>
        )}
      </Show>
    </>
  )
}
