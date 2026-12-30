import { createSignal } from 'solid-js'

type LifecycleState = 'active' | 'inactive' | 'background'

const [state, setState] = createSignal<LifecycleState>(document.hidden ? 'background' : 'active')

function syncState() {
  setState(document.hidden ? 'background' : document.hasFocus() ? 'active' : 'inactive')
}

document.addEventListener('visibilitychange', syncState)
window.addEventListener('focus', syncState)
window.addEventListener('blur', syncState)

export function lifecycle(): LifecycleState {
  return state()
}

export async function hydrateLifecycle() {
  syncState()
}
