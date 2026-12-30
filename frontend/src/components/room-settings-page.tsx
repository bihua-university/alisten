import type { JSX } from '@solidjs/web'
import type { PlayMode } from '@/types'
import { createSignal, onCleanup, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { notificationStore } from '@/stores/notification-store'
import { roomStore } from '@/stores/room-store'
import { userSettingsStore } from '@/stores/user-settings-store'
import { websocketStore } from '@/stores/websocket-store'
import { css } from '@/styles'
import { compact, content, font, palette, windowSize } from '@/theme'
import { deleteRoom, updateRoomPassword } from '@/utils/api'
import { RoomCodeSettings } from './room-code-settings'
import { SelectField } from './select-field'
import { Input, Modal, TextButton } from './ui'

export default function RoomSettingsPage(props: { onDeleted: () => void }) {
  const room = useStore(roomStore, state => state)
  const mode = useStore(userSettingsStore, state => state.playMode)
  const connected = useStore(websocketStore, state => state.connectionStatus === 'connected')
  const [changing, setChanging] = createSignal(false)
  const [confirmOpen, setConfirmOpen] = createSignal(false)
  const [deleting, setDeleting] = createSignal(false)
  const [error, setError] = createSignal('')
  const [contentWidth, setContentWidth] = createSignal(windowSize().width)
  const narrow = () => contentWidth() <= 640
  const colors = palette()
  let observer: ResizeObserver | undefined
  onCleanup(() => observer?.disconnect())

  const changeMode = async (next: PlayMode) => {
    if (changing() || next === mode())
      return
    setChanging(true)
    try {
      await userSettingsStore.setPlayMode(next)
    }
    finally {
      setChanging(false)
    }
  }
  const remove = async () => {
    if (deleting())
      return
    setDeleting(true)
    setError('')
    try {
      await deleteRoom(room().id)
      setConfirmOpen(false)
      props.onDeleted()
    }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : '删除房间失败，请重试')
    }
    finally {
      setDeleting(false)
    }
  }

  return (
    <div aria-label="房间设置" style={css({ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, backgroundColor: content })}>
      <div style={css({ display: 'flex', flexDirection: 'column', gap: 4, paddingHorizontal: narrow() ? 20 : 40, paddingTop: narrow() ? 20 : 28, paddingBottom: narrow() ? 16 : 20 })}>
        <div style={css(font(14), { color: colors.foreground, fontWeight: '600' })}>房间设置</div>
        <div class="truncate" style={css(font(-1), { color: colors.muted, numberOfLines: 1 })}>{room().name}</div>
      </div>
      <div
        class="scroll-y"
        ref={(el) => {
          setContentWidth(el.getBoundingClientRect().width)
          observer = new ResizeObserver(() => setContentWidth(el.getBoundingClientRect().width))
          observer.observe(el)
        }}
        style={css({ flex: 1, minHeight: 0 })}
      >
        <div style={css({ display: 'flex', flexDirection: 'column', paddingHorizontal: narrow() ? 16 : 40, paddingTop: 16, paddingBottom: 48, gap: narrow() ? 28 : 40 })}>
          <RoomSection title="播放">
            <RoomSettingRow title="切歌模式" description={connected() ? '设置当前房间的歌曲播放顺序。' : '连接房间后可更改播放模式。'} narrow={narrow()}>
              <SelectField
                label="切歌模式"
                fullWidth
                value={mode()}
                disabled={!connected() || changing()}
                items={[{ value: 'sequential', title: '顺序播放' }, { value: 'random', title: '随机播放' }]}
                onChange={value => void changeMode(value as PlayMode)}
              />
            </RoomSettingRow>
          </RoomSection>
          <Show when={room().role === 'owner' || room().role === 'admin'}>
            <RoomSection title="房间密码">
              <RoomPasswordSettings narrow={narrow()} />
            </RoomSection>
          </Show>
          <RoomCodeSettings narrow={narrow()} />
          <Show when={room().role === 'owner' && !room().ultimate}>
            <RoomSection title="危险操作">
              <RoomSettingRow title="删除房间" description="删除后所有成员将退出，房间数据无法恢复。" narrow={narrow()}>
                <TextButton
                  title="删除房间"
                  variant="destructive"
                  onPress={() => {
                    setError('')
                    setConfirmOpen(true)
                  }}
                />
              </RoomSettingRow>
            </RoomSection>
          </Show>
        </div>
      </div>
      <Show when={confirmOpen()}>
        <Modal
          title="删除房间"
          onClose={() => {
            if (!deleting())
              setConfirmOpen(false)
          }}
          footer={(
            <div style={css({ display: 'flex', flexDirection: 'row', gap: 12 })}>
              <TextButton title="取消" variant="secondary" disabled={deleting()} onPress={() => setConfirmOpen(false)} style={css({ flex: 1 })} />
              <TextButton title={deleting() ? '正在删除…' : '确认删除'} variant="destructive" disabled={deleting()} onPress={() => void remove()} style={css({ flex: 1 })} />
            </div>
          )}
        >
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 12 })}>
            <div style={css(font(), { color: colors.foreground })}>{`确定删除“${room().name}”吗？此操作无法撤销。`}</div>
            <div style={css(font(-1), { color: colors.destructive, minHeight: 20 })}>{error() || ' '}</div>
          </div>
        </Modal>
      </Show>
    </div>
  )
}

function RoomPasswordSettings(props: { narrow?: boolean }) {
  const room = useStore(roomStore, state => state)
  const [value, setValue] = createSignal('')
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal('')
  const colors = palette()

  const save = async (next: string) => {
    if (saving())
      return
    setSaving(true)
    setError('')
    try {
      await updateRoomPassword(room().id, next)
      roomStore.updateRoomInfo({ hasPassword: next !== '', password: next })
      setValue('')
      notificationStore.success(next ? '房间密码已更新' : '房间密码已清除')
    }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存房间密码失败，请重试')
    }
    finally {
      setSaving(false)
    }
  }

  return (
    <div style={css({ display: 'flex', flexDirection: 'column', gap: 12, paddingVertical: 18 })}>
      <div style={css(font(-1), { color: colors.muted })}>{room().hasPassword ? '已设置房间密码，点歌和进房需要验证。' : '当前未设置房间密码。'}</div>
      <div style={css({ display: 'flex', flexDirection: props.narrow ? 'column' : 'row', gap: 12, alignItems: props.narrow ? 'stretch' : 'center' })}>
        <Input
          value={value()}
          onChange={({ value }) => {
            setValue(value)
            setError('')
          }}
          placeholder="输入新房间密码"
          maxLength={64}
          masked
          disabled={saving()}
          style={css({ flex: 1, minWidth: 0, padding: 10, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 8, backgroundColor: colors.input, color: colors.foreground, fontSize: compact() ? 16 : font().fontSize })}
        />
        <div style={css({ display: 'flex', flexDirection: 'row', gap: 8, flexShrink: 0 })}>
          <TextButton title={saving() ? '保存中…' : '保存密码'} disabled={saving() || !value()} onPress={() => void save(value())} />
          <Show when={room().hasPassword}>
            <TextButton title="清除密码" variant="secondary" disabled={saving()} onPress={() => void save('')} />
          </Show>
        </div>
      </div>
      <Show when={error()}>
        <span style={css(font(-1), { color: colors.destructive })}>{error()}</span>
      </Show>
    </div>
  )
}

function RoomSection(props: { title: string, children: JSX.Element }) {
  const colors = palette()
  return (
    <div style={css({ maxWidth: 1040, width: '100%', marginHorizontal: 'auto' })}>
      <div style={css(font(4), { color: colors.foreground, fontWeight: '600', marginBottom: 16 })}>{props.title}</div>
      <div style={css({ paddingHorizontal: compact() ? 16 : 20, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.group })}>
        {props.children}
      </div>
    </div>
  )
}

function RoomSettingRow(props: { title: string, description: string, children: JSX.Element, narrow?: boolean }) {
  const colors = palette()
  return (
    <div style={css({ display: 'flex', flexDirection: props.narrow ? 'column' : 'row', alignItems: props.narrow ? 'stretch' : 'center', gap: props.narrow ? 12 : 24, minHeight: 86, paddingVertical: 18 })}>
      <div style={css({ display: 'flex', flexDirection: 'column', flex: props.narrow ? undefined : 1, minWidth: 0, gap: 4 })}>
        <div style={css(font(), { color: colors.foreground, fontWeight: '600' })}>{props.title}</div>
        <div style={css(font(-1), { color: colors.muted })}>{props.description}</div>
      </div>
      <div style={css({ display: 'flex', flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', width: props.narrow ? '100%' : 176, maxWidth: '100%', minWidth: 0, flexShrink: 0 })}>
        {props.children}
      </div>
    </div>
  )
}
