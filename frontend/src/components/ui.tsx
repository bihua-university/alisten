import type { JSX } from '@solidjs/web'
import type { IconName } from './icon'
import type { StyleInput } from '@/styles'
import { Portal } from '@solidjs/web'
import { createSignal, For, onCleanup, Show } from 'solid-js'
import { performanceStore } from '@/stores/performance-store'
import { css } from '@/styles'
import { brand, compact, controlBase, foreground, motionDuration, muted, palette, subtle, surface, surfaceHover } from '@/theme'
import { normalizeArtworkUrl } from '@/utils/artwork-url'
import { Icon } from './icon'

export type { StyleInput }

export function IconButton(props: {
  icon: IconName
  label: string
  onPress?: () => void
  disabled?: boolean
  selected?: boolean
  color?: string
  size?: number
  style?: StyleInput
}) {
  return (
    <button
      type="button"
      class="ui-icon-btn"
      aria-label={props.label}
      aria-pressed={props.selected === undefined ? undefined : props.selected ? 'true' : 'false'}
      disabled={props.disabled}
      style={css({
        width: compact() ? 44 : 36,
        height: compact() ? 44 : 36,
        borderRadius: 8,
        flexShrink: 0,
      }, props.style)}
      onClick={() => props.onPress?.()}
    >
      <Icon name={props.icon} size={props.size ?? 20} color={props.color ?? (props.selected ? brand : muted)} />
    </button>
  )
}

export function AsyncIconButton(props: Omit<Parameters<typeof IconButton>[0], 'onPress'> & { onAction: () => Promise<void> }) {
  const [pending, setPending] = createSignal(false)
  return (
    <IconButton
      {...props}
      icon={pending() ? 'Ellipsis' : props.icon}
      disabled={props.disabled || pending()}
      onPress={async () => {
        if (props.disabled || pending())
          return
        setPending(true)
        try {
          await props.onAction()
        }
        finally {
          setPending(false)
        }
      }}
    />
  )
}

export function TextButton(props: {
  title: string
  onPress?: () => void
  disabled?: boolean
  selected?: boolean
  variant?: 'primary' | 'secondary' | 'ghost' | 'destructive'
  style?: StyleInput
}) {
  const variant = () => props.variant ?? 'primary'
  const colors = palette()
  const background = () => variant() === 'primary'
    ? brand
    : variant() === 'secondary'
      ? colors.surface
      : variant() === 'destructive'
        ? colors.destructiveAction
        : 'transparent'
  return (
    <button
      type="button"
      disabled={props.disabled}
      style={css(controlBase, {
        minHeight: compact() ? 44 : 36,
        minWidth: 0,
        flexShrink: 0,
        backgroundColor: background(),
        border: variant() === 'secondary' ? `1px solid ${colors.border}` : '0',
      }, props.style)}
      onClick={() => props.onPress?.()}
    >
      <span style={css({
        fontSize: `${14}px`,
        color: variant() === 'primary' ? '#122412' : variant() === 'destructive' ? '#fff5f5' : colors.foreground,
        fontWeight: '500',
        textAlign: 'center',
        whiteSpace: 'nowrap',
      })}
      >
        {props.title}
      </span>
    </button>
  )
}

export function Artwork(props: {
  src?: string
  title: string
  size?: number
  radius?: number
  fill?: boolean
  style?: StyleInput
}) {
  const [failedSrc, setFailedSrc] = createSignal<string>()
  const [loadedSrc, setLoadedSrc] = createSignal<string>()
  const url = () => normalizeArtworkUrl(props.src)
  const size = () => props.size ?? 42
  const showImage = () => !!url() && url() !== failedSrc()
  return (
    <div
      style={css({
        ...(props.fill ? { width: '100%', height: '100%' } : { width: `${size()}px`, height: `${size()}px` }),
        borderRadius: props.radius ?? 8,
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: surface,
        flexShrink: 0,
        position: 'relative',
      }, props.style)}
    >
      <Show when={showImage()} fallback={<Icon name="Music2" size={Math.round(size() * 0.55)} color={subtle} />}>
        <img
          src={url()}
          alt={props.title}
          onLoad={() => setLoadedSrc(url())}
          onError={() => setFailedSrc(url())}
          style={css({
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: url() === loadedSrc() ? 1 : 0,
            transition: 'opacity 150ms ease',
          })}
        />
      </Show>
    </div>
  )
}

export function EmptyState(props: {
  icon?: IconName
  title: string
  children?: JSX.Element
  action?: JSX.Element
}) {
  return (
    <div style={css({
      display: 'flex',
      flexDirection: 'column',
      minWidth: 0,
      maxWidth: '100%',
      minHeight: 230,
      height: '100%',
      justifyContent: 'center',
      padding: '32px 20px',
      gap: 12,
      alignItems: 'center',
    })}
    >
      <Icon name={props.icon ?? 'Music2'} size={36} color={subtle} />
      <span style={css({ maxWidth: '100%', color: foreground, fontWeight: '600', textAlign: 'center', fontSize: 18 })}>{props.title}</span>
      <Show when={props.children}>
        <div style={css({ color: muted, textAlign: 'center', maxWidth: 380, fontSize: 13, lineHeight: '20px' })}>{props.children}</div>
      </Show>
      {props.action}
    </div>
  )
}

export function Skeleton(props: { rows?: number }) {
  return (
    <div aria-label="正在加载" style={css({ paddingVertical: 8 })}>
      <For each={Array.from({ length: props.rows ?? 4 }, (_, index) => index)}>
        {() => (
          <div style={css({ display: 'flex', gap: 12, alignItems: 'center', paddingVertical: 12 })}>
            <div style={css({ width: 48, height: 48, borderRadius: 8, backgroundColor: surfaceHover })} />
            <div style={css({ flex: 1, display: 'flex', flexDirection: 'column', gap: 10 })}>
              <div style={css({ width: '55%', height: 12, borderRadius: 4, backgroundColor: surfaceHover })} />
              <div style={css({ width: '35%', height: 10, borderRadius: 4, backgroundColor: surface })} />
            </div>
          </div>
        )}
      </For>
    </div>
  )
}

function installEscape(onClose: () => void) {
  const handler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
    }
  }
  window.addEventListener('keydown', handler, true)
  onCleanup(() => window.removeEventListener('keydown', handler, true))
}

export function Modal(props: {
  title: string
  children: JSX.Element
  onClose: () => void
  open?: boolean
  wide?: boolean
  footer?: JSX.Element
  onOpen?: () => void
  onClosed?: () => void
}) {
  props.onOpen?.()
  onCleanup(() => props.onClosed?.())
  installEscape(props.onClose)
  const colors = palette()
  return (
    <Show when={props.open !== false}>
      <Portal>
        <div
          class="animate-fade-in"
          style={css({
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            backgroundColor: 'rgba(0,0,0,0.55)',
            display: 'flex',
            alignItems: compact() ? 'flex-end' : 'center',
            justifyContent: 'center',
            paddingTop: compact() ? 16 : 24,
          })}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget)
              props.onClose()
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={props.title}
            style={css({
              width: compact() ? '100%' : `min(${props.wide ? 760 : 480}px, calc(100vw - 32px))`,
              maxWidth: '100vw',
              maxHeight: compact() ? 'calc(100dvh - 16px)' : 'calc(100dvh - 48px)',
              display: 'flex',
              flexDirection: 'column',
              border: compact() ? 0 : `1px solid ${colors.border}`,
              borderRadius: compact() ? '16px 16px 0 0' : 16,
              backgroundColor: colors.popover,
              overflow: 'hidden',
              boxShadow: '0 24px 64px rgba(0,0,0,0.45)',
            })}
          >
            <div style={css({
              flexShrink: 0,
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
              padding: compact() ? '12px 20px' : '16px 24px',
              borderBottom: `1px solid ${colors.border}`,
            })}
            >
              <span style={css({ color: colors.foreground, fontWeight: '600', fontSize: 18 })}>{props.title}</span>
              <IconButton icon="X" label="关闭" color={colors.muted} onPress={props.onClose} />
            </div>
            <div
              class="scroll-y"
              style={css({
                flex: '1 1 auto',
                minHeight: 0,
                padding: compact() ? 20 : 24,
                paddingBottom: props.footer ? (compact() ? 20 : 24) : 'calc(env(safe-area-inset-bottom) + 24px)',
              })}
            >
              {props.children}
            </div>
            <Show when={props.footer}>
              <div style={css({
                flexShrink: 0,
                padding: compact() ? '16px 20px calc(env(safe-area-inset-bottom) + 16px)' : '16px 24px 24px',
                borderTop: `1px solid ${colors.border}`,
              })}
              >
                {props.footer}
              </div>
            </Show>
          </div>
        </div>
      </Portal>
    </Show>
  )
}

export function Popover(props: {
  anchor: () => HTMLElement | undefined | null
  placement?: 'bottom' | 'top'
  align?: 'start' | 'end' | 'center'
  offset?: number
  onClose: () => void
  children: JSX.Element
  style?: StyleInput
}) {
  const [position, setPosition] = createSignal<{ left: number, top: number, maxHeight: number, width?: number }>()
  let popEl: HTMLDivElement | undefined

  const updatePosition = () => {
    const anchorEl = props.anchor()
    if (!anchorEl || !popEl)
      return
    const rect = anchorEl.getBoundingClientRect()
    const offset = props.offset ?? 8
    const placement = props.placement ?? 'bottom'
    const align = props.align ?? 'start'
    const popWidth = popEl.offsetWidth
    const popHeight = popEl.offsetHeight
    let left = align === 'end' ? rect.right - popWidth : align === 'center' ? rect.left + (rect.width - popWidth) / 2 : rect.left
    left = Math.max(12, Math.min(left, window.innerWidth - popWidth - 12))
    let top = placement === 'top' ? rect.top - popHeight - offset : rect.bottom + offset
    const maxHeight = placement === 'top' ? Math.max(120, rect.top - offset - 12) : Math.max(120, window.innerHeight - rect.bottom - offset - 12)
    if (top < 12)
      top = 12
    setPosition({ left, top, maxHeight })
  }

  requestAnimationFrame(updatePosition)
  installEscape(props.onClose)

  const pointerHandler = (event: PointerEvent) => {
    const target = event.target as Node | null
    if (!target)
      return
    if (popEl?.contains(target) || props.anchor()?.contains(target))
      return
    props.onClose()
  }
  document.addEventListener('pointerdown', pointerHandler)
  window.addEventListener('resize', updatePosition)
  onCleanup(() => {
    document.removeEventListener('pointerdown', pointerHandler)
    window.removeEventListener('resize', updatePosition)
  })

  return (
    <Portal>
      <div
        ref={(el) => {
          popEl = el
          requestAnimationFrame(updatePosition)
        }}
        style={css({
          'position': 'fixed',
          'zIndex': 1100,
          'transformOrigin': `${props.align === 'end' ? 'right' : props.align === 'center' ? 'center' : 'left'} ${props.placement === 'top' ? 'bottom' : 'top'}`,
          'animationName': performanceStore.state.level === 'low' ? 'alisten-popover-fade' : 'alisten-popover-enter',
          'animationDuration': `${motionDuration(200)}ms`,
          'animationTimingFunction': 'cubic-bezier(0.22, 1, 0.36, 1)',
          'animationFillMode': 'both',
          '--popover-enter-y': `${props.placement === 'top' ? 8 : -8}px`,
          'left': position()?.left ?? -9999,
          'top': position()?.top ?? -9999,
          'visibility': position() ? 'visible' : 'hidden',
          'border': `1px solid ${palette().inputBorder}`,
          'borderRadius': 12,
          'backgroundColor': palette().popover,
          'boxShadow': '0 12px 32px rgba(0,0,0,0.36)',
          'overflowY': 'auto',
          'maxWidth': 'calc(100vw - 24px)',
          'maxHeight': position() ? `${position()!.maxHeight}px` : '70vh',
        }, props.style)}
      >
        {props.children}
      </div>
    </Portal>
  )
}

export function Input(props: {
  value?: string
  onChange?: (event: { value: string }) => void
  onSubmit?: () => void
  placeholder?: string
  masked?: boolean
  multiline?: boolean
  maxLength?: number
  disabled?: boolean
  autoFocus?: boolean
  autoCapitalize?: string
  autoCorrect?: boolean | string
  autoComplete?: string
  keyboardType?: string
  accessibilityLabel?: string
  onFocus?: () => void
  onBlur?: () => void
  returnKeyType?: string
  submitBehavior?: string
  ref?: (el: HTMLInputElement | HTMLTextAreaElement) => void
  style?: StyleInput
}) {
  const type = () => props.masked
    ? 'password'
    : props.keyboardType === 'email-address'
      ? 'email'
      : props.keyboardType === 'numeric' || props.keyboardType === 'number-pad'
        ? 'number'
        : props.keyboardType === 'phone-pad'
          ? 'tel'
          : 'text'

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.isComposing)
      return
    if (props.multiline && props.submitBehavior !== 'submit' && !event.ctrlKey && !event.metaKey)
      return
    event.preventDefault()
    if (!props.disabled)
      props.onSubmit?.()
  }

  const common = () => css({ fontSize: 16, color: foreground, background: 'transparent' }, props.style)

  return (
    <Show
      when={props.multiline}
      fallback={(
        <input
          ref={(el) => {
            props.ref?.(el)
            if (props.autoFocus)
              requestAnimationFrame(() => el.focus())
          }}
          type={type()}
          value={props.value ?? ''}
          placeholder={props.placeholder}
          disabled={props.disabled}
          maxlength={props.maxLength}
          autocapitalize={props.autoCapitalize as JSX.IntrinsicElements['input']['autocapitalize']}
          autocomplete={props.autoComplete as JSX.IntrinsicElements['input']['autocomplete']}
          aria-label={props.accessibilityLabel}
          autocorrect={props.autoCorrect === undefined ? undefined : props.autoCorrect ? 'on' : 'off'}
          spellcheck="false"
          style={common()}
          onInput={e => props.onChange?.({ value: e.currentTarget.value })}
          onKeyDown={onKeyDown}
          onFocus={() => props.onFocus?.()}
          onBlur={() => props.onBlur?.()}
        />
      )}
    >
      <textarea
        ref={(el) => {
          props.ref?.(el)
          if (props.autoFocus)
            requestAnimationFrame(() => el.focus())
        }}
        value={props.value ?? ''}
        placeholder={props.placeholder}
        disabled={props.disabled}
        maxlength={props.maxLength}
        aria-label={props.accessibilityLabel}
        style={common()}
        onInput={e => props.onChange?.({ value: e.currentTarget.value })}
        onKeyDown={onKeyDown}
        onFocus={() => props.onFocus?.()}
        onBlur={() => props.onBlur?.()}
      />
    </Show>
  )
}

export function Switch(props: {
  checked?: boolean
  onChange?: (event: { checked: boolean }) => void
  disabled?: boolean
  accessibilityLabel?: string
  trackStyle?: StyleInput
  thumbStyle?: StyleInput
  style?: StyleInput
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked ? 'true' : 'false'}
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={() => props.onChange?.({ checked: !props.checked })}
      style={css({ background: 'transparent', padding: 0, flexShrink: 0 }, props.style)}
    >
      <span style={css({
        display: 'flex',
        alignItems: 'center',
        width: 40,
        height: 24,
        padding: 2,
        borderRadius: 999,
        backgroundColor: props.checked ? brand : '#3b3b3e',
        transition: 'background-color 150ms ease',
      }, props.trackStyle)}
      >
        <span style={css({
          width: 20,
          height: 20,
          borderRadius: 999,
          backgroundColor: foreground,
          transform: `translateX(${props.checked ? 16 : 0}px)`,
          transition: 'transform 150ms ease',
        }, props.thumbStyle)}
        />
      </span>
    </button>
  )
}

export function Slider(props: {
  value?: number
  min?: number
  max?: number
  onChange?: (event: { value: number }) => void
  accessibilityLabel?: string
  style?: StyleInput
  trackStyle?: StyleInput
  indicatorStyle?: StyleInput
  rangeStyle?: StyleInput
  thumbStyle?: StyleInput
}) {
  const min = () => props.min ?? 0
  const max = () => props.max ?? 100
  const ratio = () => max() > min() ? Math.max(0, Math.min(1, ((props.value ?? 0) - min()) / (max() - min()))) : 0
  return (
    <div
      role="group"
      aria-label={props.accessibilityLabel}
      style={css({ position: 'relative', display: 'flex', alignItems: 'center', height: 24, minWidth: 60 }, props.style)}
    >
      <div style={css({ position: 'relative', width: '100%', height: 3, borderRadius: 4, backgroundColor: '#585860' }, props.indicatorStyle)}>
        <div style={css({ position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 4, backgroundColor: foreground, width: `${ratio() * 100}%` }, props.rangeStyle)} />
        <div style={css({
          position: 'absolute',
          top: '50%',
          left: `${ratio() * 100}%`,
          width: 12,
          height: 12,
          borderRadius: 999,
          backgroundColor: foreground,
          transform: 'translate(-50%, -50%)',
          pointerEvents: 'none',
        }, props.thumbStyle)}
        />
      </div>
      <input
        type="range"
        aria-label={props.accessibilityLabel}
        min={min()}
        max={max()}
        value={props.value ?? 0}
        onInput={e => props.onChange?.({ value: Number(e.currentTarget.value) })}
        style="position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;"
      />
    </div>
  )
}

export function Button(props: {
  onPress?: () => void
  disabled?: boolean
  selected?: boolean
  accessibilityLabel?: string
  role?: string
  style?: StyleInput
  focusStyle?: StyleInput
  disabledStyle?: StyleInput
  activeStyle?: StyleInput
  onLayout?: (event: { bounds: { size: { width: number, height: number } } }) => void
  children?: JSX.Element
}) {
  let observer: ResizeObserver | undefined
  onCleanup(() => observer?.disconnect())
  return (
    <button
      type="button"
      role={props.role as JSX.IntrinsicElements['button']['role']}
      aria-label={props.accessibilityLabel}
      aria-selected={props.role === 'tab' || props.role === 'option' ? (props.selected ? 'true' : 'false') : undefined}
      disabled={props.disabled}
      ref={(el) => {
        if (!props.onLayout)
          return
        observer = new ResizeObserver(() => {
          const rect = el.getBoundingClientRect()
          props.onLayout?.({ bounds: { size: { width: rect.width, height: rect.height } } })
        })
        observer.observe(el)
      }}
      style={css(props.style, props.disabled ? { opacity: 0.45 } : undefined)}
      onClick={() => props.onPress?.()}
    >
      {props.children}
    </button>
  )
}

export function Link(props: {
  href: string
  accessibilityLabel?: string
  class?: string
  style?: StyleInput
  children?: JSX.Element
}) {
  return (
    <a
      href={props.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={props.accessibilityLabel}
      class={props.class}
      style={css(props.style)}
    >
      {props.children}
    </a>
  )
}
