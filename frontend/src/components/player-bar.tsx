import { createSignal, createTrackedEffect, Show } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { playerStore } from '@/stores/player-store'
import { websocketStore } from '@/stores/websocket-store'
import { css } from '@/styles'
import { brand, compact, font, foreground, muted } from '@/theme'
import { lifecycle } from '@/utils/lifecycle'
import { formatTime } from '@/utils/time'
import { Artwork, IconButton, Slider } from './ui'

export function PlayerBar(props: {
  onLyrics: () => void
  onQueue: () => void
  onChat: () => void
  canOpenPanels: boolean
  chatOpen: boolean
  queueOpen: boolean
}) {
  const song = useStore(playerStore, state => state.currentSong)
  const volume = useStore(playerStore, state => state.volume)
  const isMuted = useStore(playerStore, state => state.isMuted)
  const manual = useStore(playerStore, state => state.needManualStartPlay)
  const connected = useStore(websocketStore, state => state.connectionStatus === 'connected')
  const [skipping, setSkipping] = createSignal(false)

  return (
    <div
      aria-label="播放器"
      style={css({
        position: 'relative',
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        height: compact() ? undefined : 104,
        minHeight: compact() ? 68 : undefined,
        gap: compact() ? 12 : 16,
        padding: compact() ? '6px 8px' : '12px 16px',
        marginHorizontal: compact() ? 8 : 0,
        marginTop: compact() ? 8 : 0,
        marginBottom: compact() ? 4 : 0,
        borderRadius: compact() ? 12 : 0,
        overflow: 'hidden',
        backgroundColor: compact() ? (song() ? '#203d43' : '#24282a') : '#000000',
        flexShrink: 0,
      })}
    >
      <button
        type="button"
        aria-label="查看专辑封面与歌词"
        onClick={props.onLyrics}
        style={css({ padding: 0, width: compact() ? 56 : 64, height: compact() ? 56 : 64, flexShrink: 0, borderRadius: compact() ? 6 : 12, background: 'transparent' })}
      >
        <Artwork src={song()?.cover} title={song()?.title || '暂无歌曲'} size={compact() ? 56 : 64} radius={compact() ? 6 : 12} />
      </button>
      <div style={css({ flex: 1, minWidth: 0, position: 'relative' })}>
        <div style={css({ paddingRight: compact() ? 0 : 112 })}>
          <div class="truncate" style={css(font(4), { color: foreground, fontWeight: '600' })}>{song()?.title || '暂无歌曲'}</div>
          <div class="truncate" style={css(font(-1), { color: compact() ? '#c1d3d5' : muted, marginTop: compact() ? 5 : 3 })}>{song()?.artist || (props.canOpenPanels ? '等待下一首歌曲' : '加入房间，一起听歌')}</div>
        </div>
        <Show when={!compact()}>
          <PlaybackProgress mobile={false} />
        </Show>
      </div>
      <div style={css({
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: compact() ? 0 : 8,
        paddingLeft: compact() ? 0 : 12,
        width: compact() ? (manual() ? 88 : 44) : undefined,
        flexShrink: 0,
      })}
      >
        <Show when={manual()}>
          <IconButton icon="Play" label="开始播放" color={brand} onPress={() => void playerStore.onCanPlay()} />
        </Show>
        <IconButton
          icon="SkipForward"
          label="投票切歌"
          color={foreground}
          size={compact() ? 18 : 20}
          style={{ borderRadius: compact() ? 0 : 8, border: 0, backgroundColor: 'transparent' }}
          disabled={!song() || !connected() || skipping()}
          onPress={async () => {
            setSkipping(true)
            try {
              await playerStore.skipSong()
            }
            finally {
              setSkipping(false)
            }
          }}
        />
        <Show when={!compact()}>
          <div style={css({ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 4 })}>
            <IconButton icon={isMuted() ? 'VolumeX' : 'Volume2'} label={isMuted() ? '取消静音' : '静音'} color={foreground} onPress={() => playerStore.toggleMute()} />
            <Slider
              value={isMuted() ? 0 : volume()}
              min={0}
              max={100}
              accessibilityLabel="音量"
              onChange={({ value }) => {
                playerStore.setVolume(value)
                if (isMuted() && value > 0)
                  playerStore.toggleMute()
              }}
              style={{ width: 90, marginRight: 16 }}
            />
            <IconButton icon="MessageCircle" label="房间聊天" selected={props.chatOpen} color={props.chatOpen ? brand : muted} disabled={!props.canOpenPanels} onPress={props.onChat} />
            <IconButton icon="ListMusic" label="待播队列" selected={props.queueOpen} color={props.queueOpen ? brand : muted} disabled={!props.canOpenPanels} onPress={props.onQueue} />
          </div>
        </Show>
      </div>
      <Show when={compact()}>
        <PlaybackProgress mobile />
      </Show>
    </div>
  )
}

function PlaybackProgress(props: { mobile: boolean }) {
  const song = useStore(playerStore, state => state.currentSong)
  const playing = useStore(playerStore, state => state.isPlaying)
  const buffering = useStore(playerStore, state => state.isBuffering)
  const positionRevision = useStore(playerStore, state => state.positionRevision)
  const [label, setLabel] = createSignal('0:00 / 0:00')
  const [elapsed, setElapsed] = createSignal(0)

  const [ratio, setRatio] = createSignal(0)
  let lastPos = 0
  let anchorPerf = performance.now()

  const render = (position: number, duration: number) => {
    const clamped = Math.max(0, Math.min(duration, position))
    setRatio(duration > 0 ? clamped / duration : 0)
    const second = Math.floor(clamped)
    setElapsed(prev => prev === second ? prev : second)
    if (!props.mobile) {
      setLabel((prev) => {
        const next = `${formatTime(clamped)} / ${formatTime(duration)}`
        return prev === next ? prev : next
      })
    }
  }

  createTrackedEffect(() => {
    positionRevision()
    const duration = (song()?.duration || 0) / 1000
    lastPos = Math.max(0, Math.min(duration, playerStore.getCurrentTime()))
    anchorPerf = performance.now()
    render(lastPos, duration)

    const active = playing() && !buffering() && lifecycle() !== 'background'
    if (!active)
      return

    let raf = 0
    let lastFrame = 0
    const update = (position?: number) => {
      if (position !== undefined)
        lastPos = position
      else
        lastPos = playerStore.getCurrentTime()
      anchorPerf = performance.now()
    }
    playerStore.registerProgressCallback(update)
    const tick = (now: number) => {
      if (now - lastFrame >= 1000 / 30) {
        lastFrame = now
        render(lastPos + (now - anchorPerf) / 1000, duration)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      playerStore.unregisterProgressCallback(update)
    }
  })

  return (
    <>
      <Show when={!props.mobile}>
        <span style={css(font(-3), { position: 'absolute', right: 0, top: 34, color: muted, textAlign: 'right', fontVariant: 'tabular-nums' })}>{label()}</span>
      </Show>
      <div
        aria-label="播放进度"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={Math.floor((song()?.duration || 0) / 1000)}
        aria-valuenow={elapsed()}
        style={css({
          position: props.mobile ? 'absolute' : 'relative',
          left: 0,
          right: 0,
          bottom: props.mobile ? 0 : undefined,
          height: 3,
          marginTop: props.mobile ? 0 : 10,
          borderRadius: props.mobile ? 0 : 4,
          overflow: 'hidden',
          backgroundColor: props.mobile ? '#ffffff26' : '#585860',
        })}
      >
        <div style={css({ height: '100%', width: '100%', backgroundColor: foreground, transformOrigin: 'left center', transform: `scaleX(${ratio()})` })} />
      </div>
    </>
  )
}
