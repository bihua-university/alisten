import type { MusicSearchSelection } from '@/types'
import { createSignal, For, onCleanup, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { historyStore } from '@/stores/history-store'
import { websocketStore } from '@/stores/websocket-store'
import { css } from '@/styles'
import { brand, font, foreground, inputBorder, muted } from '@/theme'
import { Icon } from './icon'
import { IconButton, Input, Popover } from './ui'

export function HeaderSearch(props: {
  query: string
  onQueryChange: (query: string) => void
  initialSearch?: MusicSearchSelection
  open: boolean
  onOpenChange: (open: boolean) => void
  onSearch: (selection: Omit<MusicSearchSelection, 'id'>) => void
}) {
  let containerEl: HTMLDivElement | undefined
  const connected = useStore(websocketStore, state => state.connectionStatus === 'connected')
  const history = useStore(historyStore, state => state.searchHistory)
  const enabled = useStore(historyStore, state => state.enableSearchHistory)
  const [anchorWidth, setAnchorWidth] = createSignal(0)
  const updateWidth = () => {
    if (containerEl)
      setAnchorWidth(containerEl.getBoundingClientRect().width)
  }
  let widthObserver: ResizeObserver | undefined
  onCleanup(() => widthObserver?.disconnect())

  const source = () => props.initialSearch?.source ?? 'netease'
  const mode = () => props.initialSearch?.mode ?? 'all'
  const submit = () => {
    if (connected() && props.query.trim())
      props.onSearch({ keyword: props.query.trim(), source: source(), mode: mode() })
  }
  return (
    <div
      ref={(el) => {
        containerEl = el
        updateWidth()
        if (typeof ResizeObserver !== 'undefined') {
          widthObserver = new ResizeObserver(updateWidth)
          widthObserver.observe(el)
        }
      }}
      style={css({ flex: 1, minWidth: 0 })}
    >
      <div style={css({ display: 'flex', height: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, borderWidth: 1, borderColor: props.open ? brand : inputBorder, borderRadius: 24, backgroundColor: '#1f1f1f' })}>
        <Icon name="Search" size={22} />
        <Input
          accessibilityLabel="搜索音乐"
          value={props.query}
          onChange={({ value }) => props.onQueryChange(value)}
          onFocus={() => props.onOpenChange(true)}
          onSubmit={submit}
          returnKeyType="search"
          placeholder="想播放什么？"
          style={{ flex: 1, minWidth: 0, color: foreground, fontSize: font().fontSize }}
        />
        <Show when={props.query}>
          <IconButton icon="X" label="清空顶部搜索" onPress={() => props.onSearch({ keyword: '', source: source(), mode: mode() })} />
        </Show>
      </div>
      <Show when={props.open && enabled() && history().length > 0}>
        <Popover
          anchor={() => containerEl}
          placement="bottom"
          align="start"
          offset={12}
          onClose={() => props.onOpenChange(false)}
          style={{ width: anchorWidth(), padding: 16, transformOrigin: 'top center' }}
        >
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 6 })}>
            <span style={css(font(-2), { color: muted })}>最近搜索</span>
            <For each={history().slice(0, 4)}>
              {item => (
                <button
                  type="button"
                  aria-label={item.query}
                  onClick={() => {
                    props.onQueryChange(item.query)
                    props.onSearch({
                      keyword: item.query,
                      source: item.platform === 'qq' ? 'qq' : 'netease',
                      mode: item.searchMode === 'all' ? 'all' : item.searchMode === 'playlist' ? 'playlist' : 'song',
                    })
                  }}
                  style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 8, backgroundColor: 'transparent', cursor: 'pointer' })}
                >
                  <Icon name="Clock3" size={16} />
                  <span class="truncate" style={css(font(-1), { color: foreground, flex: 1, minWidth: 0, textAlign: 'left' })}>{item.query}</span>
                </button>
              )}
            </For>
          </div>
        </Popover>
      </Show>
    </div>
  )
}
