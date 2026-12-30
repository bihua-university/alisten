import { applyWebConfig } from './config'

export async function hydrateRuntime() {
  applyWebConfig({
    VITE_WS_URL: import.meta.env.VITE_WS_URL,
    VITE_API_URL: import.meta.env.VITE_API_URL,
    VITE_APP_NAME: import.meta.env.VITE_APP_NAME,
  })
  const injected = (globalThis as { __ALISTEN_CONFIG__?: Parameters<typeof applyWebConfig>[0] }).__ALISTEN_CONFIG__
  if (injected)
    applyWebConfig(injected)
}

export function supportsBrowserPlayback() {
  return true
}

export function getLocation() {
  return new URL(window.location.href)
}

export function setDocumentTitle(title: string) {
  document.title = title
}

export function reloadApp() {
  window.location.reload()
}

export async function navigateApp(url: URL) {
  window.location.replace(url.href)
}

export async function replaceLocation(url: URL) {
  window.history.replaceState(null, '', url.href)
}

export async function shareRoom(title: string, url: string) {
  if (navigator.share) {
    await navigator.share({ title, text: '来和我一起听歌吧！', url })
    return 'shared'
  }
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(url)
    return 'copied'
  }
  window.prompt('复制房间链接', url)
  return 'prompted'
}

export async function downloadText(filename: string, contents: string, type: string) {
  const blob = new Blob([contents], { type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function onHostEvent(event: string, listener: (payload: any) => void): () => void {
  switch (event) {
    case 'app.online': {
      const handler = () => listener({})
      window.addEventListener('online', handler)
      return () => window.removeEventListener('online', handler)
    }
    case 'app.offline': {
      const handler = () => listener({})
      window.addEventListener('offline', handler)
      return () => window.removeEventListener('offline', handler)
    }
    case 'app.pageshow': {
      const handler = (e: PageTransitionEvent) => listener({ persisted: e.persisted })
      window.addEventListener('pageshow', handler)
      return () => window.removeEventListener('pageshow', handler)
    }
    default:
      return () => {}
  }
}
