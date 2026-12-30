import { createSignal, Show } from 'solid-js'
import { authStore } from '@/stores/auth-store'
import { css } from '@/styles'
import { compact, destructive, font, foreground, input, inputBorder, muted } from '@/theme'
import { IconButton, Input, Modal, TextButton } from './ui'

export function AccountDialog(props: {
  open: boolean
  title?: string
  onClose: () => void
  onAuthenticated?: () => void
}) {
  const [registering, setRegistering] = createSignal(false)
  const [email, setEmail] = createSignal('')
  const [password, setPassword] = createSignal('')
  const [name, setName] = createSignal('')
  const [showPassword, setShowPassword] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')

  const submit = async () => {
    if (busy() || !email().trim() || !password() || (registering() && !name().trim()))
      return
    setBusy(true)
    setError('')
    try {
      if (registering())
        await authStore.register(email().trim(), password(), name().trim())
      else
        await authStore.login(email().trim(), password())
      setPassword('')
      props.onAuthenticated?.()
      props.onClose()
    }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : '账号操作失败，请重试')
    }
    finally {
      setBusy(false)
    }
  }

  return (
    <Show when={props.open}>
      <Modal title={props.title || (registering() ? '创建账号' : '登录账号')} onClose={props.onClose}>
        <div style={css({ display: 'flex', flexDirection: 'column', gap: 16 })}>
          <Show when={registering()}>
            <Field label="昵称" value={name()} onChange={setName} autoComplete="nickname" onSubmit={submit} />
          </Show>
          <Field label="邮箱" value={email()} onChange={setEmail} keyboardType="email-address" autoComplete="username" onSubmit={submit} />
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 6 })}>
            <span style={css(font(), { color: foreground })}>密码</span>
            <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingLeft: 12, paddingRight: 4, borderWidth: 1, borderColor: inputBorder, borderRadius: 8, backgroundColor: input })}>
              <Input
                accessibilityLabel="密码"
                value={password()}
                onChange={({ value }) => setPassword(value)}
                masked={!showPassword()}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete={registering() ? 'new-password' : 'current-password'}
                returnKeyType="done"
                onSubmit={submit}
                style={css({ flex: 1, minWidth: 0, minHeight: 46, paddingVertical: 12, paddingRight: 8, backgroundColor: 'transparent', color: foreground, fontSize: compact() ? 16 : font().fontSize })}
              />
              <IconButton icon={showPassword() ? 'EyeOff' : 'Eye'} label={showPassword() ? '隐藏密码' : '显示密码'} selected={showPassword()} color={muted} onPress={() => setShowPassword(value => !value)} />
            </div>
          </div>
          <Show when={error()}>
            <span style={css(font(-1), { color: destructive })}>{error()}</span>
          </Show>
          <TextButton title={busy() ? '请稍候…' : registering() ? '创建账号' : '登录'} disabled={busy() || !email().trim() || !password() || (registering() && !name().trim())} onPress={submit} />
          <TextButton
            title={registering() ? '已有账号，去登录' : '没有账号，创建一个'}
            variant="secondary"
            onPress={() => {
              setRegistering(value => !value)
              setError('')
            }}
          />
        </div>
      </Modal>
    </Show>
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
    <div style={css({ display: 'flex', flexDirection: 'column', gap: 6 })}>
      <span style={css(font(), { color: foreground })}>{props.label}</span>
      <Input
        accessibilityLabel={props.label}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        keyboardType={props.keyboardType}
        autoCapitalize={props.keyboardType === 'email-address' ? 'none' : undefined}
        autoCorrect={props.keyboardType === 'email-address' ? false : undefined}
        autoComplete={props.autoComplete}
        returnKeyType="next"
        onSubmit={props.onSubmit}
        style={css({ paddingHorizontal: 12, paddingVertical: 12, minHeight: 48, borderWidth: 1, borderColor: inputBorder, borderRadius: 8, backgroundColor: input, color: foreground, fontSize: compact() ? 16 : font().fontSize })}
      />
    </div>
  )
}
