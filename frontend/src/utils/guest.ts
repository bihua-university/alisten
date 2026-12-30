import { localStorage } from './storage'

const GUEST_ID_KEY = 'alisten_guest_id'
const GUEST_ID_PATTERN = /^[\w-]{8,64}$/

export function getGuestId(): string {
  const existing = localStorage.getItem(GUEST_ID_KEY)
  if (existing && GUEST_ID_PATTERN.test(existing))
    return existing
  const id = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '')
    : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  localStorage.setItem(GUEST_ID_KEY, id)
  return id
}

export function currentGuestName(): string {
  const raw = localStorage.getItem('alisten_nickname')
  if (!raw)
    return ''
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'string' ? parsed.trim() : ''
  }
  catch {
    return raw.trim()
  }
}
