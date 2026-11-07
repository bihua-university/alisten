import type { QueueChange, QueueItem, Source } from '@/types/livehouse-protocol'

const encoder = new TextEncoder()

function sourceOrder(source: Source): number {
  switch (source) {
    case 'netease': return 0
    case 'qq': return 1
    case 'kuwo': return 2
  }
}

export function compareQueueItems(left: QueueItem, right: QueueItem): number {
  return right.likes - left.likes
    || left.queuedAtMs - right.queuedAtMs
    || sourceOrder(left.song.source) - sourceOrder(right.song.source)
    || (left.song.id < right.song.id ? -1 : left.song.id > right.song.id ? 1 : 0)
}

export function sortQueueItems(items: QueueItem[]): QueueItem[] {
  return [...items].sort(compareQueueItems)
}

export function applyQueueChange(items: QueueItem[], change: QueueChange): QueueItem[] {
  const operation = change.operation
  let next: QueueItem[]
  switch (operation.type) {
    case 'add':
      next = [...items, operation.item]
      break
    case 'remove':
      next = items.filter(item => item.song.id !== operation.key.id || item.song.source !== operation.key.source)
      break
    case 'like':
      next = items.map(item => item.song.id === operation.key.id && item.song.source === operation.key.source
        ? { ...item, likes: operation.likes }
        : item)
      break
  }
  return sortQueueItems(next)
}

export function queueChecksum(items: QueueItem[]): string {
  let hash = 0x811C9DC5
  const byte = (value: number) => {
    hash = Math.imul(hash ^ value, 0x01000193) >>> 0
  }
  const bytes = (values: Uint8Array) => {
    for (const value of values)
      byte(value)
  }
  const u32 = (value: number) => {
    byte((value >>> 24) & 0xFF)
    byte((value >>> 16) & 0xFF)
    byte((value >>> 8) & 0xFF)
    byte(value & 0xFF)
  }
  const u64 = (value: number) => {
    u32(Math.floor(value / 0x100000000))
    u32(value)
  }

  u32(items.length)
  for (const item of items) {
    byte(sourceOrder(item.song.source))
    const id = encoder.encode(item.song.id)
    u32(id.length)
    bytes(id)
    u64(item.likes)
    u64(item.queuedAtMs)
  }
  return hash.toString(16).padStart(8, '0')
}
