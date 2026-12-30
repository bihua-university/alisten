import type { JSX } from '@solidjs/web'
import type { PerformanceLevel } from '@/stores/performance-store'
import { createMemo, createSignal, onCleanup } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { appearanceStore } from '@/stores/appearance-store'
import { authStore } from '@/stores/auth-store'
import { historyStore } from '@/stores/history-store'
import { notificationStore } from '@/stores/notification-store'
import { performanceStore } from '@/stores/performance-store'
import { playerStore } from '@/stores/player-store'
import { userSettingsStore } from '@/stores/user-settings-store'
import { css } from '@/styles'
import { brand, compact, content, font, palette, windowSize } from '@/theme'
import { SelectField } from './select-field'
import { Input, Slider, Switch, TextButton } from './ui'

const performanceActions = {
  high: () => performanceStore.setHigh(),
  medium: () => performanceStore.setMedium(),
  low: () => performanceStore.setLow(),
  off: () => performanceStore.setOff(),
}

interface SettingsDraft {
  name: string
  fontSize: number
  volume: number
  muted: boolean
  level: PerformanceLevel
  reducedMotion: boolean
  enableSearchHistory: boolean
  historyCount: number
  isRecording: boolean
}

export default function SettingsPage() {
  const profile = useStore(userSettingsStore, state => state)
  const account = useStore(authStore, state => state.account)
  const performanceState = useStore(performanceStore, state => state)
  const appearance = useStore(appearanceStore, state => state)
  const volume = useStore(playerStore, state => state.volume)
  const muted = useStore(playerStore, state => state.isMuted)
  const enableSearchHistory = useStore(historyStore, state => state.enableSearchHistory)
  const historyCount = useStore(historyStore, state => state.maxSearchHistoryCount)
  const isRecording = useStore(historyStore, state => state.isRecording)
  const [changes, setChanges] = createSignal<Partial<SettingsDraft>>({})
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal('')
  const [contentWidth, setContentWidth] = createSignal(windowSize().width)
  let resizeObserver: ResizeObserver | undefined
  onCleanup(() => resizeObserver?.disconnect())

  const current = (): SettingsDraft => ({
    name: account()?.name || profile().userName,
    fontSize: appearance().fontSize,
    volume: volume(),
    muted: muted(),
    level: performanceState().level,
    reducedMotion: performanceState().reducedMotion,
    enableSearchHistory: enableSearchHistory(),
    historyCount: historyCount(),
    isRecording: isRecording(),
  })
  const draft = () => ({ ...current(), ...changes() })
  const dirty = createMemo(() => (Object.keys(changes()) as (keyof SettingsDraft)[]).some(key => draft()[key] !== current()[key]))
  const update = <K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) => {
    setChanges(previous => ({ ...previous, [key]: value }))
    setError('')
  }

  const save = async () => {
    if (saving() || !dirty())
      return
    setSaving(true)
    setError('')
    const before = current()
    const values = draft()
    const completed: (keyof SettingsDraft)[] = []
    const failures: string[] = []
    const commit = async (keys: (keyof SettingsDraft)[], label: string, action: () => void | boolean | Promise<void | boolean>) => {
      if (!keys.some(key => values[key] !== before[key]))
        return
      try {
        if (await action() === false)
          throw new Error('保存失败，请重试')
        completed.push(...keys)
      }
      catch (reason) {
        failures.push(`${label}：${reason instanceof Error ? reason.message : '保存失败，请重试'}`)
      }
    }
    try {
      await commit(['name'], '个人资料', async () => {
        const name = values.name.trim()
        if (!await userSettingsStore.syncUserSettings({ name: name || '匿名用户', email: profile().userEmail }))
          return false
        userSettingsStore.setUserName(name)
      })
      await commit(['fontSize'], '外观', () => appearanceStore.update(values.fontSize))
      await commit(['volume'], '音量', () => playerStore.setVolume(values.volume))
      await commit(['muted'], '静音', () => {
        if (playerStore.state.isMuted !== values.muted)
          playerStore.toggleMute()
      })
      await commit(['level'], '性能模式', () => performanceActions[values.level]())
      await commit(['reducedMotion'], '减少动态效果', () => {
        if (performanceStore.state.reducedMotion !== values.reducedMotion)
          performanceStore.toggleReducedMotion()
      })
      await commit(['enableSearchHistory', 'historyCount'], '搜索记录', () => historyStore.updateSearchHistorySettings(values.enableSearchHistory, values.historyCount))
      await commit(['isRecording'], '播放历史', () => {
        if (historyStore.state.isRecording !== values.isRecording)
          historyStore.togglePlayHistoryRecording()
      })
      setChanges((previous) => {
        const pending = { ...previous }
        for (const key of completed)
          delete pending[key]
        return pending
      })
      if (failures.length)
        setError(failures.join('；'))
      else
        notificationStore.success('设置已保存')
    }
    finally {
      setSaving(false)
    }
  }

  const narrow = () => contentWidth() <= 640
  const colors = palette()

  return (
    <div aria-label="设置" style={css({ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, backgroundColor: content })}>
      <div style={css({ flexShrink: 0, paddingHorizontal: narrow() ? 20 : 40, paddingTop: narrow() ? 20 : 28, paddingBottom: narrow() ? 16 : 20 })}>
        <span style={css(font(14), { color: colors.foreground, fontWeight: '600' })}>设置</span>
      </div>
      <div
        ref={(el) => {
          setContentWidth(el.clientWidth || windowSize().width)
          resizeObserver = new ResizeObserver(() => setContentWidth(el.clientWidth))
          resizeObserver.observe(el)
        }}
        class="scroll-y"
        style={css({ flex: 1, minHeight: 0 })}
      >
        <div style={css({ display: 'flex', flexDirection: 'column', paddingHorizontal: narrow() ? 16 : 40, paddingTop: 16, paddingBottom: 48, gap: narrow() ? 28 : 40 })}>
          <SettingsSection title="个人资料">
            <SettingRow title="昵称" description="房间成员看到的名字。" field narrow={narrow()}>
              <TextInput value={draft().name} onChange={value => update('name', value)} placeholder="匿名用户" maxLength={40} autoComplete="nickname" />
            </SettingRow>
            <SettingRow title="邮箱" description="用于获取 Gravatar 头像，不支持修改。" field narrow={narrow()}>
              <span class="truncate" style={css(font(), { color: colors.foreground, textAlign: narrow() ? 'left' : 'right', width: '100%' })}>{account()?.email || profile().userEmail || '未设置'}</span>
            </SettingRow>
          </SettingsSection>
          <SettingsSection title="外观">
            <SettingRow title="界面字号" description="调整文字大小，布局间距保持不变。" narrow={narrow()}>
              <SelectField label="界面字号" fullWidth value={String(draft().fontSize)} items={[12, 14, 16, 18].map(size => ({ value: String(size), title: `${size} px` }))} onChange={value => update('fontSize', Number(value))} />
            </SettingRow>
          </SettingsSection>
          <SettingsSection title="播放">
            <SettingRow title="音量" description="仅调整当前设备的播放音量。" field narrow={narrow()}>
              <div style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 16 })}>
                <Slider
                  value={draft().volume}
                  min={0}
                  max={100}
                  onChange={({ value }) => update('volume', value)}
                  accessibilityLabel="音量"
                  rangeStyle={{ backgroundColor: brand }}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <span style={css(font(-1), { color: colors.muted, minWidth: 42, textAlign: 'right', flexShrink: 0 })}>{`${Math.round(draft().volume)}%`}</span>
              </div>
            </SettingRow>
            <SettingRow title="静音" description="暂时关闭当前设备的声音。" inline narrow={narrow()}>
              <SettingsSwitch checked={draft().muted} onChange={checked => update('muted', checked)} label="静音" />
            </SettingRow>
          </SettingsSection>
          <SettingsSection title="性能">
            <SettingRow title="性能模式" description={performanceStore.getDescription(draft().level)} narrow={narrow()}>
              <SelectField label="性能模式" fullWidth value={draft().level} items={[{ value: 'high', title: '高质量' }, { value: 'medium', title: '平衡' }, { value: 'low', title: '省电' }, { value: 'off', title: '极简' }]} onChange={value => update('level', value as PerformanceLevel)} />
            </SettingRow>
            <SettingRow title="减少动态效果" description="关闭界面动画和歌词平滑滚动。" inline narrow={narrow()}>
              <SettingsSwitch checked={draft().reducedMotion} onChange={checked => update('reducedMotion', checked)} label="减少动态效果" />
            </SettingRow>
          </SettingsSection>
          <SettingsSection title="历史记录">
            <SettingRow title="保存搜索记录" description="在此设备上保留最近搜索的内容。" inline narrow={narrow()}>
              <SettingsSwitch checked={draft().enableSearchHistory} onChange={checked => update('enableSearchHistory', checked)} label="保存搜索记录" />
            </SettingRow>
            <SettingRow title="搜索记录数量" description="设置最多保留的搜索记录条数。" narrow={narrow()}>
              <SelectField label="搜索记录数量" fullWidth value={String(draft().historyCount)} disabled={!draft().enableSearchHistory} items={[5, 10, 20, 50].map(count => ({ value: String(count), title: `${count} 条` }))} onChange={value => update('historyCount', Number(value))} />
            </SettingRow>
            <SettingRow title="记录播放历史" description="将听过的歌曲保存在此设备上。" inline narrow={narrow()}>
              <SettingsSwitch checked={draft().isRecording} onChange={checked => update('isRecording', checked)} label="记录播放历史" />
            </SettingRow>
          </SettingsSection>
        </div>
      </div>
      <div style={css({ flexShrink: 0, display: 'flex', flexDirection: narrow() ? 'column' : 'row', alignItems: narrow() ? 'stretch' : 'center', justifyContent: 'flex-end', gap: narrow() ? 10 : 20, paddingHorizontal: narrow() ? 16 : 40, paddingTop: 12, paddingBottom: narrow() ? 'calc(env(safe-area-inset-bottom, 0px) + 12px)' : 24 })}>
        <span style={css(font(-1), { color: error() ? colors.destructive : colors.muted, flex: narrow() ? undefined : 1, minWidth: 0 })}>{error() || (dirty() ? '有未保存的更改' : '所有更改已保存')}</span>
        <TextButton title={saving() ? '保存中…' : '保存'} disabled={!dirty() || saving()} onPress={() => void save()} style={{ minWidth: 96, width: narrow() ? '100%' : undefined }} />
      </div>
    </div>
  )
}

function SettingsSection(props: { title: string, children: JSX.Element }) {
  const colors = palette()
  return (
    <section style={css({ maxWidth: 1040, width: '100%', marginHorizontal: 'auto', display: 'flex', flexDirection: 'column' })}>
      <h2 style={css(font(4), { color: colors.foreground, fontWeight: '600', margin: 0, marginBottom: 16 })}>{props.title}</h2>
      <div style={css({ display: 'flex', flexDirection: 'column', paddingHorizontal: compact() ? 16 : 20, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.group })}>
        {props.children}
      </div>
    </section>
  )
}

function SettingRow(props: { title: string, description: string, children: JSX.Element, field?: boolean, narrow?: boolean, inline?: boolean }) {
  const colors = palette()
  const stacked = () => props.narrow && !props.inline
  return (
    <div style={css({ display: 'flex', flexDirection: stacked() ? 'column' : 'row', alignItems: stacked() ? 'stretch' : 'center', gap: stacked() ? 12 : props.narrow ? 16 : 24, minHeight: 86, paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: colors.border })}>
      <div style={css({ flex: stacked() ? undefined : 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 })}>
        <span style={css(font(), { color: colors.foreground, fontWeight: '600' })}>{props.title}</span>
        <span style={css(font(-1), { color: colors.muted })}>{props.description}</span>
      </div>
      <div style={css({ width: stacked() ? '100%' : props.inline ? 52 : props.field ? 280 : 176, maxWidth: '100%', minWidth: 0, flexShrink: 0, display: 'flex', flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' })}>
        {props.children}
      </div>
    </div>
  )
}

function TextInput(props: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  maxLength?: number
  autoComplete?: string
}) {
  const colors = palette()
  return (
    <Input
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      placeholder={props.placeholder}
      maxLength={props.maxLength}
      autoComplete={props.autoComplete}
      style={{ flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 12, paddingVertical: 12, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 8, backgroundColor: colors.input, color: colors.foreground, fontSize: compact() ? `max(16px, ${font().fontSize})` : font().fontSize }}
    />
  )
}

function SettingsSwitch(props: { checked: boolean, onChange: (checked: boolean) => void, label: string }) {
  return (
    <Switch
      checked={props.checked}
      onChange={({ checked }) => props.onChange(checked)}
      accessibilityLabel={props.label}
      style={{ width: 52, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}
    />
  )
}
