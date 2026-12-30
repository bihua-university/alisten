import type { AudioPlayer } from '@/stores/player-store'
import { createTrackedEffect, onCleanup } from 'solid-js'
import { useStore } from '@/hooks/use-store'
import { historyStore } from '@/stores/history-store'
import { mediaSessionStore } from '@/stores/media-session-store'
import { notificationStore } from '@/stores/notification-store'
import { playerStore } from '@/stores/player-store'
import { userSettingsStore } from '@/stores/user-settings-store'
import { websocketStore } from '@/stores/websocket-store'
import { getAppConfig, validateConfig } from '@/utils/config'
import { getEnvironment } from '@/utils/environment'
import { lifecycle } from '@/utils/lifecycle'
import { setDocumentTitle } from '@/utils/runtime'

export function AudioEngine() {
  const audioUrl = useStore(playerStore, state => state.audioUrl)
  const isPlaying = useStore(playerStore, state => state.isPlaying)
  const muted = useStore(playerStore, state => state.isMuted)
  const volume = useStore(playerStore, state => state.outputVolume)
  let audio: HTMLAudioElement | undefined

  const playSource: NonNullable<AudioPlayer['play']> = async (source) => {
    const element = audio
    if (!element || !source)
      return { status: 'aborted' as const }
    const expected = new URL(source, window.location.href).href
    if (!element.src || element.src !== expected)
      return { status: 'aborted' as const }
    try {
      await element.play()
      return element.isConnected && element.src === expected
        ? { status: 'playing' as const }
        : { status: 'aborted' as const }
    }
    catch (error) {
      if (!element.isConnected || element.src !== expected || (error instanceof DOMException && error.name === 'AbortError'))
        return { status: 'aborted' as const }
      return {
        status: error instanceof DOMException && error.name === 'NotAllowedError' ? 'blocked' as const : 'error' as const,
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const config = getAppConfig()
  const errors = validateConfig(config)
  if (errors.length)
    console.warn('配置错误:', errors)
  playerStore.setAudioPlayer({
    seek: (seconds) => {
      if (audio)
        audio.currentTime = seconds
    },
    play: playSource,
  })

  let lastSong: typeof playerStore.state.currentSong | undefined
  let lastStartedAtMs = 0
  let lastHistoryKey = ''
  const onPlayer = () => {
    const song = playerStore.state.currentSong
    if (song !== lastSong || playerStore.state.startedAtMs !== lastStartedAtMs) {
      const changedUrl = song?.url !== lastSong?.url
      const changedStart = playerStore.state.startedAtMs !== lastStartedAtMs
      lastSong = song
      lastStartedAtMs = playerStore.state.startedAtMs
      if (song?.url) {
        if (changedUrl)
          playerStore.handleNewSong()
        else if (changedStart)
          void playerStore.onCanPlay()
        const key = `${song.source}:${song.id}:${playerStore.state.startedAtMs}`
        if (key !== lastHistoryKey) {
          historyStore.addToPlayHistory(song)
          lastHistoryKey = key
        }
      }
      else {
        lastHistoryKey = ''
      }
    }
    const baseTitle = song ? `${song.title} - ${song.artist} | ${config.app.name}` : config.app.name
    setDocumentTitle(getEnvironment() === 'canary' ? `${baseTitle} · Canary` : baseTitle)
  }

  let lastStatus = websocketStore.state.connectionStatus
  let outageNotified = false
  const onConnection = () => {
    const status = websocketStore.state.connectionStatus
    if (status === lastStatus)
      return
    lastStatus = status
    if (status === 'connected') {
      outageNotified = false
      notificationStore.connectionSuccess()
      void userSettingsStore.syncUserSettings()
    }
    else if ((status === 'error' || status === 'reconnecting') && !outageNotified) {
      outageNotified = true
      notificationStore.connectionError('连接中断，正在自动重连')
    }
  }

  playerStore.addEventListener('change', onPlayer)
  onPlayer()
  websocketStore.addEventListener('change', onConnection)
  mediaSessionStore.setupActionHandlers({
    play: () => {
      void playerStore.requestMusicSync()
    },
    pause: () => {
      audio?.pause()
      playerStore.setState({ isPlaying: false })
    },
    nexttrack: () => {
      void playerStore.skipSong()
    },
    seekbackward: null,
    seekforward: null,
    stop: null,
    previoustrack: null,
  })

  createTrackedEffect(() => {
    const element = audio
    if (!element)
      return
    element.muted = muted()
    element.volume = Math.max(0, Math.min(1, volume()))
  })

  createTrackedEffect(() => {
    const element = audio
    if (!element)
      return
    if (!isPlaying() && !element.paused)
      element.pause()
  })

  if ('mediaSession' in navigator) {
    createTrackedEffect(() => {
      navigator.mediaSession.playbackState = isPlaying() ? 'playing' : 'paused'
    })
  }

  const progressTimer = window.setInterval(() => {
    const element = audio
    if (!element || element.paused || element.ended || lifecycle() === 'background')
      return
    playerStore.onAudioTimeUpdate(element.currentTime)
  }, 100)

  onCleanup(() => {
    clearInterval(progressTimer)
    playerStore.removeEventListener('change', onPlayer)
    websocketStore.removeEventListener('change', onConnection)
    playerStore.setState({ isPlaying: false })
    playerStore.setAudioPlayer(null)
    websocketStore.disconnect()
    mediaSessionStore.clearSession()
  })

  return (
    <audio
      data-testid="alisten-audio"
      ref={(el) => {
        audio = el
      }}
      preload="auto"
      src={audioUrl() || undefined}
      style="display:none"
      onLoadedMetadata={() => {
        const source = audioUrl()
        if (source && audio)
          void playerStore.onAudioLoad(source, audio.duration)
      }}
      onCanPlay={() => {
        if (audio)
          playerStore.setState({ isBuffering: false })
      }}
      onTimeUpdate={() => {
        if (audio && playerStore.state.isPlaying)
          playerStore.onAudioTimeUpdate(audio.currentTime)
      }}
      onWaiting={() => playerStore.setState({ isBuffering: true })}
      onPlaying={() => playerStore.setState({ isBuffering: false, isPlaying: true })}
      onPause={() => {
        if (audio && !audio.ended && audioUrl())
          playerStore.setState({ isPlaying: false })
      }}
      onError={() => {
        if (audio?.error && audio.error.code === MediaError.MEDIA_ERR_ABORTED)
          return
        if (audioUrl())
          playerStore.onAudioError({ message: audio?.error?.message || '音频加载失败' })
      }}
      onEnded={() => {
        playerStore.setState({ isPlaying: false, isBuffering: false })
        playerStore.stopProgressUpdate()
      }}
    />
  )
}
