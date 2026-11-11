import { signal, Text, View } from 'nsh'
import { Input } from 'nsh/base'
import { authStore } from '@/stores/auth-store'
import { compact, destructive, font, foreground, input, inputBorder, muted, subtle } from '@/theme'
import { IconButton, Modal, TextButton } from './ui'

export function AccountDialog(props: {
  open: boolean
  title?: string
  onClose: () => void
  onAuthenticated?: () => void
}) {
  const registering = signal(false)
  const email = signal('')
  const password = signal('')
  const name = signal('')
  const showPassword = signal(false)
  const busy = signal(false)
  const error = signal('')

  const submit = async () => {
    if (busy() || !email().trim() || !password() || (registering() && !name().trim()))
      return
    busy.set(true)
    error.set('')
    try {
      if (registering())
        await authStore.register(email().trim(), password(), name().trim())
      else
        await authStore.login(email().trim(), password())
      password.set('')
      props.onAuthenticated?.()
      props.onClose()
    } catch (reason) {
      error.set(reason instanceof Error ? reason.message : '账号操作失败，请重试')
    } finally {
      busy.set(false)
    }
  }

  return (
    <Modal open={props.open} title={props.title || (registering() ? '创建账号' : '登录账号')} onClose={props.onClose}>
      <View style={{ gap: 16 }}>
        <If when={registering()}>
          <Field label="昵称" value={name()} onChange={name.set} autoComplete="nickname" onSubmit={submit} />
        </If>
        <Field label="邮箱" value={email()} onChange={email.set} keyboardType="email-address" autoComplete="username" onSubmit={submit} />
        <View style={{ gap: 6 }}>
          <Text style={[font(), { color: foreground }]}>密码</Text>
          <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 4, borderWidth: 1, borderColor: inputBorder, borderRadius: 8, backgroundColor: input }}>
            <Input
              accessibilityLabel="密码"
              value={password()}
              onChange={({ value }) => password.set(value)}
              masked={!showPassword()}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={registering() ? 'new-password' : 'current-password'}
              returnKeyType="done"
              onSubmit={submit}
              style={{ flex: 1, minWidth: 0, minHeight: 46, paddingVertical: 12, paddingRight: 8, backgroundColor: 'transparent', color: foreground, placeholderColor: subtle, fontSize: compact() ? 16 : font().fontSize }}
            />
            <IconButton icon={showPassword() ? 'EyeOff' : 'Eye'} label={showPassword() ? '隐藏密码' : '显示密码'} selected={showPassword()} color={muted} onPress={() => showPassword.update(value => !value)} />
          </View>
        </View>
        <If when={error()}>
          <Text style={[font(-1), { color: destructive }]}>{error()}</Text>
        </If>
        <TextButton title={busy() ? '请稍候…' : registering() ? '创建账号' : '登录'} disabled={busy() || !email().trim() || !password() || (registering() && !name().trim())} onPress={submit} />
        <TextButton
          title={registering() ? '已有账号，去登录' : '没有账号，创建一个'}
          variant="secondary"
          onPress={() => {
            registering.update(value => !value)
            error.set('')
          }}
        />
      </View>
    </Modal>
  )
}

function Field(props: {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: string
  keyboardType?: 'email-address'
  onSubmit: () => void
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={[font(), { color: foreground }]}>{props.label}</Text>
      <Input
        accessibilityLabel={props.label}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        keyboardType={props.keyboardType}
        autoCapitalize={props.keyboardType === 'email-address' ? 'none' : undefined}
        autoCorrect={props.keyboardType === 'email-address' ? false : undefined}
        autoComplete={props.autoComplete as any}
        returnKeyType="next"
        onSubmit={props.onSubmit}
        style={{ paddingHorizontal: 12, paddingVertical: 12, minHeight: 48, borderWidth: 1, borderColor: inputBorder, borderRadius: 8, backgroundColor: input, color: foreground, placeholderColor: subtle, fontSize: compact() ? 16 : font().fontSize }}
      />
    </View>
  )
}
