import type { Source } from '@/types/livehouse-protocol'

export function songWebUrl(source: Source, id: string): string | undefined {
  switch (source) {
    case 'netease': return `https://music.163.com/#/song?id=${encodeURIComponent(id)}`
    case 'qq': return `https://y.qq.com/n/ryqq/songDetail/${encodeURIComponent(id)}`
    case 'kuwo': return undefined
  }
}
