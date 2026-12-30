import type { RoomInfo } from '@/types'
import type { RoomCodePreview } from '@/utils/api'
import { createSignal, createTrackedEffect, For, onCleanup, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { authStore } from '@/stores/auth-store'
import { notificationStore } from '@/stores/notification-store'
import { websocketStore } from '@/stores/websocket-store'
import { css } from '@/styles'
import { brand, card, compact, destructive, font, foreground, input, inputBorder, muted, surface, surfaceHover } from '@/theme'
import { acceptRoomCode, createRoom, getRoom, previewRoomCode, searchRooms } from '@/utils/api'
import { currentGuestName } from '@/utils/guest'
import { getLocation } from '@/utils/runtime'
import { Icon } from './icon'
import { normalizeRoomCode, ROOM_CODE_LENGTH, RoomCodeHint, RoomCodeInput } from './room-code'
import { EmptyState, Input, Modal, Switch, TextButton } from './ui'

export default function RoomBrowser(props: {
  onJoin: (room: RoomInfo) => void | Promise<void>
  joined: boolean
  onJoined: () => void
}) {
  const [query, setQuery] = createSignal('')
  const [rooms, setRooms] = createSignal<RoomInfo[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal('')
  const [selected, setSelected] = createSignal<RoomInfo | null>(null)
  const [joinOpen, setJoinOpen] = createSignal(false)
  const [creating, setCreating] = createSignal(false)
  const [codeEntryOpen, setCodeEntryOpen] = createSignal(false)
  const [roomCode, setRoomCode] = createSignal('')
  const [invitation, setInvitation] = createSignal<RoomCodePreview | null>(null)
  const [inviteToken, setInviteToken] = createSignal('')
  const [inviteBusy, setInviteBusy] = createSignal(false)
  const [inviteError, setInviteError] = createSignal('')
  const account = useStore(authStore, state => state.account)
  let autoSelected = props.joined
  let deepLinkAttempted = ''

  const select = (room: RoomInfo) => {
    setSelected(room)
    setJoinOpen(true)
  }

  const lookup = async (value: string) => {
    const code = normalizeRoomCode(value)
    if (code.length !== ROOM_CODE_LENGTH) {
      setInviteError('请输入完整的 6 位房间码')
      return
    }
    if (inviteBusy())
      return
    setInviteBusy(true)
    setInviteError('')
    setRoomCode(code)
    setInviteToken(code)
    try {
      setInvitation(await previewRoomCode(code))
      setCodeEntryOpen(false)
    }
    catch (reason) {
      setInvitation(null)
      setCodeEntryOpen(true)
      setInviteError(reason instanceof Error ? reason.message : '房间码无效或已过期')
    }
    finally {
      setInviteBusy(false)
    }
  }

  createTrackedEffect(() => {
    const keyword = query()
    account()
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true)
      setError('')
      try {
        await authStore.initialize()
        const data = await searchRooms(keyword.trim() || undefined, controller.signal)
        if (controller.signal.aborted)
          return
        setRooms(data)
        if (!autoSelected && !inviteToken()) {
          autoSelected = true
          const id = getLocation().searchParams.get('houseId')
          const room = id ? data.find(item => item.id === id) : undefined
          if (room) {
            select(room)
          }
          else if (id && deepLinkAttempted !== id) {
            deepLinkAttempted = id
            void getRoom(id).then((fetched) => {
              if (!controller.signal.aborted)
                select(fetched)
            }).catch(() => {})
          }
        }
      }
      catch (reason) {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : '无法加载房间')
      }
      finally {
        if (!controller.signal.aborted)
          setLoading(false)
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
    setInviteBusy(true)
    setInviteError('')
    try {
      const response = await acceptRoomCode(inviteToken())
      const room = await getRoom(response.houseId).catch(() => ({ id: response.houseId, name: current.name, description: current.desc, visibility: 'private' as const, population: 0, ultimate: false, password: '' }))
      setInvitation(null)
      setInviteToken('')
      setRoomCode('')
      await props.onJoin({ ...room, password: room.password || '' })
      props.onJoined()
    }
    catch (reason) {
      setInviteError(reason instanceof Error ? reason.message : '加入房间失败，请重试')
    }
    finally {
      setInviteBusy(false)
    }
  }

  const mobile = compact
  return (
    <div style={css({ display: 'flex', flexDirection: 'column', width: '100%', maxWidth: 1400, marginHorizontal: 'auto', paddingHorizontal: mobile() ? 16 : 24, paddingTop: mobile() ? 24 : 32, paddingBottom: mobile() ? 32 : 48 })}>
      <div style={css({ display: 'flex', flexDirection: 'column', marginBottom: 28, gap: 8 })}>
        <div style={css(font(-2), { color: brand })}>壁画听歌房</div>
        <div style={css(font(14), { color: foreground, fontWeight: '600' })}>好音乐，值得一起听。</div>
        <div style={css(font(), { color: muted })}>找到你的听歌房，与热爱音乐的人分享此刻。</div>
      </div>
      <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: mobile() ? 8 : 12, marginBottom: 20 })}>
        <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0, height: mobile() ? 44 : 48, gap: 12, paddingHorizontal: mobile() ? 12 : 20, borderWidth: 1, borderColor: inputBorder, borderRadius: 999, backgroundColor: input })}>
          <Icon name="Search" size={18} />
          <Input accessibilityLabel="搜索房间" value={query()} onChange={({ value }) => setQuery(value)} placeholder="搜索房间名称或介绍" returnKeyType="search" style={css({ flex: 1, minWidth: 0, backgroundColor: 'transparent', color: foreground, fontSize: mobile() ? 16 : font().fontSize })} />
        </div>
        <TextButton
          title="加入房间"
          variant="secondary"
          onPress={() => {
            setInviteError('')
            setCodeEntryOpen(true)
          }}
          style={css({ borderRadius: 999, paddingHorizontal: mobile() ? 12 : 18, minHeight: mobile() ? 44 : 48 })}
        />
        <TextButton title="创建房间" onPress={() => setCreating(true)} style={css({ borderRadius: 999, paddingHorizontal: mobile() ? 12 : 20, minHeight: mobile() ? 44 : 48 })} />
      </div>
      <Show when={!account()}>
        <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 24 })}>
          <Icon name="Info" size={16} color={muted} />
          <span style={css(font(-1), { color: muted })}>无需登录即可创建房间、点歌和聊天；带密码的房间需要输入房间密码。</span>
        </div>
      </Show>
      <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 })}>
        <div style={css(font(4), { color: foreground, fontWeight: '600' })}>正在发生的音乐</div>
        <span style={css(font(-2), { color: muted })}>{loading() ? '正在寻找房间' : `${rooms().length} 个房间`}</span>
      </div>
      <Show
        when={!loading() && !error() && rooms().length > 0}
        fallback={loading() ? <RoomSkeleton /> : error() ? <EmptyState title="暂时无法获取房间" action={<TextButton title="重新加载" variant="secondary" onPress={() => setQuery(value => `${value} `)} />}>请检查网络连接后重试。</EmptyState> : <EmptyState icon="Headphones" title={query() ? '没有找到这个房间' : '成为第一个开房的人'} action={<TextButton title="创建听歌房" variant="secondary" onPress={() => setCreating(true)} />}>{query() ? '换个关键词，再找找看。' : '创建一个房间，邀请朋友一起听歌。'}</EmptyState>}
      >
        <div style={css({ display: 'grid', gridTemplateColumns: mobile() ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(235px, 1fr))', gap: mobile() ? 12 : 20, rowGap: mobile() ? 12 : 24 })}>
          <For each={rooms()}>
            {room => <RoomCard room={room} mobile={mobile()} onPress={() => select(room)} />}
          </For>
        </div>
      </Show>
      <Show when={selected()}>
        {room => <JoinRoom open={joinOpen()} room={room()} onClose={() => setJoinOpen(false)} onJoin={props.onJoin} onJoined={props.onJoined} />}
      </Show>
      <Show when={creating()}>
        <CreateRoom open={creating()} onClose={() => setCreating(false)} onJoin={props.onJoin} onJoined={props.onJoined} />
      </Show>
      <Show when={codeEntryOpen()}>
        <Modal
          title="通过房间码加入"
          onClose={() => {
            setCodeEntryOpen(false)
            setInviteError('')
          }}
        >
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 16 })}>
            <div style={css({ display: 'flex', flexDirection: 'column', gap: 8 })}>
              <div style={css(font(), { color: foreground, fontWeight: '500' })}>房间码</div>
              <div style={css(font(-1), { color: muted })}>输入朋友分享的 6 位代码，找到私有听歌房。</div>
              <RoomCodeInput
                value={roomCode()}
                disabled={inviteBusy()}
                autoFocus
                onChange={(value) => {
                  setRoomCode(value)
                  setInviteError('')
                }}
                onSubmit={() => void lookup(roomCode())}
              />
            </div>
            <RoomCodeHint />
            <Show when={inviteError()}>
              <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 })}>
                <Icon name="AlertCircle" size={16} color={destructive} />
                <span style={css(font(-1), { color: destructive })}>{inviteError()}</span>
              </div>
            </Show>
            <TextButton title={inviteBusy() ? '正在验证…' : '查找房间'} disabled={inviteBusy()} onPress={() => void lookup(roomCode())} style={css({ borderRadius: 999 })} />
          </div>
        </Modal>
      </Show>
      <Show when={invitation()}>
        {invite => (
          <Modal
            title="房间邀请"
            onClose={() => {
              setInvitation(null)
              setInviteError('')
            }}
          >
            <div style={css({ display: 'flex', flexDirection: 'column', gap: 16 })}>
              <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 16 })}>
                <div style={css({ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 64, height: 64, flexShrink: 0, borderRadius: 12, backgroundColor: surface })}><Icon name="LockKeyhole" size={28} color={brand} /></div>
                <div style={css({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, gap: 4 })}>
                  <div style={css(font(4), { color: foreground, fontWeight: '600' })}>{invite().name}</div>
                  <div style={css(font(-2), { color: muted, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', letterSpacing: 2 })}>{inviteToken()}</div>
                </div>
              </div>
              <div style={css(font(), { color: muted })}>{invite().desc || '邀请你加入一个私有听歌房。'}</div>
              <div style={css(font(-1), { color: muted })}>{account() ? `将以 ${account()!.name} 的身份加入` : '将以游客身份加入（可在设置中修改昵称）'}</div>
              <Show when={inviteError()}><span style={css(font(-1), { color: destructive })}>{inviteError()}</span></Show>
              <TextButton title={inviteBusy() ? '正在加入…' : '接受邀请并进入'} disabled={inviteBusy()} onPress={accept} style={css({ borderRadius: 999 })} />
            </div>
          </Modal>
        )}
      </Show>
    </div>
  )
}

function RoomCard(props: { room: RoomInfo, mobile: boolean, onPress: () => void }) {
  const privateRoom = () => props.room.visibility === 'private'
  const [hovered, setHovered] = createSignal(false)
  const active = () => hovered()
  return (
    <button
      type="button"
      aria-label={`${privateRoom() ? '私有 ' : '公开 '}${props.room.name} ${props.room.description || ''} ${props.room.population} 人正在听`}
      onClick={() => props.onPress()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      style={css({ display: 'flex', flexDirection: 'column', cursor: 'pointer', minWidth: 0, width: '100%', textAlign: 'left', gap: props.mobile ? 10 : 12, padding: props.mobile ? 10 : 12, borderRadius: 12, backgroundColor: active() ? surface : card, transition: 'background-color 150ms ease' })}
    >
      <span style={css({ position: 'relative', display: 'flex', width: '100%', aspectRatio: props.mobile ? 1 : 1.6, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: surface })}>
        <Icon name="Headphones" size={props.mobile ? 36 : 44} color={brand} />
        <span style={css({ position: 'absolute', top: 8, left: 8, display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: '#121212' })}>
          <Icon name={privateRoom() ? 'LockKeyhole' : 'Users'} size={12} />
          <span style={css(font(-4), { color: muted })}>{privateRoom() ? '私有' : '公开'}</span>
        </span>
        <span
          style={css({
            position: 'absolute',
            right: props.mobile ? 6 : 8,
            bottom: props.mobile ? 6 : 8,
            display: 'flex',
            width: props.mobile ? 34 : 40,
            height: props.mobile ? 34 : 40,
            borderRadius: 999,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: brand,
            opacity: props.mobile || active() ? 1 : 0,
            transform: props.mobile || active() ? 'none' : 'translateY(8px)',
            transition: 'opacity 150ms ease, transform 150ms ease',
          })}
        >
          <Icon name="ArrowRight" size={20} color="#122412" />
        </span>
      </span>
      <span style={css({ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, width: '100%' })}>
        <span class="truncate" style={css(font(), { display: 'block', color: foreground, fontWeight: '600', numberOfLines: 1 })}>{props.room.name}</span>
        <span style={css(font(-1), { display: 'block', color: muted, minHeight: `${Number.parseFloat(font(-1).fontSize) * 3}px`, numberOfLines: 2 })}>{props.room.description || '来这里，听见好音乐。'}</span>
        <span style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 6 })}>
          <Icon name="Users" size={14} />
          <span style={css(font(-2), { color: muted })}>{`${props.room.population} 人正在听`}</span>
        </span>
      </span>
    </button>
  )
}

function RoomSkeleton() {
  return (
    <div style={css({ display: 'grid', gridTemplateColumns: compact() ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(235px, 1fr))', gap: 20 })}>
      <For each={Array.from({ length: 8 }, (_, index) => index)}>
        {() => (
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 12, padding: 12, borderRadius: 12, backgroundColor: card })}>
            <div style={css({ width: '100%', aspectRatio: compact() ? 1 : 1.6, borderRadius: 8, backgroundColor: surfaceHover })} />
            <div style={css({ height: 14, width: '70%', borderRadius: 8, backgroundColor: surfaceHover })} />
            <div style={css({ height: 12, width: '45%', borderRadius: 4, backgroundColor: surface })} />
          </div>
        )}
      </For>
    </div>
  )
}

function JoinRoom(props: { room: RoomInfo, open: boolean, onClose: () => void, onJoin: (room: RoomInfo) => void | Promise<void>, onJoined: () => void }) {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const [password, setPassword] = createSignal(props.room.password || '')
  let attempt = 0
  let disposed = false
  onCleanup(() => {
    disposed = true
    attempt++
  })
  const close = () => {
    attempt++
    if (busy())
      websocketStore.disconnect()
    setBusy(false)
    props.onClose()
  }
  const join = async () => {
    if (busy())
      return
    setBusy(true)
    const revision = ++attempt
    setError('')
    try {
      await props.onJoin({ ...props.room, password: password() })
      if (disposed || revision !== attempt)
        return
      props.onClose()
      props.onJoined()
    }
    catch (reason) {
      if (!disposed && revision === attempt)
        setError(reason instanceof Error ? reason.message : '加入失败，请重试。')
    }
    finally {
      if (!disposed && revision === attempt)
        setBusy(false)
    }
  }
  return (
    <Show when={props.open}>
      <Modal
        title="加入听歌房"
        onClose={close}
        footer={(
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 16 })}>
            <Show when={error()}><span style={css(font(-1), { color: destructive })}>{error()}</span></Show>
            <TextButton title={busy() ? '正在加入…' : '加入房间'} disabled={busy()} onPress={join} style={css({ borderRadius: 999 })} />
          </div>
        )}
      >
        <div style={css({ display: 'flex', flexDirection: 'column', gap: 16 })}>
          <div style={css({ display: 'flex', flexDirection: 'row', gap: 16, alignItems: 'center' })}>
            <div style={css({ display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, width: compact() ? 72 : 88, height: compact() ? 72 : 88, borderRadius: 12, backgroundColor: surface })}><Icon name="Headphones" size={36} color={brand} /></div>
            <div style={css({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, gap: 4 })}>
              <div style={css(font(4), { color: foreground, fontWeight: '600' })}>{props.room.name}</div>
              <div style={css(font(-1), { color: muted })}>{props.room.description || '来这里，听见好音乐。'}</div>
              <div style={css(font(-2), { color: muted })}>{`${props.room.population} 人正在听 · ${props.room.visibility === 'private' ? '私有成员房间' : '公开房间'}`}</div>
            </div>
          </div>
          <Show when={props.room.hasPassword || error() === '请输入房间密码' || error() === '房间密码错误'}>
            <div style={css({ display: 'flex', flexDirection: 'column', gap: 6 })}>
              <Field label="房间密码" value={password} onChange={setPassword} placeholder="输入房间密码" maxLength={64} masked onSubmit={join} />
              <span style={css(font(-1), { color: muted })}>此房间需要房间密码</span>
            </div>
          </Show>
          <div style={css(font(-1), { color: muted })}>加入后，与房间内的所有人同步播放、点歌和聊天。</div>
        </div>
      </Modal>
    </Show>
  )
}

function CreateRoom(props: { open: boolean, onClose: () => void, onJoin: (room: RoomInfo) => void | Promise<void>, onJoined: () => void }) {
  const [name, setName] = createSignal('')
  const [desc, setDesc] = createSignal('')
  const [password, setPassword] = createSignal('')
  const [privateRoom, setPrivateRoom] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const submit = async () => {
    if (busy() || !name().trim())
      return
    setBusy(true)
    setError('')
    try {
      const visibility = privateRoom() ? 'private' as const : 'public' as const
      const roomPassword = password().trim()
      const response = await createRoom({ name: name().trim(), desc: desc().trim(), visibility, password: roomPassword || undefined, ownerName: currentGuestName() || undefined })
      if (disposed)
        return
      await props.onJoin({ id: response.houseId, name: name().trim(), description: desc().trim(), visibility, population: 1, ultimate: false, role: 'owner', hasPassword: Boolean(roomPassword), password: roomPassword })
      if (disposed)
        return
      notificationStore.success('房间已创建')
      props.onClose()
      props.onJoined()
    }
    catch (reason) {
      if (!disposed)
        setError(reason instanceof Error ? reason.message : '创建失败，请重试')
    }
    finally {
      setBusy(false)
    }
  }
  return (
    <Show when={props.open}>
      <Modal title="创建新房间" onClose={props.onClose}>
        <div style={css({ display: 'flex', flexDirection: 'column', gap: 16 })}>
          <Field label="房间名称" value={name} onChange={setName} placeholder="给这个房间起个名字" maxLength={50} autoFocus onSubmit={submit} />
          <Field label="房间描述" value={desc} onChange={setDesc} placeholder="你想和大家听什么？" maxLength={200} multiline />
          <Field label="房间密码" value={password} onChange={setPassword} placeholder="留空则不设房间密码" maxLength={64} masked />
          <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 12 })}>
            <Switch checked={privateRoom()} onChange={({ checked }) => setPrivateRoom(checked)} accessibilityLabel="创建私有房间" />
            <span style={css(font(), { color: foreground })}>私有房间（不在大厅列表展示，可凭密码或房间码进入）</span>
          </div>
          <Show when={error()}><span style={css(font(-1), { color: destructive })}>{error()}</span></Show>
          <TextButton title={busy() ? '正在创建…' : '创建并加入'} disabled={busy() || !name().trim()} onPress={submit} style={css({ borderRadius: 999 })} />
        </div>
      </Modal>
    </Show>
  )
}

function Field(props: { label: string, value: () => string, onChange: (value: string) => void, placeholder?: string, maxLength?: number, multiline?: boolean, masked?: boolean, autoFocus?: boolean, onSubmit?: () => void }) {
  return (
    <div style={css({ display: 'flex', flexDirection: 'column', gap: 6 })}>
      <span style={css(font(), { color: foreground })}>{props.label}</span>
      <Input value={props.value()} onChange={({ value }) => props.onChange(value)} placeholder={props.placeholder} maxLength={props.maxLength} multiline={props.multiline} masked={props.masked} autoFocus={props.autoFocus} onSubmit={props.onSubmit} style={css({ padding: 12, minHeight: props.multiline ? 88 : undefined, borderWidth: 1, borderColor: inputBorder, borderRadius: 8, backgroundColor: input, color: foreground, fontSize: compact() ? 16 : font().fontSize })} />
    </div>
  )
}
