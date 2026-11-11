import type { RoomCodeDetails } from '@/utils/api'
import { effect, signal, Text, View } from 'nsh'
import { useStore } from '@/hooks/use-store'
import { roomStore } from '@/stores/room-store'
import { destructive, font, foreground, muted } from '@/theme'
import { getRoomCode } from '@/utils/api'
import { RoomCodeCard } from './room-code'
import { TextButton } from './ui'

export function RoomCodeSettings(props: { narrow?: boolean }) {
  const room = useStore(roomStore, state => state)
  const daily = signal<RoomCodeDetails | null>(null)
  const loading = signal(false)
  const error = signal('')
  let requestActive = false
  const visible = () => room().visibility === 'private' && (room().role === 'owner' || room().role === 'admin')

  const load = async () => {
    if (!visible() || requestActive)
      return
    requestActive = true
    loading.set(true)
    try {
      daily.set(await getRoomCode(room().id))
      error.set('')
    } catch (reason) {
      error.set(reason instanceof Error ? reason.message : '无法获取房间码')
    } finally {
      requestActive = false
      loading.set(false)
    }
  }

  effect(() => {
    daily.set(null)
    if (visible())
      void load()
  })

  return (
    <If when={visible()}>
      <View style={{ gap: 16, width: '100%', maxWidth: 1040, marginHorizontal: 'auto' }}>
        <View style={{ gap: 4 }}>
          <Text style={[font(4), { color: foreground, fontWeight: '600' }]}>每日房间码</Text>
          <Text style={[font(-1), { color: muted }]}>根据房间密钥和日期生成，每天自动更换。好友可在大厅输入房间码，或通过邀请链接加入。</Text>
        </View>
        <If when={daily()}>
          <RoomCodeCard invite={daily()!} roomName={room().name} narrow={props.narrow} variant="settings" />
        </If>
        <If when={loading() && !daily()}>
          <Text style={[font(-1), { color: muted }]}>正在获取今天的房间码…</Text>
        </If>
        <If when={error()}>
          <Text style={[font(-1), { color: destructive }]}>{error()}</Text>
          <TextButton title="重新获取" variant="secondary" onPress={() => void load()} />
        </If>
      </View>
    </If>
  )
}
