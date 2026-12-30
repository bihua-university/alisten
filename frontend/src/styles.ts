export type StyleObject = Record<string, string | number | undefined | null>
export type StyleInput = string | StyleObject | null | undefined | false | StyleInput[]
export type ViewStyle = StyleInput
export type TextStyle = StyleInput

const unitless = new Set([
  'opacity',
  'flex',
  'flex-grow',
  'flex-shrink',
  'z-index',
  'font-weight',
  'aspect-ratio',
  'order',
  'orphans',
  'widows',
])

function toKebab(key: string): string {
  if (key.startsWith('--'))
    return key
  if (key.startsWith('Webkit'))
    return `-webkit-${key.slice(6).replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`
  return key.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)
}

function toValue(prop: string, value: string | number): string {
  if (typeof value === 'number')
    return unitless.has(prop) || value === 0 ? String(value) : `${value}px`
  if (!unitless.has(prop) && /^-?\d+(?:\.\d+)?$/.test(value.trim()) && prop !== 'line-height' && prop !== 'font-weight')
    return `${value}px`
  return value
}

function collect(input: StyleInput, out: Record<string, string | number>) {
  if (!input)
    return
  if (typeof input === 'string') {
    for (const part of input.split(';')) {
      const idx = part.indexOf(':')
      if (idx > 0)
        out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim()
    }
    return
  }
  if (Array.isArray(input)) {
    for (const item of input)
      collect(item, out)
    return
  }
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || typeof value === 'boolean' || value === '')
      continue
    switch (key) {
      case 'paddingHorizontal':
        out['padding-left'] = value
        out['padding-right'] = value
        break
      case 'paddingVertical':
        out['padding-top'] = value
        out['padding-bottom'] = value
        break
      case 'marginHorizontal':
        out['margin-left'] = value
        out['margin-right'] = value
        break
      case 'marginVertical':
        out['margin-top'] = value
        out['margin-bottom'] = value
        break
      case 'numberOfLines': {
        const lines = Number(value)
        out.overflow = 'hidden'
        if (lines === 1) {
          out['text-overflow'] = 'ellipsis'
          out['white-space'] = 'nowrap'
        }
        else if (lines > 1) {
          out.display = '-webkit-box'
          out['-webkit-line-clamp'] = lines
          out['-webkit-box-orient'] = 'vertical'
        }
        break
      }
      case 'placeholderColor':
      case 'tintColor':
        break
      case 'borderWidth':
        out['border-width'] = value
        out['border-style'] = 'solid'
        break
      case 'borderTopWidth':
      case 'borderBottomWidth':
      case 'borderLeftWidth':
      case 'borderRightWidth': {
        const side = key.slice(6, -5).toLowerCase()
        out[`border-${side}-width`] = value
        out[`border-${side}-style`] = 'solid'
        break
      }
      case 'fontVariant':
        out['font-variant-numeric'] = String(value) === 'tabular-nums' ? 'tabular-nums' : String(value)
        break
      case 'translate':
      case 'scale':
      case 'scaleX':
      case 'scaleY':
        out[key] = value
        break
      default:
        out[toKebab(key)] = value as string | number
    }
  }
}

export function css(...inputs: StyleInput[]): string {
  const merged: Record<string, string | number> = {}
  for (const input of inputs)
    collect(input, merged)
  const parts: string[] = []
  const transforms: string[] = []
  if (merged.transform) {
    transforms.push(String(merged.transform))
    delete merged.transform
  }
  if (merged.translate) {
    const t = Array.isArray(merged.translate) ? merged.translate : [merged.translate, 0]
    const unit = (n: unknown) => typeof n === 'number' ? `${n}px` : String(n)
    transforms.push(`translate(${unit(t[0])}, ${unit(t[1] ?? 0)})`)
    delete merged.translate
  }
  if (merged.scale !== undefined) {
    const s = Array.isArray(merged.scale) ? merged.scale : [merged.scale, merged.scale]
    transforms.push(`scale(${s[0]}, ${s[1]})`)
    delete merged.scale
  }
  if (merged.scaleX !== undefined) {
    transforms.push(`scaleX(${merged.scaleX})`)
    delete merged.scaleX
  }
  if (merged.scaleY !== undefined) {
    transforms.push(`scaleY(${merged.scaleY})`)
    delete merged.scaleY
  }
  if (transforms.length)
    merged.transform = transforms.join(' ')
  for (const [prop, value] of Object.entries(merged)) {
    if (value === '' || value === undefined || value === null)
      continue
    parts.push(`${prop}:${toValue(prop, value)}`)
  }
  return parts.join(';')
}
