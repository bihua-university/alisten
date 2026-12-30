import { createSignal, createTrackedEffect, For, onCleanup, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { chatStore } from '@/stores/chat-store'
import { userSettingsStore } from '@/stores/user-settings-store'
import { websocketStore } from '@/stores/websocket-store'
import { css } from '@/styles'
import { accent, border, brand, compact, font, foreground, input, inputBorder, muted, surface } from '@/theme'
import { Artwork, EmptyState, IconButton, Input, Popover } from './ui'

export function ChatPanel(props: { onClose?: () => void }) {
  const messages = useStore(chatStore, state => state.chatMessages)
  const users = useStore(chatStore, state => state.onlineUsers)
  const userName = useStore(userSettingsStore, state => state.userName)
  const connected = useStore(websocketStore, state => state.connectionStatus === 'connected')
  const [draft, setDraft] = createSignal('')
  const [showUsers, setShowUsers] = createSignal(false)
  const [visibleCount, setVisibleCount] = createSignal(80)
  const [readCount, setReadCount] = createSignal(messages().length)
  const [atBottom, setAtBottom] = createSignal(true)
  let pinned = true
  let list: HTMLDivElement | undefined
  let membersAnchor: HTMLDivElement | undefined
  const frame = 0
  const first = () => Math.max(0, messages().length - visibleCount())

  onCleanup(() => cancelAnimationFrame(frame))

  const scrollToLatest = () => {
    if (list)
      list.scrollTo({ top: list.scrollHeight, behavior: 'instant' })
    pinned = true
    setReadCount(messages().length)
    setAtBottom(true)
  }

  createTrackedEffect(() => {
    const count = messages().length
    if (!pinned)
      return
    const raf = requestAnimationFrame(() => {
      if (list)
        list.scrollTop = list.scrollHeight
      setReadCount(count)
    })
    return () => cancelAnimationFrame(raf)
  })

  const send = () => {
    if (connected() && websocketStore.sendChatMessage(draft()))
      setDraft('')
  }

  return (
    <div aria-label="房间聊天" style={css({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0 })}>
      <div style={css({ minHeight: 64, flexShrink: 0, display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: border })}>
        <span style={css(font(4), { color: foreground, fontWeight: '600' })}>房间聊天</span>
        <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 })}>
          <div ref={(el) => { membersAnchor = el }} style={css({ position: 'relative', display: 'flex' })}>
            <button
              type="button"
              aria-label={`在线成员，${users().length} 人`}
              aria-expanded={showUsers() ? 'true' : 'false'}
              onClick={() => setShowUsers(value => !value)}
              style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, minHeight: 36, border: 0, borderRadius: 8, background: 'transparent', cursor: 'pointer' })}
            >
              <span style={css(font(-2), { color: showUsers() ? brand : muted })}>{`${users().length} 人`}</span>
            </button>
            <Show when={showUsers()}>
              <Popover
                anchor={() => membersAnchor}
                placement="bottom"
                align="end"
                offset={10}
                onClose={() => setShowUsers(false)}
                style={{ width: `min(272px, calc(100vw - 32px))`, padding: 8 }}
              >
                <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingTop: 6, paddingBottom: 10 })}>
                  <span style={css(font(-2), { color: foreground, fontWeight: '600' })}>在线成员</span>
                  <span style={css(font(-4), { color: muted })}>{`${users().length} 人`}</span>
                </div>
                <div class="scroll-y" style={css({ maxHeight: 280, display: 'flex', flexDirection: 'column', gap: 2 })}>
                  <For each={users()}>
                    {user => (
                      <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8 })}>
                        <Artwork src={user.avatar} title={user.name} size={28} radius={14} />
                        <span class="truncate" style={css(font(-2), { color: foreground, flex: 1, minWidth: 0 })}>{user.name}</span>
                      </div>
                    )}
                  </For>
                  <Show when={!users().length}>
                    <span style={css(font(-2), { color: muted, padding: 8 })}>连接后显示在线成员</span>
                  </Show>
                </div>
              </Popover>
            </Show>
          </div>
          <Show when={props.onClose}>
            <IconButton icon="X" label="关闭侧栏" onPress={() => props.onClose?.()} />
          </Show>
        </div>
      </div>
      <div
        ref={(el) => { list = el }}
        onScroll={(e) => {
          const el = e.currentTarget
          const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 60
          pinned = nearBottom
          setAtBottom(nearBottom)
          if (nearBottom)
            setReadCount(messages().length)
        }}
        class="scroll-y"
        style={css({ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 20, padding: compact() ? 12 : 20 })}
      >
        <Show when={first() > 0}>
          <TextButtonLike label="查看更早的消息" onPress={() => setVisibleCount(value => value + 80)} />
        </Show>
        <Show when={!messages().length}>
          <EmptyState icon="MessageCircle" title="好音乐，一起分享">打个招呼，或分享这首歌带给你的心情。</EmptyState>
        </Show>
        <For each={messages().slice(first())}>
          {message => (
            <div style={css({ display: 'flex', flexDirection: 'row', gap: 12, flexShrink: 0 })}>
              <Artwork src={message.user.avatar} title={message.user.name} size={32} radius={16} />
              <div style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' })}>
                <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 })}>
                  <span class="truncate" style={css(font(-4), { color: muted, minWidth: 0, flexShrink: 1 })}>{message.user.name}</span>
                  <span style={css(font(-4), { color: muted, flexShrink: 0, fontVariant: 'tabular-nums' })}>{new Date(message.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <div style={css({ alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: message.user.name === (userName() || '匿名用户') ? accent : surface })}>
                  <p style={css(font(), { color: foreground, lineHeight: '1.65', margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' })}>{message.content}</p>
                </div>
              </div>
            </div>
          )}
        </For>
      </div>
      <Show when={!atBottom() && messages().length > readCount()}>
        <button
          type="button"
          aria-label="查看新消息"
          onClick={scrollToLatest}
          style={css({ alignSelf: 'center', flexShrink: 0, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 6, border: 0, borderRadius: 8, backgroundColor: brand, cursor: 'pointer' })}
        >
          <span style={css(font(-2), { color: '#122412' })}>查看新消息</span>
        </button>
      </Show>
      <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0, marginHorizontal: compact() ? 12 : 20, marginBottom: compact() ? 12 : 20, padding: 6, borderWidth: 1, borderColor: inputBorder, borderRadius: 12, backgroundColor: input })}>
        <Input
          accessibilityLabel="聊天消息"
          placeholder={connected() ? '聊聊这首歌…' : '连接房间后开始聊天'}
          value={draft()}
          onChange={({ value }) => setDraft(value)}
          onSubmit={send}
          returnKeyType="send"
          submitBehavior="submit"
          maxLength={500}
          disabled={!connected()}
          style={{ flex: 1, minWidth: 0, padding: 8, color: foreground, fontSize: compact() ? `max(16px, ${font().fontSize})` : font().fontSize }}
        />
        <IconButton icon="Send" label="发送消息" color={brand} disabled={!connected() || !draft().trim()} onPress={send} />
      </div>
    </div>
  )
}

function TextButtonLike(props: { label: string, onPress: () => void }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      onClick={() => props.onPress()}
      style={css({ alignSelf: 'center', padding: 8, border: 0, borderRadius: 8, background: 'transparent', cursor: 'pointer' })}
    >
      <span style={css(font(-2), { color: brand })}>{props.label}</span>
    </button>
  )
}
