import type { MusicSearchSelection } from '@/types'
import { createSignal, createTrackedEffect, For, Match, onCleanup, Switch, untrack } from 'solid-js'
import { css } from '@/styles'
import { motionDuration } from '@/theme'
import { ChatPanel } from './chat-panel'
import ListenPage from './listen-page'
import QueuePage from './queue-page'
import SearchPage from './search-page'

export type MobileTabView = 'listen' | 'search' | 'queue' | 'chat'

const mobileTabViews: MobileTabView[] = ['listen', 'search', 'queue', 'chat']

const tabIndex = (view: MobileTabView) => Math.max(0, mobileTabViews.indexOf(view))

export function MobileTabPages(props: {
  active: MobileTabView
  onSearch: () => void
  initialQuery?: string
  initialSearch?: MusicSearchSelection
  onSubmitSearch: (selection: Omit<MusicSearchSelection, 'id'>) => void
}) {
  const initialIndex = tabIndex(props.active)
  const [position, setPosition] = createSignal(initialIndex)
  const [mountedPages, setMountedPages] = createSignal<number[]>([initialIndex])

  let timer: ReturnType<typeof setTimeout> | undefined
  let frameA = 0
  let frameB = 0
  let transition = 0
  let lastTarget = initialIndex
  let first = true

  const clearScheduled = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    cancelAnimationFrame(frameA)
    cancelAnimationFrame(frameB)
    frameA = 0
    frameB = 0
  }

  onCleanup(clearScheduled)

  const releaseAfter = (duration: number) => {
    const revision = transition
    timer = setTimeout(() => {
      if (revision !== transition)
        return
      timer = undefined
      setMountedPages([tabIndex(props.active)])
      setPosition(tabIndex(props.active))
    }, duration + 30)
  }

  createTrackedEffect(() => {
    const active = props.active
    motionDuration(300)
    untrack(() => {
      const target = tabIndex(active)
      if (first) {
        first = false
        lastTarget = target
        setPosition(target)
        setMountedPages([target])
        return
      }
      if (target === lastTarget)
        return
      lastTarget = target
      transition++
      clearScheduled()
      const duration = motionDuration(300)
      if (!duration) {
        setPosition(target)
        setMountedPages([target])
        return
      }

      const retained = mountedPages()
      if (retained.includes(target)) {
        setPosition(target)
        releaseAfter(duration)
        return
      }

      const start = Math.min(target, ...retained)
      const end = Math.max(target, ...retained)
      setMountedPages(Array.from({ length: end - start + 1 }, (_, i) => start + i))
      frameA = requestAnimationFrame(() => {
        frameB = requestAnimationFrame(() => {
          frameA = 0
          frameB = 0
          setPosition(target)
          releaseAfter(duration)
        })
      })
    })
  })

  return (
    <div style={css({ flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden', position: 'relative' })}>
      <For each={mountedPages()}>
        {index => (
          <div
            aria-hidden={mobileTabViews[index] !== props.active ? 'true' : 'false'}
            inert={mobileTabViews[index] !== props.active}
            style={css({
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              minHeight: 0,
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              transform: `translateX(${(index - position()) * 100}%)`,
              transitionProperty: 'transform',
              transitionDuration: `${motionDuration(300)}ms`,
              transitionTimingFunction: 'cubic-bezier(0.215, 0.61, 0.355, 1)',
              pointerEvents: mobileTabViews[index] === props.active ? 'auto' : 'none',
            })}
          >
            <Switch>
              <Match when={index === 0}>
                <ListenPage />
              </Match>
              <Match when={index === 1}>
                <div class="scroll-y" style={css({ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' })}>
                  <div style={css({ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0 })}>
                    <SearchPage initialQuery={props.initialQuery} initialSearch={props.initialSearch} onSearch={props.onSubmitSearch} />
                  </div>
                </div>
              </Match>
              <Match when={index === 2}>
                <QueuePage onSearch={props.onSearch} />
              </Match>
              <Match when={index === 3}>
                <ChatPanel />
              </Match>
            </Switch>
          </div>
        )}
      </For>
    </div>
  )
}
