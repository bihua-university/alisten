import type { Signal } from 'nsh'
import type { RoomInfo } from '@/types'
import type { RoomCodePreview } from '@/utils/api'
import { cleanup, effect, platform, signal, Text, View } from 'nsh'
import { Input, Switch } from 'nsh/base'
import { useStore } from '@/hooks/use-store'
import { authStore } from '@/stores/auth-store'
import { notificationStore } from '@/stores/notification-store'
import { websocketStore } from '@/stores/websocket-store'
import { brand, card, compact, destructive, font, foreground, input, inputBorder, muted, subtle, surface, surfaceHover } from '@/theme'
import { acceptRoomCode, createRoom, getRoom, previewRoomCode, searchRooms } from '@/utils/api'
import { getLocation } from '@/utils/runtime'
import { AccountDialog } from './account-dialog'
import { Icon } from './icon'
import { normalizeRoomCode, ROOM_CODE_LENGTH, RoomCodeHint, RoomCodeInput } from './room-code'
import { EmptyState, Modal, TextButton } from './ui'

export default function RoomBrowser(props: {
  onJoin: (room: RoomInfo) => void | Promise<void>
  joined: boolean
  onJoined: () => void
}) {
  const query = signal('')
  const rooms = signal<RoomInfo[]>([])
  const loading = signal(true)
  const error = signal('')
  const selected = signal<RoomInfo | null>(null)
  const joinOpen = signal(false)
  const creating = signal(false)
  const accountOpen = signal(false)
  const codeEntryOpen = signal(false)
  const roomCode = signal('')
  const invitation = signal<RoomCodePreview | null>(null)
  const inviteToken = signal('')
  const inviteBusy = signal(false)
  const inviteError = signal('')
  const account = useStore(authStore, state => state.account)
  let autoSelected = props.joined

  const select = (room: RoomInfo) => {
    selected.set(room)
    joinOpen.set(true)
  }

  const lookup = async (value: string) => {
    const code = normalizeRoomCode(value)
    if (code.length !== ROOM_CODE_LENGTH) {
      inviteError.set('请输入完整的 6 位房间码')
      return
    }
    if (inviteBusy())
      return
    inviteBusy.set(true)
    inviteError.set('')
    roomCode.set(code)
    inviteToken.set(code)
    try {
      invitation.set(await previewRoomCode(code))
      codeEntryOpen.set(false)
    } catch (reason) {
      invitation.set(null)
      codeEntryOpen.set(true)
      inviteError.set(reason instanceof Error ? reason.message : '房间码无效或已过期')
    } finally {
      inviteBusy.set(false)
    }
  }

  effect(() => {
    const keyword = query()
    account()
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      loading.set(true)
      error.set('')
      try {
        await authStore.initialize()
        const data = await searchRooms(keyword.trim() || undefined, controller.signal)
        if (controller.signal.aborted)
          return
        rooms.set(data)
        if (!autoSelected && !inviteToken()) {
          autoSelected = true
          const id = getLocation().searchParams.get('houseId')
          const room = data.find(item => item.id === id)
          if (room)
            select(room)
        }
      } catch (reason) {
        if (!controller.signal.aborted)
          error.set(reason instanceof Error ? reason.message : '无法加载房间')
      } finally {
        if (!controller.signal.aborted)
          loading.set(false)
      }
    }, keyword ? 300 : 0)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  })

  const accept = async () => {
    const current = invitation()
    if (!current || inviteBusy())
      return
    if (!account()) {
      accountOpen.set(true)
      return
    }
    inviteBusy.set(true)
    inviteError.set('')
    try {
      const response = await acceptRoomCode(inviteToken())
      const room = await getRoom(response.houseId).catch(() => ({ id: response.houseId, name: current.name, description: current.desc, visibility: 'private' as const, population: 0, ultimate: false }))
      invitation.set(null)
      inviteToken.set('')
      roomCode.set('')
      await props.onJoin(room)
      props.onJoined()
    } catch (reason) {
      inviteError.set(reason instanceof Error ? reason.message : '加入房间失败，请重试')
    } finally {
      inviteBusy.set(false)
    }
  }

  const mobile = compact
  return (
    <View style={{ width: '100%', maxWidth: 1400, marginHorizontal: 'auto', paddingHorizontal: mobile() ? 16 : 24, paddingTop: mobile() ? 24 : 32, paddingBottom: mobile() ? 32 : 48 }}>
      <View style={{ marginBottom: 28, gap: 8 }}>
        <Text style={[font(-2), { color: brand }]}>同频</Text>
        <Text style={[font(14), { color: foreground, fontWeight: '600' }]}>好音乐，值得一起听。</Text>
        <Text style={[font(), { color: muted }]}>找到你的听歌房，与同频的人分享此刻。</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: mobile() ? 8 : 12, marginBottom: 20 }}>
        <View style={{ flex: 1, minWidth: 0, height: mobile() ? 44 : 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: mobile() ? 12 : 20, borderWidth: 1, borderColor: inputBorder, borderRadius: 999, backgroundColor: input }}>
          <Icon name="Search" size={18} />
          <Input accessibilityLabel="搜索房间" value={query()} onChange={({ value }) => query.set(value)} placeholder="搜索房间名称或介绍" returnKeyType="search" style={{ flex: 1, minWidth: 0, color: foreground, placeholderColor: subtle, fontSize: mobile() ? 16 : font().fontSize }} />
        </View>
        <If when={account()}>
          <TextButton
            title="加入房间"
            variant="secondary"
            onPress={() => {
              inviteError.set('')
              codeEntryOpen.set(true)
            }}
            style={{ borderRadius: 999, paddingHorizontal: mobile() ? 12 : 18, minHeight: mobile() ? 44 : 48 }}
          />
          <TextButton title="创建房间" onPress={() => creating.set(true)} style={{ borderRadius: 999, paddingHorizontal: mobile() ? 12 : 20, minHeight: mobile() ? 44 : 48 }} />
        </If>
      </View>
      <If when={!account()}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 24 }}>
          <Icon name="Info" size={16} color={muted} />
          <Text style={[font(-1), { color: muted }]}>未登录时仅显示公开房间，可在右上角登录后创建房间或通过房间码加入。</Text>
        </View>
      </If>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <Text style={[font(4), { color: foreground, fontWeight: '600' }]}>正在发生的音乐</Text>
        <Text style={[font(-2), { color: muted }]}>{loading() ? '正在寻找房间' : `${rooms().length} 个房间`}</Text>
      </View>
      <If when={!loading() && !error() && rooms().length > 0} else={loading() ? <RoomSkeleton /> : error() ? <EmptyState title="暂时无法获取房间" action={<TextButton title="重新加载" variant="secondary" onPress={() => query.update(value => `${value} `)} />}>请检查网络连接后重试。</EmptyState> : <EmptyState icon="Headphones" title={query() ? '没有找到这个房间' : account() ? '成为第一个开房的人' : '暂时没有公开房间'} action={account() ? <TextButton title="创建听歌房" variant="secondary" onPress={() => creating.set(true)} /> : undefined}>{query() ? '换个关键词，再找找看。' : account() ? '创建一个房间，邀请朋友一起听歌。' : '登录后可创建房间，或通过房间码加入私有房间。'}</EmptyState>}>
        <View style={{ display: 'grid', gridTemplateColumns: mobile() ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(235px, 1fr))', gap: mobile() ? 12 : 20, rowGap: mobile() ? 12 : 24 }}>
          <Each of={rooms()} key={room => room.id}>{room => <RoomCard room={room()} mobile={mobile()} onPress={() => select(room())} />}</Each>
        </View>
      </If>
      <If when={selected()}>
        <JoinRoom open={joinOpen()} room={selected()!} onClose={() => joinOpen.set(false)} onJoin={props.onJoin} onJoined={props.onJoined} />
      </If>
      <CreateRoom open={creating()} onClose={() => creating.set(false)} onJoin={props.onJoin} onJoined={props.onJoined} />
      <AccountDialog open={accountOpen()} onClose={() => accountOpen.set(false)} />
      <Modal
        open={codeEntryOpen()}
        title="通过房间码加入"
        onClose={() => {
          codeEntryOpen.set(false)
          inviteError.set('')
        }}
      >
        <View style={{ gap: 16 }}>
          <View style={{ gap: 8 }}>
            <Text style={[font(), { color: foreground, fontWeight: '500' }]}>房间码</Text>
            <Text style={[font(-1), { color: muted }]}>输入朋友分享的 6 位代码，找到私有听歌房。</Text>
            <RoomCodeInput
              value={roomCode()}
              disabled={inviteBusy()}
              autoFocus
              onChange={(value) => {
                roomCode.set(value)
                inviteError.set('')
              }}
              onSubmit={() => void lookup(roomCode())}
            />
          </View>
          <RoomCodeHint />
          <If when={inviteError()}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <Icon name="AlertCircle" size={16} color={destructive} />
              <Text style={[font(-1), { color: destructive }]}>{inviteError()}</Text>
            </View>
          </If>
          <TextButton title={inviteBusy() ? '正在验证…' : '查找房间'} disabled={inviteBusy()} onPress={() => void lookup(roomCode())} style={{ borderRadius: 999 }} />
        </View>
      </Modal>
      <Modal
        open={invitation() !== null}
        title="房间邀请"
        onClose={() => {
          invitation.set(null)
          inviteError.set('')
        }}
      >
        <View style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <View style={{ width: 64, height: 64, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: surface }}><Icon name="LockKeyhole" size={28} color={brand} /></View>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={[font(4), { color: foreground, fontWeight: '600' }]}>{invitation()?.name}</Text>
              <Text style={[font(-2), { color: muted, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', letterSpacing: 2 }]}>{inviteToken()}</Text>
            </View>
          </View>
          <Text style={[font(), { color: muted }]}>{invitation()?.desc || '邀请你加入一个私有听歌房。'}</Text>
          <Text style={[font(-1), { color: muted }]}>{account() ? `将以 ${account()!.name} 的身份加入` : '接受邀请前需要登录或创建账号。'}</Text>
          <If when={inviteError()}><Text style={[font(-1), { color: destructive }]}>{inviteError()}</Text></If>
          <TextButton title={inviteBusy() ? '正在加入…' : account() ? '接受邀请并进入' : '登录并接受邀请'} disabled={inviteBusy()} onPress={accept} style={{ borderRadius: 999 }} />
        </View>
      </Modal>
    </View>
  )
}

function RoomCard(props: { room: RoomInfo, mobile: boolean, onPress: () => void }) {
  const privateRoom = props.room.visibility === 'private'
  return (
    <View role="button" accessibilityLabel={`${privateRoom ? '私有 ' : '公开 '}${props.room.name} ${props.room.description || ''} ${props.room.population} 人正在听`} onPress={props.onPress} class="group cursor-pointer transition-colors duration-150" focusStyle={{ outlineWidth: 2, outlineColor: brand, outlineOffset: 3 }} hoverStyle={{ backgroundColor: surface }} style={{ minWidth: 0, gap: props.mobile ? 10 : 12, padding: props.mobile ? 10 : 12, borderRadius: 12, backgroundColor: card }}>
      <View style={{ width: '100%', aspectRatio: props.mobile ? 1 : 1.6, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: surface }}>
        <Icon name="Headphones" size={props.mobile ? 36 : 44} color={brand} />
        <View style={{ position: 'absolute', top: 8, left: 8, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: '#121212' }}>
          <Icon name={privateRoom ? 'LockKeyhole' : 'Users'} size={12} />
          <Text style={[font(-4), { color: muted }]}>{privateRoom ? '私有' : '公开'}</Text>
        </View>
        <View class={props.mobile ? '' : 'translate-y-2 opacity-0 transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus:opacity-100'} style={{ position: 'absolute', right: props.mobile ? 6 : 8, bottom: props.mobile ? 6 : 8, width: props.mobile ? 34 : 40, height: props.mobile ? 34 : 40, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: brand }}><Icon name="ArrowRight" size={20} color="#122412" /></View>
      </View>
      <View style={{ gap: 4, minWidth: 0 }}>
        <Text style={[font(), { color: foreground, fontWeight: '600', numberOfLines: 1 }]}>{props.room.name}</Text>
        <Text style={[font(-1), { color: muted, minHeight: (font(-1).fontSize ?? 13) * 3, numberOfLines: 2 }]}>{props.room.description || '来这里，听见好音乐。'}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="Users" size={14} />
          <Text style={[font(-2), { color: muted }]}>{`${props.room.population} 人正在听`}</Text>
        </View>
      </View>
    </View>
  )
}

function RoomSkeleton() {
  return (
    <View style={{ display: 'grid', gridTemplateColumns: compact() ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(235px, 1fr))', gap: 20 }}>
      <Each of={Array.from({ length: 8 }, (_, index) => index)}>
        {() => (
          <View style={{ gap: 12, padding: 12, borderRadius: 12, backgroundColor: card }}>
            <View style={{ width: '100%', aspectRatio: compact() ? 1 : 1.6, borderRadius: 8, backgroundColor: surfaceHover }} />
            <View style={{ height: 14, width: '70%', borderRadius: 8, backgroundColor: surfaceHover }} />
            <View style={{ height: 12, width: '45%', borderRadius: 4, backgroundColor: surface }} />
          </View>
        )}
      </Each>
    </View>
  )
}

function JoinRoom(props: { room: RoomInfo, open: boolean, onClose: () => void, onJoin: (room: RoomInfo) => void | Promise<void>, onJoined: () => void }) {
  const busy = signal(false)
  const error = signal('')
  let enterAfterClose = false
  let attempt = 0
  let disposed = false
  const finishJoin = () => {
    if (enterAfterClose && !disposed) {
      enterAfterClose = false
      props.onJoined()
    }
  }
  cleanup(() => {
    disposed = true
    attempt++
  })
  const close = () => {
    attempt++
    enterAfterClose = false
    if (busy())
      websocketStore.disconnect()
    busy.set(false)
    props.onClose()
  }
  const join = async () => {
    if (busy())
      return
    busy.set(true)
    const revision = ++attempt
    error.set('')
    try {
      await props.onJoin(props.room)
      if (disposed || revision !== attempt)
        return
      enterAfterClose = true
      props.onClose()
      if (platform.os === 'web')
        queueMicrotask(finishJoin)
    } catch (reason) {
      if (!disposed && revision === attempt)
        error.set(reason instanceof Error ? reason.message : '加入失败，请重试。')
    } finally {
      if (!disposed && revision === attempt)
        busy.set(false)
    }
  }
  return (
    <Modal
      open={props.open}
      title="加入听歌房"
      onClose={close}
      onClosed={finishJoin}
      footer={(
        <View style={{ gap: 16 }}>
          <If when={error()}><Text style={[font(-1), { color: destructive }]}>{error()}</Text></If>
          <TextButton title={busy() ? '正在加入…' : '加入房间'} disabled={busy()} onPress={join} style={{ borderRadius: 999 }} />
        </View>
      )}
    >
      <View style={{ gap: 16 }}>
        <View style={{ flexDirection: 'row', gap: 16, alignItems: 'center' }}>
          <View style={{ width: compact() ? 72 : 88, height: compact() ? 72 : 88, borderRadius: 12, backgroundColor: surface, alignItems: 'center', justifyContent: 'center' }}><Icon name="Headphones" size={36} color={brand} /></View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[font(4), { color: foreground, fontWeight: '600' }]}>{props.room.name}</Text>
            <Text style={[font(-1), { color: muted }]}>{props.room.description || '来这里，听见好音乐。'}</Text>
            <Text style={[font(-2), { color: muted }]}>{`${props.room.population} 人正在听 · ${props.room.visibility === 'private' ? '私有成员房间' : '公开房间'}`}</Text>
          </View>
        </View>
        <Text style={[font(-1), { color: muted }]}>加入后，与房间内的所有人同步播放、点歌和聊天。</Text>
      </View>
    </Modal>
  )
}

function CreateRoom(props: { open: boolean, onClose: () => void, onJoin: (room: RoomInfo) => void | Promise<void>, onJoined: () => void }) {
  const name = signal('')
  const desc = signal('')
  const privateRoom = signal(false)
  const busy = signal(false)
  const error = signal('')
  let enterAfterClose = false
  let disposed = false
  const finishJoin = () => {
    if (enterAfterClose && !disposed) {
      enterAfterClose = false
      props.onJoined()
    }
  }
  cleanup(() => {
    disposed = true
  })
  const submit = async () => {
    if (busy() || !name().trim())
      return
    busy.set(true)
    error.set('')
    try {
      const visibility = privateRoom() ? 'private' as const : 'public' as const
      const response = await createRoom({ name: name().trim(), desc: desc().trim(), visibility })
      if (disposed)
        return
      await props.onJoin({ id: response.houseId, name: name().trim(), description: desc().trim(), visibility, population: 1, ultimate: false, role: 'owner' })
      if (disposed)
        return
      notificationStore.success('房间已创建')
      enterAfterClose = true
      props.onClose()
      if (platform.os === 'web')
        queueMicrotask(finishJoin)
    } catch (reason) {
      if (!disposed)
        error.set(reason instanceof Error ? reason.message : '创建失败，请重试')
    } finally {
      busy.set(false)
    }
  }
  return (
    <Modal open={props.open} title="创建新房间" onClose={props.onClose} onClosed={finishJoin}>
      <View style={{ gap: 16 }}>
        <Field label="房间名称" value={name} placeholder="给这个房间起个名字" maxLength={50} autoFocus onSubmit={submit} />
        <Field label="房间描述" value={desc} placeholder="你想和大家听什么？" maxLength={200} multiline />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Switch checked={privateRoom()} onChange={({ checked }) => privateRoom.set(checked)} accessibilityLabel="创建私有房间" trackStyle={{ width: 40, height: 24, padding: 2, borderRadius: 999, backgroundColor: privateRoom() ? brand : surfaceHover }} thumbStyle={{ width: 20, height: 20, borderRadius: 999, backgroundColor: foreground, translate: privateRoom() ? [16, 0] : [0, 0] }} />
          <Text style={[font(), { color: foreground }]}>私有房间（仅邀请成员可进入）</Text>
        </View>
        <If when={error()}><Text style={[font(-1), { color: destructive }]}>{error()}</Text></If>
        <TextButton title={busy() ? '正在创建…' : '创建并加入'} disabled={busy() || !name().trim()} onPress={submit} style={{ borderRadius: 999 }} />
      </View>
    </Modal>
  )
}

function Field(props: { label: string, value: Signal<string>, placeholder?: string, maxLength?: number, multiline?: boolean, autoFocus?: boolean, onSubmit?: () => void }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={[font(), { color: foreground }]}>{props.label}</Text>
      <Input value={props.value()} onChange={({ value }) => props.value.set(value)} placeholder={props.placeholder} maxLength={props.maxLength} multiline={props.multiline} autoFocus={props.autoFocus} onSubmit={props.onSubmit} style={{ padding: 12, minHeight: props.multiline ? 88 : undefined, borderWidth: 1, borderColor: inputBorder, borderRadius: 8, backgroundColor: input, color: foreground, placeholderColor: subtle, fontSize: compact() ? 16 : font().fontSize }} />
    </View>
  )
}
