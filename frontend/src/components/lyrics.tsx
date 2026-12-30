import type { LyricContainer } from '@/stores/lyrics-store'
import { createSignal, For, onCleanup, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { lyricsStore } from '@/stores/lyrics-store'
import { css } from '@/styles'
import { compact, font, foreground, motionDuration, muted } from '@/theme'
import { lifecycle } from '@/utils/lifecycle'
import { EmptyState } from './ui'

export function Lyrics() {
  const lyrics = useStore(lyricsStore, state => state.currentLyrics)
  const currentIndex = useStore(lyricsStore, state => state.currentLyricIndex)
  const [viewportHeight, setViewportHeight] = createSignal(0)
  let scroller: HTMLDivElement | undefined
  let layoutRaf: number | undefined
  let needsInitialAlignment = true

  const rowAt = (index: number) => scroller?.querySelector<HTMLElement>(`[data-lyric-index="${index}"]`)

  const container: LyricContainer = {
    reset() {
      needsInitialAlignment = true
      if (scroller)
        scroller.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    },
    scrollToCenter(index, smooth) {
      if (lifecycle() === 'background' || !scroller)
        return
      const row = rowAt(index)
      if (!row)
        return
      const scrollerRect = scroller.getBoundingClientRect()
      const rowRect = row.getBoundingClientRect()
      const target = scroller.scrollTop + (rowRect.top - scrollerRect.top) - (scroller.clientHeight - row.offsetHeight) / 2
      const behavior = smooth && !needsInitialAlignment && motionDuration(420) > 0 ? 'smooth' : 'instant'
      scroller.scrollTo({ top: Math.max(0, target), behavior: behavior as ScrollBehavior })
      needsInitialAlignment = false
    },
  }

  const recenterAfterLayout = () => {
    if (layoutRaf !== undefined)
      cancelAnimationFrame(layoutRaf)
    layoutRaf = requestAnimationFrame(() => {
      layoutRaf = undefined
      container.scrollToCenter(currentIndex(), false)
    })
  }

  lyricsStore.registerContainer(container)
  onCleanup(() => {
    lyricsStore.unregisterContainer(container)
    if (layoutRaf !== undefined)
      cancelAnimationFrame(layoutRaf)
  })

  let observer: ResizeObserver | undefined
  onCleanup(() => observer?.disconnect())

  return (
    <div style={css({ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, padding: compact() ? 16 : 24, paddingHorizontal: compact() ? 16 : 32 })}>
      <Show
        when={lyrics().some(line => line.text)}
        fallback={<EmptyState icon="Music2" title="暂无歌词">当前歌曲没有可用歌词，静享音乐吧。</EmptyState>}
      >
        <div style={css({ flex: 1, minHeight: 0, position: 'relative', display: 'flex', flexDirection: 'column' })}>
          <div
            ref={(el) => {
              scroller = el
              setViewportHeight(el.clientHeight)
              if (typeof ResizeObserver !== 'undefined') {
                observer?.disconnect()
                observer = new ResizeObserver(() => {
                  setViewportHeight(el.clientHeight)
                  recenterAfterLayout()
                })
                observer.observe(el)
              }
            }}
            class="scroll-y no-scrollbar"
            style={css({ flex: 1, minHeight: 0 })}
          >
            <div style={css({ height: viewportHeight() / 2 })} />
            <For each={lyrics()}>
              {(line, index) => (
                <Show when={line.text}>
                  <LyricLine text={line.text} index={index()} active={currentIndex() === index()} />
                </Show>
              )}
            </For>
            <div style={css({ height: viewportHeight() / 2 })} />
          </div>
          <div
            style={css({
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: '12%',
              backgroundImage: 'linear-gradient(to bottom, #121212, rgba(18,18,18,0))',
              pointerEvents: 'none',
              zIndex: 2,
            })}
          />
          <div
            style={css({
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              height: '12%',
              backgroundImage: 'linear-gradient(to top, #121212, rgba(18,18,18,0))',
              pointerEvents: 'none',
              zIndex: 2,
            })}
          />
        </div>
      </Show>
    </div>
  )
}

function LyricLine(props: { text: string, index: number, active: boolean }) {
  const level = () => props.active ? 2 : 0
  const duration = () => lifecycle() === 'background' ? 0 : motionDuration(420)
  return (
    <div
      data-lyric-index={props.index}
      data-active={props.active ? 'true' : 'false'}
      style={css({
        maxWidth: 880,
        margin: '0 auto',
        paddingHorizontal: compact() ? 12 : 32,
        paddingVertical: 8,
        fontSize: font(14).fontSize,
        lineHeight: `${font(14).fontSize ? Number.parseFloat(font(14).fontSize) * 1.5 : 42}px`,
        textAlign: 'center',
        color: level() === 2 ? foreground : muted,
        opacity: level() === 2 ? 1 : 0.85,
        fontWeight: '600',
        transform: `scale(${level() === 2 ? 1.18 : 0.88})`,
        transformOrigin: 'center',
        transition: `transform ${duration()}ms cubic-bezier(.2, .8, .2, 1), opacity ${duration()}ms cubic-bezier(.2, .8, .2, 1), color ${duration()}ms cubic-bezier(.2, .8, .2, 1)`,
      })}
    >
      {props.text}
    </div>
  )
}
