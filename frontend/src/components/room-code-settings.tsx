import type { RoomCodeDetails } from '@/utils/api'
import { createSignal, createTrackedEffect, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { roomStore } from '@/stores/room-store'
import { css } from '@/styles'
import { destructive, font, foreground, muted } from '@/theme'
import { getRoomCode } from '@/utils/api'
import { RoomCodeCard } from './room-code'
import { TextButton } from './ui'

export function RoomCodeSettings(props: { narrow?: boolean }) {
  const room = useStore(roomStore, state => state)
  const [daily, setDaily] = createSignal<RoomCodeDetails | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal('')
  let requestActive = false
  const visible = () => room().visibility === 'private' && (room().role === 'owner' || room().role === 'admin')

  const load = async () => {
    if (!visible() || requestActive)
      return
    requestActive = true
    setLoading(true)
    try {
      setDaily(await getRoomCode(room().id))
      setError('')
    }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法获取房间码')
    }
    finally {
      requestActive = false
      setLoading(false)
    }
  }

  createTrackedEffect(() => {
    const show = visible()
    const id = room().id
    setDaily(null)
    if (show && id)
      void load()
  })

  return (
    <Show when={visible()}>
      <div style={css({ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', maxWidth: 1040, marginHorizontal: 'auto' })}>
        <div style={css({ display: 'flex', flexDirection: 'column', gap: 4 })}>
          <div style={css(font(4), { color: foreground, fontWeight: '600' })}>每日房间码</div>
          <div style={css(font(-1), { color: muted })}>根据房间密钥和日期生成，每天自动更换。好友可在大厅输入房间码，或通过邀请链接加入。</div>
        </div>
        <Show when={daily()}>
          {invite => <RoomCodeCard invite={invite()} roomName={room().name} narrow={props.narrow} variant="settings" />}
        </Show>
        <Show when={loading() && !daily()}>
          <span style={css(font(-1), { color: muted })}>正在获取今天的房间码…</span>
        </Show>
        <Show when={error()}>
          <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' })}>
            <span style={css(font(-1), { color: destructive })}>{error()}</span>
            <TextButton title="重新获取" variant="secondary" onPress={() => void load()} />
          </div>
        </Show>
      </div>
    </Show>
  )
}
