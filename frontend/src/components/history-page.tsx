import { createMemo, createSignal, For, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { historyStore } from '@/stores/history-store'
import { notificationStore } from '@/stores/notification-store'
import { playerStore } from '@/stores/player-store'
import { websocketStore } from '@/stores/websocket-store'
import { css } from '@/styles'
import { brand, compact, font, foreground, input, inputBorder, muted } from '@/theme'
import { Icon } from './icon'
import { SongArtwork } from './song-artwork'
import { AsyncIconButton, EmptyState, IconButton, Input, Modal, Switch, TextButton } from './ui'

export default function HistoryPage(props: { compact?: boolean }) {
  const history = useStore(historyStore, state => state.playHistory)
  const recording = useStore(historyStore, state => state.isRecording)
  const connected = useStore(websocketStore, state => state.connectionStatus === 'connected')
  const [query, setQuery] = createSignal('')
  const [limit, setLimit] = createSignal(80)
  const [confirm, setConfirm] = createSignal(false)
  const filtered = createMemo(() => history().filter(item => `${item.song.title} ${item.song.artist} ${item.song.album}`.toLowerCase().includes(query().toLowerCase())))
  const rows = createMemo(() => {
    let lastDate = ''
    return filtered().slice(0, limit()).map((item) => {
      const date = new Date(item.playedAt).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', year: 'numeric' })
      const heading = date !== lastDate
      lastDate = date
      return { item, date, heading }
    })
  })
  const mobile = compact
  return (
    <div style={css({ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 })}>
      <div
        class="scroll-y no-scrollbar"
        style={css({
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          paddingHorizontal: props.compact ? 16 : mobile() ? 16 : 32,
          paddingVertical: props.compact ? 8 : mobile() ? 24 : 32,
        })}
      >
        <Show when={!props.compact}>
          <div style={css({ display: 'flex', flexDirection: 'column', marginBottom: 24, gap: 8 })}>
            <span style={css(font(14), { color: foreground, fontWeight: '600' })}>播放历史</span>
            <span style={css(font(), { color: muted })}>重温那些一起听过的旋律。</span>
          </div>
          <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 24 })}>
            <div style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: inputBorder, borderRadius: 8, backgroundColor: input })}>
              <Icon name="Search" size={18} />
              <Input
                value={query()}
                onChange={({ value }) => {
                  setQuery(value)
                  setLimit(80)
                }}
                placeholder="搜索播放历史"
                accessibilityLabel="搜索播放历史"
                style={{ flex: 1, minWidth: 0, paddingVertical: 11, color: foreground, fontSize: mobile() ? 16 : font().fontSize }}
              />
            </div>
            <IconButton icon="Download" label="导出播放历史" disabled={!history().length} onPress={() => historyStore.exportPlayHistory()} />
            <IconButton icon="Trash2" label="清空播放历史" disabled={!history().length} onPress={() => setConfirm(true)} />
          </div>
          <div style={css({ display: 'flex', flexDirection: mobile() ? 'column' : 'row', alignItems: mobile() ? 'flex-start' : 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16 })}>
            <span style={css(font(-2), { color: muted })}>{`${history().length} 首歌曲 · 保存在此设备`}</span>
            <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 })}>
              <Switch
                checked={recording()}
                onChange={() => historyStore.togglePlayHistoryRecording()}
                accessibilityLabel="记录播放历史"
              />
              <span style={css(font(-2), { color: foreground })}>记录播放历史</span>
            </div>
          </div>
        </Show>
        <Show
          when={filtered().length}
          fallback={<EmptyState icon="History" title={query() ? '没有找到相关记录' : '你的音乐足迹，从这里开始'}>{query() ? '换个关键词试试。' : '房间播放过的歌曲会保存在此设备，方便再次点播。'}</EmptyState>}
        >
          <For each={rows()}>
            {row => (
              <div>
                <Show when={row.heading}>
                  <div style={css(font(-2), { color: muted, paddingHorizontal: 8, paddingTop: 16, paddingBottom: 8 })}>{row.date}</div>
                </Show>
                <div style={css({ minHeight: 68, display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 10, borderRadius: 8 })}>
                  <SongArtwork song={row.item.song} />
                  <div style={css({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 })}>
                    <span class="truncate" style={css(font(), { color: foreground, fontWeight: '600' })}>{row.item.song.title}</span>
                    <span class="truncate" style={css(font(-2), { color: muted })}>{`${row.item.song.artist} · ${row.item.song.album}`}</span>
                  </div>
                  <Show when={!props.compact && !mobile()}>
                    <span style={css(font(-2), { color: muted, flexShrink: 0 })}>{new Date(row.item.playedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
                  </Show>
                  <AsyncIconButton icon="CirclePlus" label={`点播 ${row.item.song.title}`} color={brand} disabled={!connected()} onAction={() => playerStore.pickMusic(row.item.song)} />
                  <IconButton
                    icon="Trash2"
                    label={`删除 ${row.item.song.title} 的记录`}
                    color={brand}
                    onPress={() => {
                      historyStore.removeFromPlayHistory(history().indexOf(row.item))
                      notificationStore.success('已删除播放记录')
                    }}
                  />
                </div>
              </div>
            )}
          </For>
          <Show when={filtered().length > limit()}>
            <TextButton title="显示更多" variant="secondary" onPress={() => setLimit(value => value + 80)} style={{ alignSelf: 'center', marginTop: 24 }} />
          </Show>
        </Show>
      </div>
      <Show when={confirm()}>
        <Modal title="清空播放历史" onClose={() => setConfirm(false)}>
          <div style={css({ display: 'flex', flexDirection: 'column', gap: 24 })}>
            <span style={css(font(), { color: muted })}>将清除此设备上的全部播放记录。</span>
            <div style={css({ display: 'flex', flexDirection: mobile() ? 'column' : 'row', alignItems: mobile() ? 'stretch' : 'center', justifyContent: 'flex-end', gap: 12 })}>
              <TextButton title="取消" variant="secondary" onPress={() => setConfirm(false)} />
              <TextButton
                title="清空记录"
                variant="destructive"
                onPress={() => {
                  historyStore.clearPlayHistory()
                  setConfirm(false)
                }}
              />
            </div>
          </div>
        </Modal>
      </Show>
    </div>
  )
}
