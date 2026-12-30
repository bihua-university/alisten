import type { Accessor } from 'solid-js'
import type { Store } from '@/stores/store-base'
import { createSignal, onCleanup } from 'solid-js'

export function useStore<T extends Record<string, any>, S>(store: Store<T>, selector: (state: T) => S): Accessor<S> {
  const [value, setValue] = createSignal<S>(selector(store.state) as never)
  const update = () => setValue(() => selector(store.state))
  store.addEventListener('change', update)
  onCleanup(() => store.removeEventListener('change', update))
  return () => value()
}
