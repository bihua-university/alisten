import { render } from '@solidjs/web'
import { hydrateLifecycle } from './utils/lifecycle'
import { hydrateRuntime } from './utils/runtime'
import { hydrateStorage } from './utils/storage'
import './styles.css'

async function start() {
  await Promise.all([hydrateRuntime(), hydrateStorage(), hydrateLifecycle()])
  const { appearanceStore } = await import('./stores/appearance-store')
  appearanceStore.applySettings()
  const { authStore } = await import('./stores/auth-store')
  const [, { App }] = await Promise.all([authStore.initialize(), import('./app')])
  const root = document.getElementById('root')
  if (!root)
    throw new Error('找不到挂载节点 #root')
  render(() => <App />, root)
}

start().catch((error) => {
  console.error('应用初始化失败:', error)
  const root = document.getElementById('root')
  if (root) {
    root.textContent = `应用初始化失败：${error instanceof Error ? error.message : String(error)}`
    root.style.color = '#f4f4f5'
    root.style.fontSize = '18px'
    root.style.display = 'flex'
    root.style.alignItems = 'center'
    root.style.justifyContent = 'center'
    root.style.padding = '32px'
  }
})
