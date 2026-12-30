import { createSignal, onCleanup } from 'solid-js'
import { css } from '@/styles'
import { brand, font, foreground, motionDuration, muted, surface } from '@/theme'
import HistoryPage from './history-page'
import QueuePage from './queue-page'
import { IconButton } from './ui'

interface TabRect { left: number, width: number }

export function PlaylistPanel(props: {
  active: 'queue' | 'history'
  onSelect: (view: 'queue' | 'history') => void
  onClose: () => void
  onSearch: () => void
}) {
  let tablist: HTMLDivElement | undefined
  let queueLabel: HTMLSpanElement | undefined
  let historyLabel: HTMLSpanElement | undefined
  let observer: ResizeObserver | undefined
  let readyFrame = 0

  const [rects, setRects] = createSignal<{ queue: TabRect, history: TabRect } | null>(null)
  const [canAnimateIndicator, setCanAnimateIndicator] = createSignal(false)

  const measure = () => {
    if (!tablist || !queueLabel || !historyLabel)
      return
    const base = tablist.getBoundingClientRect()
    const q = queueLabel.getBoundingClientRect()
    const h = historyLabel.getBoundingClientRect()
    const next = {
      queue: { left: q.left - base.left, width: q.width },
      history: { left: h.left - base.left, width: h.width },
    }
    setRects(next)
  }

  onCleanup(() => {
    observer?.disconnect()
    cancelAnimationFrame(readyFrame)
  })

  const indicator = () => {
    const all = rects()
    return all ? (props.active === 'history' ? all.history : all.queue) : null
  }

  const pageTransition = () => `transform ${motionDuration(280)}ms cubic-bezier(0.22, 1, 0.36, 1)`

  return (
    <div style={css({ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' })}>
      <div style={css({ height: 56, flexShrink: 0, display: 'flex', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, borderBottom: `1px solid ${surface}` })}>
        <div
          ref={(el) => {
            tablist = el
            observer = new ResizeObserver(() => {
              measure()
              if (!canAnimateIndicator() && rects()) {
                cancelAnimationFrame(readyFrame)
                readyFrame = requestAnimationFrame(() => setCanAnimateIndicator(true))
              }
            })
            observer.observe(el)
            if (queueLabel)
              observer.observe(queueLabel)
            if (historyLabel)
              observer.observe(historyLabel)
            measure()
          }}
          role="tablist"
          aria-label="播放列表"
          style={css({ position: 'relative', alignSelf: 'stretch', display: 'flex', flexDirection: 'row', alignItems: 'stretch', gap: 24 })}
        >
          <button
            type="button"
            role="tab"
            class="playlist-tab"
            aria-label="队列"
            aria-selected={props.active === 'queue' ? 'true' : 'false'}
            onClick={() => props.onSelect('queue')}
            style={css(font(), { display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, color: props.active === 'queue' ? foreground : muted, fontWeight: '600' })}
          >
            <span ref={(el) => {
              queueLabel = el
              observer?.observe(el)
            }}
            >
              队列
            </span>
          </button>
          <button
            type="button"
            role="tab"
            class="playlist-tab"
            aria-label="最近播放"
            aria-selected={props.active === 'history' ? 'true' : 'false'}
            onClick={() => props.onSelect('history')}
            style={css(font(), { display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, color: props.active === 'history' ? foreground : muted, fontWeight: '600' })}
          >
            <span ref={(el) => {
              historyLabel = el
              observer?.observe(el)
            }}
            >
              最近播放
            </span>
          </button>
          <div
            aria-hidden="true"
            style={css({
              position: 'absolute',
              left: 0,
              bottom: -1,
              height: 3,
              borderRadius: 2,
              backgroundColor: brand,
              pointerEvents: 'none',
              width: indicator()?.width ?? 0,
              opacity: indicator() ? 1 : 0,
              transform: `translateX(${indicator()?.left ?? 0}px)`,
              transitionProperty: 'transform, width, opacity',
              transitionDuration: canAnimateIndicator() ? `${motionDuration(280)}ms` : '0ms',
              transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
            })}
          />
        </div>
        <div style={css({ flex: 1 })} />
        <IconButton icon="X" label="关闭侧栏" onPress={props.onClose} />
      </div>
      <div style={css({ position: 'relative', flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden' })}>
        <div
          aria-hidden={props.active !== 'queue' ? 'true' : 'false'}
          inert={props.active !== 'queue'}
          style={css({
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            transform: `translateX(${props.active === 'queue' ? 0 : -100}%)`,
            transition: pageTransition(),
            pointerEvents: props.active === 'queue' ? 'auto' : 'none',
          })}
        >
          <QueuePage compact onSearch={props.onSearch} />
        </div>
        <div
          aria-hidden={props.active !== 'history' ? 'true' : 'false'}
          inert={props.active !== 'history'}
          style={css({
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            transform: `translateX(${props.active === 'history' ? 0 : 100}%)`,
            transition: pageTransition(),
            pointerEvents: props.active === 'history' ? 'auto' : 'none',
          })}
        >
          <HistoryPage compact />
        </div>
      </div>
    </div>
  )
}
