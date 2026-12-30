import type { Song } from '@/types'
import { normalizeArtworkUrl } from '@/utils/artwork-url'

type MediaAction = 'play' | 'pause' | 'previoustrack' | 'nexttrack' | 'seekbackward' | 'seekforward' | 'stop'

const actionHandlers = new Map<MediaAction, (() => void) | null>()

function isSupported() {
  return typeof navigator !== 'undefined' && 'mediaSession' in navigator
}

function updateMetadata(song: Song | null) {
  if (!isSupported())
    return
  try {
    navigator.mediaSession.metadata = song
      ? new MediaMetadata({
        title: song.title,
        artist: song.artist,
        album: song.album || '未知专辑',
        artwork: normalizeArtworkUrl(song.cover) ? [{ src: normalizeArtworkUrl(song.cover)! }] : [],
      })
      : null
  }
  catch (error) {
    console.warn('更新媒体会话失败:', error)
  }
}

function setupActionHandlers(callbacks: Partial<Record<MediaAction, (() => void) | null>>) {
  if (!isSupported())
    return
  actionHandlers.clear()
  for (const [action, handler] of Object.entries(callbacks) as [MediaAction, (() => void) | null][]) {
    actionHandlers.set(action, handler)
    try {
      navigator.mediaSession.setActionHandler(action, handler ? () => actionHandlers.get(action)?.() : null)
    }
    catch {}
  }
}

function clearSession() {
  updateMetadata(null)
  if (isSupported()) {
    for (const action of actionHandlers.keys()) {
      try {
        navigator.mediaSession.setActionHandler(action, null)
      }
      catch {}
    }
  }
  actionHandlers.clear()
}

export const mediaSessionStore = {
  isSupported,
  updateMetadata,
  setupActionHandlers,
  clearSession,
}
