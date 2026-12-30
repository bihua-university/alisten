import { createSignal } from 'solid-js'

export const [uiFontSize, setUiFontSize] = createSignal(14)
export const [performanceRevision, setPerformanceRevision] = createSignal(0)
export const [windowSize, setWindowSize] = createSignal({
  width: typeof window === 'undefined' ? 1280 : window.innerWidth,
  height: typeof window === 'undefined' ? 800 : window.innerHeight,
})

export const [systemReducedMotion, setSystemReducedMotion] = createSignal(
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
)

if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => {
    setWindowSize({ width: window.innerWidth, height: window.innerHeight })
  })
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  motionQuery.addEventListener('change', event => setSystemReducedMotion(event.matches))
}

export function reduceMotion(): boolean {
  return systemReducedMotion()
}
