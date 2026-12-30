import type { StyleInput } from '@/styles'
import { createSignal, For, onCleanup, Show } from 'solid-js'
import { css } from '@/styles'
import { brand, compact, font, palette } from '@/theme'
import { Icon } from './icon'
import { Popover } from './ui'

export function SelectField(props: {
  label: string
  value: string
  items: readonly { value: string, title: string }[]
  onChange: (value: string) => void
  disabled?: boolean
  fullWidth?: boolean
  style?: StyleInput
}) {
  const [open, setOpen] = createSignal(false)
  const [anchorWidth, setAnchorWidth] = createSignal(0)
  const colors = palette()
  let triggerEl: HTMLButtonElement | undefined
  let listEl: HTMLDivElement | undefined

  let widthObserver: ResizeObserver | undefined
  const updateWidth = () => {
    if (triggerEl)
      setAnchorWidth(triggerEl.getBoundingClientRect().width)
  }
  onCleanup(() => widthObserver?.disconnect())

  const choose = (value: string) => {
    setOpen(false)
    if (value !== props.value)
      props.onChange(value)
  }

  const focusOption = (index: number) => {
    requestAnimationFrame(() => {
      const options = listEl?.querySelectorAll<HTMLButtonElement>('button[role="option"]')
      if (!options?.length)
        return
      const target = Math.max(0, Math.min(index, options.length - 1))
      options[target]?.focus()
    })
  }

  const selectedIndex = () => Math.max(0, props.items.findIndex(item => item.value === props.value))

  const onTriggerKeyDown = (e: KeyboardEvent) => {
    if (props.disabled)
      return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      focusOption(selectedIndex())
    }
  }

  const onListKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')
      return
    e.preventDefault()
    const options = Array.from(listEl?.querySelectorAll<HTMLButtonElement>('button[role="option"]') ?? [])
    const current = options.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? current + 1 : current - 1
    const wrapped = (next + options.length) % Math.max(1, options.length)
    options[wrapped]?.focus()
  }

  return (
    <div style={css({ width: props.fullWidth ? '100%' : undefined, minWidth: 0, maxWidth: '100%' })}>
      <button
        ref={(el) => {
          triggerEl = el
          updateWidth()
          if (typeof ResizeObserver !== 'undefined') {
            widthObserver?.disconnect()
            widthObserver = new ResizeObserver(updateWidth)
            widthObserver.observe(el)
          }
        }}
        type="button"
        role="combobox"
        aria-expanded={open() ? 'true' : 'false'}
        aria-haspopup="listbox"
        aria-label={`${props.label}，${props.items.find(item => item.value === props.value)?.title || ''}${open() ? '，已展开' : ''}`}
        disabled={props.disabled}
        onClick={() => {
          updateWidth()
          if (compact())
            (document.activeElement as HTMLElement | null)?.blur()
          setOpen(value => !value)
        }}
        onKeyDown={onTriggerKeyDown}
        style={css({
          display: 'flex',
          flexDirection: 'row',
          minHeight: compact() ? 48 : 40,
          minWidth: 128,
          width: props.fullWidth ? '100%' : undefined,
          maxWidth: '100%',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderWidth: 1,
          borderColor: open() ? brand : colors.inputBorder,
          borderRadius: 8,
          backgroundColor: colors.input,
          opacity: props.disabled ? 0.45 : 1,
          cursor: props.disabled ? 'default' : 'pointer',
        }, props.style)}
      >
        <span class="truncate" style={css(font(compact() ? 2 : 0), { flex: 1, minWidth: 0, textAlign: 'left', color: colors.foreground })}>
          {props.items.find(item => item.value === props.value)?.title}
        </span>
        <Icon name="ChevronDown" size={18} color={colors.muted} />
      </button>
      <Show when={open() && !props.disabled}>
        <Popover
          anchor={() => triggerEl}
          placement="bottom"
          align="end"
          offset={8}
          onClose={() => setOpen(false)}
          style={{
            width: Math.min(Math.max(anchorWidth(), 240), Math.max(0, window.innerWidth - 32)),
            padding: 8,
          }}
        >
          <div
            ref={(el) => {
              listEl = el
            }}
            class="scroll-y"
            role="listbox"
            aria-label={props.label}
            onKeyDown={onListKeyDown}
            style={css({ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: Math.min(344, Math.max(80, window.innerHeight * 0.5)) })}
          >
            <For each={props.items}>
              {item => (
                <button
                  type="button"
                  role="option"
                  aria-label={item.title}
                  aria-selected={item.value === props.value ? 'true' : 'false'}
                  onClick={() => choose(item.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      choose(item.value)
                    }
                  }}
                  style={css({
                    display: 'flex',
                    flexDirection: 'row',
                    minHeight: compact() ? 60 : 44,
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 16,
                    paddingHorizontal: 16,
                    paddingVertical: compact() ? 16 : 12,
                    borderRadius: 8,
                    backgroundColor: item.value === props.value ? colors.accent : 'transparent',
                    cursor: 'pointer',
                  })}
                >
                  <span class="truncate" style={css(font(compact() ? 4 : 0), { flex: 1, minWidth: 0, textAlign: 'left', color: item.value === props.value ? brand : colors.foreground, fontWeight: '500' })}>{item.title}</span>
                  <Show when={item.value === props.value}>
                    <Icon name="Check" size={20} color={brand} />
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Popover>
      </Show>
    </div>
  )
}
