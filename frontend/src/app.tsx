import type { JSX } from '@solidjs/web'
import type { IconName } from './components/icon'
import type { MobileTabView } from './components/mobile-tab-pages'
import type { RoomCodeDetails } from './utils/api'
import type { MusicSearchSelection, RoomInfo } from '@/types'
import { createSignal, createTrackedEffect, Errored, For, onCleanup, Show, untrack } from 'solid-js'
import { AccountDialog } from './components/account-dialog'
import { AudioEngine } from './components/audio-engine'
import { ChatPanel } from './components/chat-panel'
import { HeaderSearch } from './components/header-search'
import HistoryPage from './components/history-page'
import { Icon } from './components/icon'
import ListenPage from './components/listen-page'
import { MobileTabPages } from './components/mobile-tab-pages'
import { Notifications, SystemPrompts } from './components/notifications'
import { PlayerBar } from './components/player-bar'
import { PlaylistPanel } from './components/playlist-panel'
import QueuePage from './components/queue-page'
import RoomBrowser from './components/room-browser'
import { RoomCodeCard } from './components/room-code'
import RoomSettingsPage from './components/room-settings-page'
import SearchPage from './components/search-page'
import SettingsPage from './components/settings-page'
import { EmptyState, IconButton, Modal, Popover, TextButton } from './components/ui'
import { useStore } from './hooks/use-store'
import { authStore } from './stores/auth-store'
import { chatStore } from './stores/chat-store'
import { notificationStore } from './stores/notification-store'
import { performanceStore } from './stores/performance-store'
import { playerStore } from './stores/player-store'
import { roomStore } from './stores/room-store'
import { searchStore } from './stores/search-store'
import { userSettingsStore } from './stores/user-settings-store'
import { websocketStore } from './stores/websocket-store'
import { css } from './styles'
import { brand, compact, font, foreground, motionDuration, muted, success, surface, windowSize } from './theme'
import { getRoomCode } from './utils/api'
import { applyEnvironment } from './utils/environment'
import { getLocation, reloadApp, shareRoom } from './utils/runtime'

type AppView = 'listen' | 'search' | 'queue' | 'chat' | 'history' | 'rooms' | 'settings' | 'room-settings'
type DetailPanelView = 'queue' | 'chat' | 'history'

const navigation: { view: AppView, label: string, icon: IconName }[] = [
  { view: 'listen', label: '正在聆听', icon: 'Headphones' },
  { view: 'history', label: '播放历史', icon: 'History' },
  { view: 'rooms', label: '发现房间', icon: 'House' },
]

const mobileNavigation: { view: MobileTabView, label: string, icon: IconName }[] = [
  { view: 'listen', label: '聆听', icon: 'House' },
  { view: 'search', label: '搜索', icon: 'Search' },
  { view: 'queue', label: '待播', icon: 'ListMusic' },
  { view: 'chat', label: '聊天', icon: 'MessageCircle' },
]

const isMobileTab = (value: AppView): value is MobileTabView => mobileNavigation.some(item => item.view === value)

function RightPanelShell(props: {
  target: () => DetailPanelView | null
  view: () => AppView
  onSelect: (view: DetailPanelView) => void
  onClose: () => void
  onSearch: () => void
}) {
  const panelWidth = () => (windowSize().width <= 1100 ? 420 : 480)
  const shellFadeMs = () => (performanceStore.state.level === 'low' ? 120 : motionDuration(240))
  const shellWidthMs = () => (performanceStore.state.level === 'low' ? 0 : motionDuration(240))

  const [mode, setMode] = createSignal<'playlist' | 'chat' | null>(null)
  const [activeTab, setActiveTab] = createSignal<'queue' | 'history'>('queue')
  const [widthOpen, setWidthOpen] = createSignal(false)
  const [visualOpen, setVisualOpen] = createSignal(false)
  const [closing, setClosing] = createSignal(false)
  const [contentOpacity, setContentOpacity] = createSignal(1)
  const [contentFadeMs, setContentFadeMs] = createSignal(0)
  const [contentEase, setContentEase] = createSignal<'ease-in' | 'ease-out'>('ease-out')

  let timer: ReturnType<typeof setTimeout> | undefined
  let raf = 0
  let generation = 0

  const clearPending = () => {
    generation++
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }

  const afterPaint = (fn: () => void) => {
    raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        raf = 0
        fn()
      })
    })
  }

  onCleanup(clearPending)

  createTrackedEffect(() => {
    const requested = props.target()
    const currentView = props.view()
    motionDuration(240)
    untrack(() => {
      clearPending()
      const desired = requested !== null && requested !== currentView ? requested : null
      const low = performanceStore.state.level === 'low'
      const shellMs = motionDuration(240)
      const fadeMs = low ? 120 : shellMs

      if (desired === null) {
        if (mode() === null) {
          setClosing(false)
          setWidthOpen(false)
          setVisualOpen(false)
          return
        }
        if (fadeMs === 0) {
          setMode(null)
          setClosing(false)
          setWidthOpen(false)
          setVisualOpen(false)
          setContentOpacity(1)
          return
        }
        setClosing(true)
        setVisualOpen(false)
        if (!low)
          setWidthOpen(false)
        const token = generation
        timer = setTimeout(() => {
          if (token !== generation)
            return
          timer = undefined
          setMode(null)
          setClosing(false)
          setWidthOpen(false)
          setContentOpacity(1)
          setContentFadeMs(0)
        }, fadeMs)
        return
      }

      const nextMode = desired === 'chat' ? 'chat' : 'playlist'
      const nextTab = desired === 'chat' ? undefined : desired
      setClosing(false)

      if (mode() === null) {
        if (nextTab)
          setActiveTab(nextTab)
        setContentOpacity(1)
        setContentFadeMs(0)
        setMode(nextMode)
        if (shellMs === 0) {
          setWidthOpen(true)
          setVisualOpen(true)
          return
        }
        setWidthOpen(low)
        setVisualOpen(false)
        afterPaint(() => {
          setWidthOpen(true)
          setVisualOpen(true)
        })
        return
      }

      if (shellMs === 0) {
        if (nextTab)
          setActiveTab(nextTab)
        setMode(nextMode)
        setContentOpacity(1)
        setContentFadeMs(0)
        setWidthOpen(true)
        setVisualOpen(true)
        return
      }

      if (mode() !== nextMode) {
        const total = motionDuration(220)
        const outMs = Math.max(1, Math.round(total * 0.3))
        setContentFadeMs(outMs)
        setContentEase('ease-in')
        setContentOpacity(0)
        const token = generation
        timer = setTimeout(() => {
          if (token !== generation)
            return
          timer = undefined
          if (nextTab)
            setActiveTab(nextTab)
          setMode(nextMode)
          setContentFadeMs(0)
          setContentEase('ease-out')
          setContentOpacity(0)
          afterPaint(() => {
            setContentFadeMs(Math.max(1, Math.round(total * 0.7)))
            setContentOpacity(1)
          })
        }, outMs)
        return
      }

      setContentFadeMs(motionDuration(160))
      setContentEase('ease-out')
      setContentOpacity(1)
      if (nextTab)
        setActiveTab(nextTab)
      if (!widthOpen() || !visualOpen()) {
        setWidthOpen(true)
        setVisualOpen(true)
      }
    })
  })

  return (
    <Show when={mode() !== null}>
      <div
        style={css({
          flexShrink: 0,
          minHeight: 0,
          alignSelf: 'stretch',
          display: 'flex',
          overflow: 'hidden',
          width: widthOpen() ? panelWidth() : 0,
          transitionProperty: 'width',
          transitionDuration: `${shellWidthMs()}ms`,
          transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pointerEvents: closing() ? 'none' : 'auto',
        })}
      >
        <aside
          aria-label="详情侧栏"
          style={css({
            width: panelWidth(),
            flexShrink: 0,
            minHeight: 0,
            alignSelf: 'stretch',
            display: 'flex',
            flexDirection: 'column',
            borderRadius: 12,
            overflow: 'hidden',
            backgroundColor: '#121212',
            opacity: visualOpen() ? 1 : 0,
            transform: `translateX(${visualOpen() ? 0 : 16}px)`,
            transitionProperty: 'opacity, transform',
            transitionDuration: `${shellFadeMs()}ms`,
            transitionTimingFunction: 'ease-out',
          })}
        >
          <div
            style={css({
              flex: 1,
              minHeight: 0,
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              opacity: contentOpacity(),
              transitionProperty: 'opacity',
              transitionDuration: `${contentFadeMs()}ms`,
              transitionTimingFunction: contentEase(),
            })}
          >
            <Show
              when={mode() === 'chat'}
              fallback={(
                <PlaylistPanel
                  active={activeTab()}
                  onSelect={props.onSelect}
                  onClose={props.onClose}
                  onSearch={props.onSearch}
                />
              )}
            >
              <ChatPanel onClose={props.onClose} />
            </Show>
          </div>
        </aside>
      </div>
    </Show>
  )
}

export function App() {
  const [viewHistory, setViewHistory] = createSignal<{ views: AppView[], index: number }>({ views: ['rooms'], index: 0 })
  const view = () => viewHistory().views[viewHistory().index]
  const [joined, setJoined] = createSignal(false)
  const roomName = useStore(roomStore, state => state.name)
  const [panel, setPanel] = createSignal<DetailPanelView | null>(null)
  const [helpOpen, setHelpOpen] = createSignal(false)
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [searchRequest, setSearchRequest] = createSignal<MusicSearchSelection>()
  const [searchQuery, setSearchQuery] = createSignal('')

  const changePanel = (next: (current: DetailPanelView | null) => DetailPanelView | null) => {
    setPanel(current => next(current))
  }

  const setView = (nextView: AppView) => {
    setSearchOpen(false)
    const previous = viewHistory()
    if (previous.views[previous.index] === nextView)
      return
    const views = [...previous.views.slice(0, previous.index + 1), nextView]
    setViewHistory({ views, index: views.length - 1 })
  }

  const stepView = (direction: -1 | 1) => {
    setSearchOpen(false)
    const previous = viewHistory()
    const nextIndex = Math.max(0, Math.min(previous.views.length - 1, previous.index + direction))
    if (nextIndex !== previous.index)
      setViewHistory({ ...previous, index: nextIndex })
  }

  const submitSearch = (selection: Omit<MusicSearchSelection, 'id'>) => {
    if (!selection.label)
      setSearchQuery(selection.keyword)
    setSearchRequest(previous => ({ ...selection, id: (previous?.id || 0) + 1 }))
    searchStore.clearSearchResults()
    setSearchOpen(false)
    setView('search')
  }

  const onQueue = () => {
    if (compact()) {
      setView('queue')
    }
    else if (view() === 'queue') {
      setView('listen')
      changePanel(current => current === 'queue' ? null : current)
    }
    else {
      changePanel(current => current === 'queue' ? null : 'queue')
    }
  }

  const onChat = () => {
    if (compact()) {
      setView('chat')
    }
    else if (view() === 'chat') {
      setView('listen')
      changePanel(current => current === 'chat' ? null : current)
    }
    else {
      changePanel(current => current === 'chat' ? null : 'chat')
    }
  }

  const join = async (room: RoomInfo) => {
    websocketStore.disconnect()
    playerStore.resetRoom()
    chatStore.reset()
    searchStore.clearSearchResults()
    roomStore.updateRoomInfo(room)
    try {
      await websocketStore.connectAndWait()
    }
    catch (error) {
      websocketStore.disconnect()
      throw error
    }
  }

  const enterRoom = () => {
    setJoined(true)
    setView('listen')
    changePanel(() => null)
  }

  const afterRoomDeleted = () => {
    websocketStore.disconnect()
    playerStore.resetRoom()
    chatStore.reset()
    searchStore.clearSearchResults()
    roomStore.resetRoomInfo()
    setJoined(false)
    changePanel(() => null)
    setView('rooms')
    notificationStore.success('房间已删除')
  }

  const [shareInvite, setShareInvite] = createSignal<RoomCodeDetails | null>(null)
  const [shareBusy, setShareBusy] = createSignal(false)
  const share = async () => {
    if (shareBusy())
      return
    setShareBusy(true)
    try {
      if (roomStore.state.visibility === 'private') {
        setShareInvite(await getRoomCode(roomStore.state.id))
      }
      else {
        const location = applyEnvironment(getLocation())
        location.pathname = '/'
        location.searchParams.set('houseId', roomStore.state.id)
        const result = await shareRoom(`加入我的音乐房间 - ${roomStore.state.name}`, location.href)
        if (result === 'copied')
          notificationStore.success('房间链接已复制')
      }
    }
    catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        notificationStore.error(error instanceof Error ? error.message : '无法分享房间')
    }
    finally {
      setShareBusy(false)
    }
  }

  return (
    <Errored
      fallback={(err) => {
        console.error('界面加载失败:', err())
        return (
          <div style={css({ flex: 1, display: 'flex', flexDirection: 'column', backgroundColor: '#121212' })}>
            <EmptyState title="界面加载失败" action={<TextButton title="重新加载" onPress={reloadApp} />}>
              {err() instanceof Error ? (err() as Error).message : String(err())}
            </EmptyState>
          </div>
        )
      }}
    >
      <AudioEngine />
      <div style={css({ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, paddingTop: 'env(safe-area-inset-top)', paddingBottom: compact() ? 0 : 'env(safe-area-inset-bottom)', backgroundColor: '#000000' })}>
        <div style={css({ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' })}>
          <header style={css({
            height: compact() ? 56 : 76,
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: compact() ? 8 : 20,
            paddingHorizontal: compact() ? 12 : 24,
            backgroundColor: '#000000',
            zIndex: 30,
          })}
          >
            <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: compact() ? 0 : 4, width: compact() ? 88 : undefined, flexShrink: 0 })}>
              <HeaderMenu view={view()} joined={joined()} onNavigate={setView} onShare={share} onHelp={() => setHelpOpen(true)} />
              <IconButton icon="ChevronLeft" label="后退" disabled={viewHistory().index === 0} onPress={() => stepView(-1)} />
              <Show when={!compact()}>
                <IconButton icon="ChevronRight" label="前进" disabled={viewHistory().index === viewHistory().views.length - 1} onPress={() => stepView(1)} />
              </Show>
            </div>
            <Show when={!compact()}>
              <div style={css({ flex: 1, maxWidth: 680, minWidth: 0, margin: '0 auto', display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 12 })}>
                <IconButton
                  icon="House"
                  label={joined() ? '返回聆听' : '发现房间'}
                  selected={view() === (joined() ? 'listen' : 'rooms')}
                  color={view() === (joined() ? 'listen' : 'rooms') ? brand : muted}
                  onPress={() => setView(joined() ? 'listen' : 'rooms')}
                  style={{ width: 44, height: 44, borderRadius: 999, backgroundColor: surface }}
                />
                <HeaderSearch
                  query={searchQuery()}
                  onQueryChange={value => setSearchQuery(value)}
                  initialSearch={searchRequest()}
                  open={searchOpen()}
                  onOpenChange={value => setSearchOpen(value)}
                  onSearch={submitSearch}
                />
              </div>
            </Show>
            <Show when={compact()}>
              <div style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'center' })}>
                <span class="truncate" style={css(font(), { maxWidth: '100%', color: foreground, fontWeight: '600', textAlign: 'center' })}>{joined() ? roomName() || '壁画听歌房' : '壁画听歌房'}</span>
                <ConnectionStatus joined={joined()} />
              </div>
            </Show>
            <div style={css({ width: compact() ? 88 : undefined, flexShrink: 0, display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 })}>
              <Show when={!compact()}>
                <ConnectionStatus joined={joined()} />
              </Show>
              <UserProfile onSettings={() => setView('settings')} />
            </div>
          </header>
          <main style={css({ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row', gap: compact() ? 0 : 8, padding: compact() ? 0 : 8, backgroundColor: '#000000' })}>
            <div class="animate-fade-in" style={css({ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderRadius: compact() ? 0 : 12, overflow: 'hidden', backgroundColor: '#121212' })}>
              <Show when={view() === 'rooms'}>
                <PageScroll><RoomBrowser onJoin={join} joined={joined()} onJoined={enterRoom} /></PageScroll>
              </Show>
              <Show when={view() !== 'rooms' && view() !== 'settings' && !joined()}>
                <EmptyState icon="Headphones" title="先找一个听歌房" action={<TextButton title="发现房间" onPress={() => setView('rooms')} />}>加入一个房间，开始同步听歌、点歌与聊天。</EmptyState>
              </Show>
              <Show when={compact() && joined() && isMobileTab(view())}>
                <MobileTabPages active={view() as MobileTabView} onSearch={() => setView('search')} initialQuery={searchQuery()} initialSearch={searchRequest()} onSubmitSearch={submitSearch} />
              </Show>
              <Show when={!compact() && joined() && view() === 'listen'}>
                <ListenPage />
              </Show>
              <Show when={!compact() && joined() && view() === 'search'}>
                <PageScroll><SearchPage initialQuery={searchQuery()} initialSearch={searchRequest()} onSearch={submitSearch} /></PageScroll>
              </Show>
              <Show when={!compact() && joined() && view() === 'queue'}>
                <QueuePage onSearch={() => setView('search')} />
              </Show>
              <Show when={!compact() && joined() && view() === 'chat'}>
                <ChatPanel />
              </Show>
              <Show when={joined() && view() === 'history'}>
                <HistoryPage />
              </Show>
              <Show when={view() === 'settings'}>
                <SettingsPage />
              </Show>
              <Show when={joined() && view() === 'room-settings'}>
                <RoomSettingsPage onDeleted={afterRoomDeleted} />
              </Show>
            </div>
            <Show when={joined() && !compact()}>
              <RightPanelShell
                target={() => panel()}
                view={() => view()}
                onSelect={next => changePanel(() => next)}
                onClose={() => changePanel(() => null)}
                onSearch={() => setView('search')}
              />
            </Show>
          </main>
        </div>
        <PlayerBar
          onLyrics={() => setView('listen')}
          onQueue={onQueue}
          onChat={onChat}
          canOpenPanels={joined()}
          chatOpen={joined() && (view() === 'chat' || panel() === 'chat')}
          queueOpen={joined() && (view() === 'queue' || panel() === 'queue')}
        />
        <Show when={compact()}>
          <nav aria-label="底部导航" style={css({ flexShrink: 0, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 'calc(env(safe-area-inset-bottom) + 6px)', backgroundColor: '#000000' })}>
            <For each={mobileNavigation}>
              {item => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={(view() === item.view || (item.view === 'listen' && view() === 'rooms')) ? 'true' : 'false'}
                  aria-label={item.label}
                  onClick={() => setView(item.view === 'listen' && !joined() ? 'rooms' : item.view)}
                  style={css({ minHeight: 54, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: 8, background: 'transparent' })}
                >
                  <Icon name={item.icon} size={24} color={view() === item.view || (item.view === 'listen' && view() === 'rooms') ? foreground : muted} />
                  <span style={css(font(-3), { fontWeight: view() === item.view ? '600' : '400', color: view() === item.view || (item.view === 'listen' && view() === 'rooms') ? foreground : muted })}>{item.label}</span>
                </button>
              )}
            </For>
          </nav>
        </Show>
      </div>
      <Show when={shareInvite()}>
        {invite => (
          <Modal title="邀请朋友" onClose={() => setShareInvite(null)}>
            <RoomCodeCard invite={invite()} roomName={roomStore.state.name} />
          </Modal>
        )}
      </Show>
      <Show when={helpOpen()}>
        <Modal title="壁画听歌房" onClose={() => setHelpOpen(false)}>
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 16 })}>
            <div style={css(font(4), { color: foreground, fontWeight: '600' })}>和朋友一起听同一首歌</div>
            <div style={css(font(), { color: muted, lineHeight: '26px' })}>创建或加入房间后，可以同步播放、搜索点歌、投票切歌，并在房间里聊天。</div>
            <div style={css(font(-1), { color: muted })}>Solid 2 · Web</div>
          </div>
        </Modal>
      </Show>
      <SystemPrompts enabled={joined() && view() !== 'rooms'} />
      <Notifications />
    </Errored>
  )
}

function HeaderMenu(props: {
  view: AppView
  joined: boolean
  onNavigate: (view: AppView) => void
  onShare: () => void
  onHelp: () => void
}) {
  const [open, setOpen] = createSignal(false)
  let anchor: HTMLDivElement | undefined
  return (
    <div ref={(el) => { anchor = el }} style={css({ display: 'flex', flexShrink: 0 })}>
      <IconButton icon="MoreHorizontal" label="更多功能" selected={open()} onPress={() => setOpen(v => !v)} />
      <Show when={open()}>
        <Popover anchor={() => anchor} placement="bottom" align="start" offset={12} onClose={() => setOpen(false)} style={{ width: 200, padding: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <For each={navigation}>
            {item => (
              <MenuItem
                icon={item.icon}
                label={item.label}
                selected={props.view === item.view}
                onPress={() => {
                  props.onNavigate(item.view)
                  setOpen(false)
                }}
              />
            )}
          </For>
          <Show when={props.joined}>
            <MenuItem
              icon="Settings"
              label="房间设置"
              selected={props.view === 'room-settings'}
              onPress={() => {
                props.onNavigate('room-settings')
                setOpen(false)
              }}
            />
          </Show>
          <MenuItem
            icon="Settings"
            label="设置"
            selected={props.view === 'settings'}
            onPress={() => {
              props.onNavigate('settings')
              setOpen(false)
            }}
          />
          <MenuItem
            icon="Share2"
            label="分享房间"
            disabled={!props.joined}
            onPress={() => {
              props.onShare()
              setOpen(false)
            }}
          />
          <MenuItem
            icon="HelpCircle"
            label="帮助"
            onPress={() => {
              props.onHelp()
              setOpen(false)
            }}
          />
        </Popover>
      </Show>
    </div>
  )
}

function MenuItem(props: { icon: IconName, label: string, selected?: boolean, disabled?: boolean, onPress: () => void }) {
  const [hover, setHover] = createSignal(false)
  return (
    <button
      type="button"
      role="menuitem"
      aria-label={props.label}
      disabled={props.disabled}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => props.onPress()}
      style={css({
        minHeight: 44,
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: '10px 12px',
        borderRadius: 8,
        backgroundColor: props.selected || hover() ? '#3b3b3e' : 'transparent',
        opacity: props.disabled ? 0.45 : 1,
        textAlign: 'left',
        width: '100%',
      })}
    >
      <Icon name={props.icon} color={brand} />
      <span style={css(font(), { color: foreground })}>{props.label}</span>
    </button>
  )
}

function UserProfile(props: { onSettings: () => void }) {
  const name = useStore(userSettingsStore, state => state.userName)
  const account = useStore(authStore, state => state.account)
  const [open, setOpen] = createSignal(false)
  const [accountOpen, setAccountOpen] = createSignal(false)
  const [loggingOut, setLoggingOut] = createSignal(false)
  let anchor: HTMLDivElement | undefined

  const logout = async () => {
    if (loggingOut())
      return
    setLoggingOut(true)
    try {
      await authStore.logout()
      setOpen(false)
    }
    catch (reason) {
      notificationStore.error(reason instanceof Error ? reason.message : '退出登录失败，请重试')
    }
    finally {
      setLoggingOut(false)
    }
  }

  return (
    <div ref={(el) => { anchor = el }} style={css({ display: 'flex', flexShrink: 0 })}>
      <button
        type="button"
        aria-label={account() ? '账号与设置' : '登录或创建账号'}
        aria-expanded={open() ? 'true' : 'false'}
        onClick={() => setOpen(v => !v)}
        style={css({ width: 34, height: 34, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: open() ? '#3b3b3e' : '#203320' })}
      >
        <span style={css(font(4), { color: brand })}>{(account()?.name || name() || '听').slice(0, 1)}</span>
      </button>
      <Show when={open()}>
        <Popover anchor={() => anchor} placement="bottom" align="end" offset={12} onClose={() => setOpen(false)} style={{ width: 248, padding: 6 }}>
          <Show
            when={account()}
            fallback={(
              <div style={css({ display: 'flex', flexDirection: 'column', gap: 4 })}>
                <MenuItem
                  icon="LogIn"
                  label="登录 / 创建账号"
                  onPress={() => {
                    setOpen(false)
                    setAccountOpen(true)
                  }}
                />
                <MenuItem
                  icon="Settings"
                  label="设置"
                  onPress={() => {
                    setOpen(false)
                    props.onSettings()
                  }}
                />
              </div>
            )}
          >
            {acc => (
              <div style={css({ display: 'flex', flexDirection: 'column', gap: 4 })}>
                <div style={css({ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 12px 12px', marginBottom: 2, borderBottom: `1px solid ${'#333337'}` })}>
                  <span class="truncate" style={css(font(), { color: foreground, fontWeight: '600' })}>{acc().name}</span>
                  <span class="truncate" style={css(font(-2), { color: muted })}>{acc().email}</span>
                </div>
                <MenuItem
                  icon="Settings"
                  label="个人设置"
                  onPress={() => {
                    setOpen(false)
                    props.onSettings()
                  }}
                />
                <MenuItem icon="LogOut" label={loggingOut() ? '正在退出…' : '退出登录'} disabled={loggingOut()} onPress={() => void logout()} />
              </div>
            )}
          </Show>
        </Popover>
      </Show>
      <AccountDialog open={accountOpen()} onClose={() => setAccountOpen(false)} />
    </div>
  )
}

function ConnectionStatus(props: { joined: boolean }) {
  const status = useStore(websocketStore, state => state.connectionStatus)
  const connected = () => status() === 'connected'
  return (
    <button
      type="button"
      aria-label="房间连接状态"
      onClick={props.joined && !connected() ? () => websocketStore.reconnect() : undefined}
      style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 4, padding: '4px 6px', borderRadius: 4, background: 'transparent' })}
    >
      <Icon name={connected() ? 'Wifi' : 'WifiOff'} size={12} color={connected() ? success : muted} />
      <span style={css(font(-4), { color: connected() ? success : muted })}>
        {!props.joined ? '未加入' : connected() ? '同步在线' : status() === 'connecting' ? '连接中' : '重连中'}
      </span>
    </button>
  )
}

function PageScroll(props: { children: JSX.Element }) {
  return (
    <div class="scroll-y" style={css({ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' })}>
      {props.children}
    </div>
  )
}
