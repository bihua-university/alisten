import { setColorScheme } from 'nsh'
import { localStorage } from '@/utils/storage'
import { uiFontSize } from '@/utils/ui-settings'
import { Store } from './store-base'

function loadFontSize(): number {
  try {
    const saved = JSON.parse(localStorage.getItem('alisten-appearance') || '{}')
    return Math.max(12, Math.min(18, Number(saved.fontSize) || 14))
  } catch {
    return 14
  }
}

class AppearanceStore extends Store<{ fontSize: number }> {
  constructor() {
    super({ fontSize: loadFontSize() })
  }

  applySettings() {
    setColorScheme('dark')
    uiFontSize.set(this.state.fontSize)
  }

  update(fontSize = this.state.fontSize) {
    this.setState({ fontSize: Math.max(12, Math.min(18, fontSize)) })
    this.applySettings()
    try {
      localStorage.setItem('alisten-appearance', JSON.stringify(this.state))
    } catch (error) {
      console.warn('保存外观设置失败:', error)
    }
  }
}

export const appearanceStore = new AppearanceStore()
