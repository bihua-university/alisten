import type { JSX } from 'nsh'
import type { PlayMode } from '@/types'
import { Scroll, signal, Text, View, windowSize } from 'nsh'
import { useStore } from '@/hooks/use-store'
import { roomStore } from '@/stores/room-store'
import { userSettingsStore } from '@/stores/user-settings-store'
import { websocketStore } from '@/stores/websocket-store'
import { compact, content, font, palette } from '@/theme'
import { deleteRoom } from '@/utils/api'
import { RoomCodeSettings } from './room-code-settings'
import { SelectField } from './select-field'
import { Modal, TextButton } from './ui'

export default function RoomSettingsPage(props: { onDeleted: () => void }) {
  const room = useStore(roomStore, state => state)
  const mode = useStore(userSettingsStore, state => state.playMode)
  const connected = useStore(websocketStore, state => state.connectionStatus === 'connected')
  const changing = signal(false)
  const confirmOpen = signal(false)
  const deleting = signal(false)
  const error = signal('')
  const contentWidth = signal(windowSize().width)
  const narrow = () => contentWidth() <= 640
  const colors = palette()

  const changeMode = async (next: PlayMode) => {
    if (changing() || next === mode())
      return
    changing.set(true)
    try {
      await userSettingsStore.setPlayMode(next)
    } finally {
      changing.set(false)
    }
  }
  const remove = async () => {
    if (deleting())
      return
    deleting.set(true)
    error.set('')
    try {
      await deleteRoom(room().id)
      confirmOpen.set(false)
      props.onDeleted()
    } catch (reason) {
      error.set(reason instanceof Error ? reason.message : '删除房间失败，请重试')
    } finally {
      deleting.set(false)
    }
  }

  return (
    <View accessibilityLabel="房间设置" style={{ flex: 1, minHeight: 0, backgroundColor: content }}>
      <View style={{ gap: 4, paddingHorizontal: narrow() ? 20 : 40, paddingTop: narrow() ? 20 : 28, paddingBottom: narrow() ? 16 : 20 }}>
        <Text style={[font(14), { color: colors.foreground, fontWeight: '600' }]}>房间设置</Text>
        <Text style={[font(-1), { color: colors.muted, numberOfLines: 1 }]}>{room().name}</Text>
      </View>
      <Scroll
        onLayout={({ bounds }) => contentWidth.set(bounds.size.width)}
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{ paddingHorizontal: narrow() ? 16 : 40, paddingTop: 16, paddingBottom: 48, gap: narrow() ? 28 : 40 }}
      >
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
        <RoomCodeSettings narrow={narrow()} />
        <If when={room().role === 'owner' && !room().ultimate}>
          <RoomSection title="危险操作">
            <RoomSettingRow title="删除房间" description="删除后所有成员将退出，房间数据无法恢复。" narrow={narrow()}>
              <TextButton
                title="删除房间"
                variant="destructive"
                onPress={() => {
                  error.set('')
                  confirmOpen.set(true)
                }}
              />
            </RoomSettingRow>
          </RoomSection>
        </If>
      </Scroll>
      <If when={confirmOpen()}>
        <Modal
          title="删除房间"
          onClose={() => {
            if (!deleting())
              confirmOpen.set(false)
          }}
          footer={(
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TextButton title="取消" variant="secondary" disabled={deleting()} onPress={() => confirmOpen.set(false)} style={{ flex: 1 }} />
              <TextButton title={deleting() ? '正在删除…' : '确认删除'} variant="destructive" disabled={deleting()} onPress={() => void remove()} style={{ flex: 1 }} />
            </View>
          )}
        >
          <View style={{ gap: 12 }}>
            <Text style={[font(), { color: colors.foreground }]}>{`确定删除“${room().name}”吗？此操作无法撤销。`}</Text>
            <Text style={[font(-1), { color: colors.destructive, minHeight: 20 }]}>{error() || ' '}</Text>
          </View>
        </Modal>
      </If>
    </View>
  )
}

function RoomSection(props: { title: string, children: JSX.Element }) {
  const colors = palette()
  return (
    <View style={{ maxWidth: 1040, width: '100%', marginHorizontal: 'auto' }}>
      <Text style={[font(4), { color: colors.foreground, fontWeight: '600', marginBottom: 16 }]}>{props.title}</Text>
      <View style={{ paddingHorizontal: compact() ? 16 : 20, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.group }}>
        {props.children}
      </View>
    </View>
  )
}

function RoomSettingRow(props: { title: string, description: string, children: JSX.Element, narrow?: boolean }) {
  const colors = palette()
  return (
    <View style={{ flexDirection: props.narrow ? 'column' : 'row', alignItems: props.narrow ? 'stretch' : 'center', gap: props.narrow ? 12 : 24, minHeight: 86, paddingVertical: 18 }}>
      <View style={{ flex: props.narrow ? undefined : 1, minWidth: 0, gap: 4 }}>
        <Text style={[font(), { color: colors.foreground, fontWeight: '600' }]}>{props.title}</Text>
        <Text style={[font(-1), { color: colors.muted }]}>{props.description}</Text>
      </View>
      <View style={{ width: props.narrow ? '100%' : 176, maxWidth: '100%', minWidth: 0, flexShrink: 0, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' }}>
        {props.children}
      </View>
    </View>
  )
}
