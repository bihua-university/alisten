import type { JSX } from 'nsh'
import type { PerformanceLevel } from '@/stores/performance-store'
import { computed, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Input, Slider, Switch } from 'nsh/base'
import { useStore } from '@/hooks/use-store'
import { appearanceStore } from '@/stores/appearance-store'
import { authStore } from '@/stores/auth-store'
import { historyStore } from '@/stores/history-store'
import { notificationStore } from '@/stores/notification-store'
import { performanceStore } from '@/stores/performance-store'
import { playerStore } from '@/stores/player-store'
import { userSettingsStore } from '@/stores/user-settings-store'
import { websocketStore } from '@/stores/websocket-store'
import { brand, compact, content, font, palette } from '@/theme'
import { SelectField } from './select-field'
import { TextButton } from './ui'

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
  const connected = useStore(websocketStore, state => state.connectionStatus === 'connected')
  const changes = signal<Partial<SettingsDraft>>({})
  const saving = signal(false)
  const error = signal('')
  const contentWidth = signal(windowSize().width)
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
  const dirty = computed(() => (Object.keys(changes()) as (keyof SettingsDraft)[]).some(key => draft()[key] !== current()[key]))
  const update = <K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) => {
    changes.update(previous => ({ ...previous, [key]: value }))
    error.set('')
  }

  const save = async () => {
    if (saving() || !dirty())
      return
    saving.set(true)
    error.set('')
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
      } catch (reason) {
        failures.push(`${label}：${reason instanceof Error ? reason.message : '保存失败，请重试'}`)
      }
    }
    try {
      await commit(['name'], '个人资料', async () => {
        const name = values.name.trim()
        if (connected() && !await userSettingsStore.syncUserSettings({ name, email: profile().userEmail }))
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
      changes.update((previous) => {
        const pending = { ...previous }
        for (const key of completed)
          delete pending[key]
        return pending
      })
      if (failures.length)
        error.set(failures.join('；'))
      else
        notificationStore.success('设置已保存')
    } finally {
      saving.set(false)
    }
  }

  const narrow = () => contentWidth() <= 640
  const colors = palette()

  return (
    <View accessibilityLabel="设置" style={{ flex: 1, minHeight: 0, backgroundColor: content }}>
      <View style={{ paddingHorizontal: narrow() ? 20 : 40, paddingTop: narrow() ? 20 : 28, paddingBottom: narrow() ? 16 : 20 }}>
        <Text style={[font(14), { color: colors.foreground, fontWeight: '600' }]}>设置</Text>
      </View>
      <Scroll
        keyboardShouldPersistTaps="handled"
        onLayout={({ bounds }) => contentWidth.set(bounds.size.width)}
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{ paddingHorizontal: narrow() ? 16 : 40, paddingTop: 16, paddingBottom: 48, gap: narrow() ? 28 : 40 }}
      >
        <SettingsSection title="个人资料">
          <SettingRow title="昵称" description="房间成员看到的名字。" field narrow={narrow()}>
            <TextInput value={draft().name} onChange={value => update('name', value)} placeholder="匿名用户" maxLength={40} autoComplete="nickname" />
          </SettingRow>
          <SettingRow title="邮箱" description="用于获取 Gravatar 头像，不支持修改。" field narrow={narrow()}>
            <Text style={[font(), { color: colors.foreground, textAlign: narrow() ? 'left' : 'right', numberOfLines: 1 }]}>{account()?.email || profile().userEmail || '未设置'}</Text>
          </SettingRow>
        </SettingsSection>
        <SettingsSection title="外观">
          <SettingRow title="界面字号" description="调整文字大小，布局间距保持不变。" narrow={narrow()}>
            <SelectField label="界面字号" fullWidth value={String(draft().fontSize)} items={[12, 14, 16, 18].map(size => ({ value: String(size), title: `${size} px` }))} onChange={value => update('fontSize', Number(value))} />
          </SettingRow>
        </SettingsSection>
        <SettingsSection title="播放">
          <SettingRow title="音量" description="仅调整当前设备的播放音量。" field narrow={narrow()}>
            <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
              <Slider
                value={draft().volume}
                min={0}
                max={100}
                onChange={({ value }) => update('volume', value as number)}
                accessibilityLabel="音量"
                style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}
                trackStyle={{ height: 44, flex: 1, justifyContent: 'center' }}
                indicatorStyle={{ height: 3, borderRadius: 4, backgroundColor: colors.muted }}
                rangeStyle={{ backgroundColor: brand }}
                thumbStyle={{ width: 12, height: 12, borderRadius: 999, backgroundColor: brand }}
              />
              <Text style={[font(-1), { color: colors.muted, minWidth: 42, textAlign: 'right' }]}>{`${Math.round(draft().volume)}%`}</Text>
            </View>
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
      </Scroll>
      <View style={{ flexShrink: 0, flexDirection: narrow() ? 'column' : 'row', alignItems: narrow() ? 'stretch' : 'center', justifyContent: 'flex-end', gap: narrow() ? 10 : 20, paddingHorizontal: narrow() ? 16 : 40, paddingTop: 12, paddingBottom: narrow() ? 12 : 24 }}>
        <Text style={[font(-1), { color: error() ? colors.destructive : colors.muted, flex: narrow() ? undefined : 1, minWidth: 0 }]}>{error() || (dirty() ? '有未保存的更改' : '所有更改已保存')}</Text>
        <TextButton title={saving() ? '保存中…' : '保存'} disabled={!dirty() || saving()} onPress={() => void save()} style={{ minWidth: 96, width: narrow() ? '100%' : undefined }} />
      </View>
    </View>
  )
}

function SettingsSection(props: { title: string, children: JSX.Element }) {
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

function SettingRow(props: { title: string, description: string, children: JSX.Element, field?: boolean, narrow?: boolean, inline?: boolean }) {
  const colors = palette()
  const stacked = () => props.narrow && !props.inline
  return (
    <View style={{ flexDirection: stacked() ? 'column' : 'row', alignItems: stacked() ? 'stretch' : 'center', gap: stacked() ? 12 : props.narrow ? 16 : 24, minHeight: 86, paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <View style={{ flex: stacked() ? undefined : 1, minWidth: 0, gap: 4 }}>
        <Text style={[font(), { color: colors.foreground, fontWeight: '600' }]}>{props.title}</Text>
        <Text style={[font(-1), { color: colors.muted }]}>{props.description}</Text>
      </View>
      <View style={{ width: stacked() ? '100%' : props.inline ? 52 : props.field ? 280 : 176, maxWidth: '100%', minWidth: 0, flexShrink: 0, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' }}>
        {props.children}
      </View>
    </View>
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
      autoComplete={props.autoComplete as any}
      style={{ flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 12, paddingVertical: 12, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 8, backgroundColor: colors.input, color: colors.foreground, placeholderColor: colors.subtle, fontSize: compact() ? Math.max(16, font().fontSize || 14) : font().fontSize }}
    />
  )
}

function SettingsSwitch(props: { checked: boolean, onChange: (checked: boolean) => void, label: string }) {
  const colors = palette()
  return (
    <Switch
      checked={props.checked}
      onChange={({ checked }) => props.onChange(checked)}
      accessibilityLabel={props.label}
      style={{ width: 52, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' }}
      trackStyle={{ width: 40, height: 24, padding: 2, borderRadius: 999, backgroundColor: props.checked ? brand : colors.selected }}
      thumbStyle={{ width: 20, height: 20, borderRadius: 999, backgroundColor: props.checked ? '#122412' : colors.foreground, translate: props.checked ? [16, 0] : [0, 0] }}
    />
  )
}
