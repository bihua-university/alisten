import type { IconName } from './icon'
import { createSignal, createTrackedEffect, For, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { notificationStore } from '@/stores/notification-store'
import { playerStore } from '@/stores/player-store'
import { css } from '@/styles'
import { border, brand, compact, font, foreground, motionDuration, muted, success, warning } from '@/theme'
import { Icon } from './icon'
import { IconButton, Modal, TextButton } from './ui'

const notificationIcons: Record<string, IconName> = {
  success: 'CheckCircle2',
  error: 'AlertCircle',
  warning: 'AlertTriangle',
  info: 'Info',
}

export function Notifications() {
  const notifications = useStore(notificationStore, state => state.notifications)
  const mobile = compact
  return (
    <div
      aria-live="polite"
      style={css({
        position: 'fixed',
        top: `calc(env(safe-area-inset-top, 0px) + ${mobile() ? 76 : 88}px)`,
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'min(420px, calc(100vw - 32px))',
        maxHeight: `calc(100dvh - ${mobile() ? 180 : 160}px)`,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        pointerEvents: 'none',
        zIndex: 1000,
      })}
    >
      <For each={notifications().filter(item => item.show)}>
        {item => (
          <div
            role={item.type === 'error' ? 'alert' : 'status'}
            aria-label={item.message}
            class="animate-fade-in"
            style={css({
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              flexShrink: 0,
              paddingHorizontal: 16,
              paddingVertical: 12,
              borderWidth: 1,
              borderColor: border,
              borderRadius: 16,
              backgroundColor: '#303034',
              boxShadow: '0 8px 24px rgba(0,0,0,0.24)',
              pointerEvents: 'auto',
              transition: `opacity ${motionDuration(150)}ms ease`,
            })}
          >
            <Icon name={notificationIcons[item.type || 'info'] ?? 'Info'} color={item.type === 'error' ? '#ff929a' : item.type === 'success' ? success : item.type === 'warning' ? warning : brand} />
            <span style={css(font(), { color: foreground, flex: 1, minWidth: 0, overflowWrap: 'anywhere' })}>{item.message}</span>
            <IconButton icon="X" label="关闭通知" onPress={() => notificationStore.hide(item.id)} />
          </div>
        )}
      </For>
    </div>
  )
}

export function SystemPrompts(props: { enabled: boolean }) {
  const manual = useStore(playerStore, state => state.needManualStartPlay)
  const [dismissed, setDismissed] = createSignal(false)
  const close = () => setDismissed(true)
  createTrackedEffect(() => {
    if (!manual())
      setDismissed(false)
  })
  return (
    <Show when={props.enabled && manual() && !dismissed()}>
      <Modal title="音乐已就绪" onClose={close}>
        <div style={css({ display: 'flex', flexDirection: 'column', gap: 24 })}>
          <span style={css(font(), { color: muted })}>浏览器需要你点击一次，才能开始播放音乐。</span>
          <div style={css({ display: 'flex', flexDirection: 'row', justifyContent: 'flex-end', gap: 12 })}>
            <TextButton title="稍后播放" variant="secondary" onPress={close} />
            <TextButton
              title="开始播放"
              onPress={() => void playerStore.onCanPlay()}
            />
          </div>
        </div>
      </Modal>
    </Show>
  )
}
