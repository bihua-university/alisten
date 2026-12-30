import type { RoomCodeDetails } from '@/utils/api'
import { For } from 'solid-js'
import { notificationStore } from '@/stores/notification-store'
import { css } from '@/styles'
import { brand, compact, font, palette } from '@/theme'
import { Icon } from './icon'
import { Input, TextButton } from './ui'

export const ROOM_CODE_LENGTH = 6

export function normalizeRoomCode(value: string) {
  return value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, ROOM_CODE_LENGTH)
}

export function RoomCodeInput(props: {
  value: string
  disabled?: boolean
  autoFocus?: boolean
  onChange: (value: string) => void
  onSubmit: () => void
}) {
  const colors = palette()
  return (
    <Input
      accessibilityLabel="6 位房间码"
      autoCapitalize="characters"
      autoComplete="one-time-code"
      autoCorrect={false}
      autoFocus={props.autoFocus}
      disabled={props.disabled}
      maxLength={ROOM_CODE_LENGTH}
      returnKeyType="go"
      submitBehavior="submit"
      value={props.value}
      onChange={({ value }) => props.onChange(normalizeRoomCode(value))}
      onSubmit={props.onSubmit}
      placeholder="A1B2C3"
      style={css({
        width: '100%',
        height: compact() ? 60 : 64,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: colors.inputBorder,
        borderRadius: 12,
        backgroundColor: colors.input,
        color: colors.foreground,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: compact() ? 20 : 24,
        fontWeight: '600',
        letterSpacing: compact() ? 7 : 12,
        textAlign: 'center',
        textTransform: 'uppercase',
      })}
    />
  )
}

export function RoomCodeDisplay(props: { code: string, narrow?: boolean, dense?: boolean }) {
  const colors = palette()
  const small = () => props.narrow ?? compact()
  return (
    <div aria-label={`房间码 ${props.code.split('').join(' ')}`} style={css({ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: props.dense || small() ? 6 : 8, width: '100%', maxWidth: props.dense ? 300 : 380, marginHorizontal: 'auto' })}>
      <For each={props.code.split('')}>
        {(character, index) => (
          <div style={css({ display: 'flex', alignItems: 'center', justifyContent: 'center', height: props.dense ? 44 : small() ? 56 : 64, marginLeft: index() === 3 ? (props.dense || small() ? 4 : 8) : 0, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: props.dense ? 8 : 12, backgroundColor: colors.surface })}>
            <span style={css({ color: colors.foreground, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: props.dense ? 20 : small() ? 22 : 26, fontWeight: '600' })}>{character}</span>
          </div>
        )}
      </For>
    </div>
  )
}

export function RoomCodeCard(props: { invite: RoomCodeDetails, roomName: string, narrow?: boolean, variant?: 'card' | 'settings' }) {
  const colors = palette()
  const stacked = () => props.narrow ?? compact()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.invite.code)
      notificationStore.success('房间码已复制')
    }
    catch {
      window.prompt('复制房间码', props.invite.code)
    }
  }
  if (props.variant === 'settings') {
    return (
      <div style={css({ display: 'flex', flexDirection: stacked() ? 'column' : 'row', alignItems: stacked() ? 'stretch' : 'center', gap: 16, padding: 16, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.group })}>
        <div style={css({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, gap: 6 })}>
          <div class="truncate" style={css(font(), { color: colors.foreground, fontWeight: '600', numberOfLines: 1 })}>{props.roomName}</div>
          <span style={css(font(-2), { color: colors.muted })}>{`有效至 ${new Date(props.invite.expiresAt).toLocaleString()}`}</span>
        </div>
        <div style={css({ width: stacked() ? '100%' : 300, flexShrink: 0 })}>
          <RoomCodeDisplay code={props.invite.code} narrow={props.narrow} dense />
        </div>
        <TextButton title="复制房间码" onPress={() => void copy()} style={css({ flexShrink: 0, minWidth: 112, width: stacked() ? '100%' : undefined })} />
      </div>
    )
  }
  return (
    <div style={css({ display: 'flex', flexDirection: 'column', gap: 16, padding: stacked() ? 16 : 20, borderRadius: 12, backgroundColor: colors.surface })}>
      <div style={css({ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', maxWidth: 520, marginHorizontal: 'auto' })}>
        <RoomCodeDisplay code={props.invite.code} narrow={props.narrow} />
        <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 })}>
          <Icon name="Clock3" size={14} color={colors.muted} />
          <span style={css(font(-2), { color: colors.muted, textAlign: 'center' })}>{`每天自动更换，本次有效至 ${new Date(props.invite.expiresAt).toLocaleString()}`}</span>
        </div>
        <TextButton title="复制房间码" onPress={() => void copy()} />
      </div>
    </div>
  )
}

export function RoomCodeHint() {
  const colors = palette()
  return (
    <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 })}>
      <Icon name="Info" size={14} color={brand} />
      <span style={css(font(-2), { color: colors.muted })}>仅支持 6 位数字或大写字母</span>
    </div>
  )
}
