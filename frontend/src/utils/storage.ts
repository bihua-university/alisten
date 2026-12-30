const fallback = new Map<string, string>()

function backend(): Storage | null {
  try {
    return window.localStorage
  }
  catch {
    return null
  }
}

export async function hydrateStorage() {
  backend()
}

export const localStorage = {
  getItem(key: string): string | null {
    const store = backend()
    if (store) {
      try {
        return store.getItem(key)
      }
      catch {}
    }
    return fallback.get(key) ?? null
  },
  setItem(key: string, value: string) {
    const text = String(value)
    fallback.set(key, text)
    try {
      backend()?.setItem(key, text)
    }
    catch (error) {
      console.warn('保存本地设置失败:', error)
    }
  },
  removeItem(key: string) {
    fallback.delete(key)
    try {
      backend()?.removeItem(key)
    }
    catch (error) {
      console.warn('移除本地设置失败:', error)
    }
  },
}

export async function hydrateStorageKey(key: string) {
  return localStorage.getItem(key)
}
