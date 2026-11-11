import type { RoomCodeDetails } from '@/utils/api'
import { Clipboard, Text, View } from 'nsh'
import { Input } from 'nsh/base'
import { notificationStore } from '@/stores/notification-store'
import { brand, compact, font, palette } from '@/theme'
import { Icon } from './icon'
import { TextButton } from './ui'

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
      style={{
        width: '100%',
        height: compact() ? 60 : 64,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: colors.inputBorder,
        borderRadius: 12,
        backgroundColor: colors.input,
        color: colors.foreground,
        placeholderColor: colors.subtle,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: compact() ? 20 : 24,
        fontWeight: '600',
        letterSpacing: compact() ? 7 : 12,
        textAlign: 'center',
        textTransform: 'uppercase',
      }}
    />
  )
}

export function RoomCodeDisplay(props: { code: string, narrow?: boolean, dense?: boolean }) {
  const colors = palette()
  const small = () => props.narrow ?? compact()
  return (
    <View accessibilityLabel={`房间码 ${props.code.split('').join(' ')}`} style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: props.dense || small() ? 6 : 8, width: '100%', maxWidth: props.dense ? 300 : 380, marginHorizontal: 'auto' }}>
      <Each of={props.code.split('')} key={(_, index) => index}>
        {(character, index) => (
          <View style={{ height: props.dense ? 44 : small() ? 56 : 64, marginLeft: index() === 3 ? (props.dense || small() ? 4 : 8) : 0, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.inputBorder, borderRadius: props.dense ? 8 : 12, backgroundColor: colors.surface }}>
            <Text style={{ color: colors.foreground, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: props.dense ? 20 : small() ? 22 : 26, fontWeight: '600' }}>{character()}</Text>
          </View>
        )}
      </Each>
    </View>
  )
}

export function RoomCodeCard(props: { invite: RoomCodeDetails, roomName: string, narrow?: boolean, variant?: 'card' | 'settings' }) {
  const colors = palette()
  const stacked = () => props.narrow ?? compact()
  const copy = async () => {
    try {
      await Clipboard.writeText(props.invite.code)
      notificationStore.success('房间码已复制')
    } catch (reason) {
      notificationStore.error(reason instanceof Error ? reason.message : '无法复制房间码')
    }
  }
  if (props.variant === 'settings') {
    return (
      <View style={{ flexDirection: stacked() ? 'column' : 'row', alignItems: stacked() ? 'stretch' : 'center', gap: 16, padding: 16, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.group }}>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <Text style={[font(), { color: colors.foreground, fontWeight: '600', numberOfLines: 1 }]}>{props.roomName}</Text>
          <Text style={[font(-2), { color: colors.muted }]}>{`有效至 ${new Date(props.invite.expiresAt).toLocaleString()}`}</Text>
        </View>
        <View style={{ width: stacked() ? '100%' : 300, flexShrink: 0 }}>
          <RoomCodeDisplay code={props.invite.code} narrow={props.narrow} dense />
        </View>
        <TextButton title="复制房间码" onPress={() => void copy()} style={{ flexShrink: 0, minWidth: 112, width: stacked() ? '100%' : undefined }} />
      </View>
    )
  }
  return (
    <View style={{ gap: 16, padding: stacked() ? 16 : 20, borderRadius: 12, backgroundColor: colors.surface }}>
      <View style={{ gap: 16, width: '100%', maxWidth: 520, marginHorizontal: 'auto' }}>
        <RoomCodeDisplay code={props.invite.code} narrow={props.narrow} />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <Icon name="Clock3" size={14} color={colors.muted} />
          <Text style={[font(-2), { color: colors.muted, textAlign: 'center' }]}>{`每天自动更换，本次有效至 ${new Date(props.invite.expiresAt).toLocaleString()}`}</Text>
        </View>
        <TextButton title="复制房间码" onPress={() => void copy()} />
      </View>
    </View>
  )
}

export function RoomCodeHint() {
  const colors = palette()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
      <Icon name="Info" size={14} color={brand} />
      <Text style={[font(-2), { color: colors.muted }]}>仅支持 6 位数字或大写字母</Text>
    </View>
  )
}
