import {
  authFetch,
  configureApiAuth,
  publicFetch,
  refreshHeaders,
  responseRefreshToken,
  storeRefreshToken,
} from '@/utils/api-client'
import { Store } from './store-base'

export interface Account {
  id: string
  subject: string
  email: string
  name: string
  avatar: string
}

interface AuthResponse {
  accessToken: string
  expiresAt: number
  user: Account
}

interface AuthState {
  account: Account | null
  expiresAt: number
  ready: boolean
}

let accessToken = ''
let refreshFlight: Promise<boolean> | null = null

async function parseResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}))
  if (!response.ok)
    throw new Error(body?.error || `请求失败 (HTTP ${response.status})`)
  return body as T
}

export class AuthStore extends Store<AuthState> {
  constructor() {
    super({ account: null, expiresAt: 0, ready: false })
  }

  get token() {
    return accessToken
  }

  /** Applies an auth response and persists the rotated refresh token. */
  private accept(response: AuthResponse, refreshToken = '') {
    const refreshed = Boolean(accessToken && accessToken !== response.accessToken)
    accessToken = response.accessToken
    if (refreshToken)
      storeRefreshToken(refreshToken)
    this.setState({ account: response.user, expiresAt: response.expiresAt, ready: true })
    if (refreshed)
      this.dispatchEvent(new Event('refreshed'))
  }

  clear() {
    accessToken = ''
    storeRefreshToken('')
    this.setState({ account: null, expiresAt: 0, ready: true })
  }

  async refresh(): Promise<boolean> {
    if (!refreshFlight) {
      refreshFlight = (async () => {
        try {
          const response = await publicFetch('/api/user/refresh', {
            method: 'POST',
            credentials: 'include',
            headers: refreshHeaders(),
          })
          if (!response.ok) {
            if (response.status === 401)
              this.clear()
            else
              this.setState({ ready: true })
            return false
          }
          this.accept(await parseResponse<AuthResponse>(response), responseRefreshToken(response))
          return true
        }
        catch {
          this.setState({ ready: true })
          return false
        }
        finally {
          refreshFlight = null
        }
      })()
    }
    return refreshFlight
  }

  async initialize() {
    if (this.state.ready || refreshFlight)
      return refreshFlight ?? undefined
    await this.refresh()
  }

  async validToken(): Promise<string> {
    if (accessToken && this.state.expiresAt - Date.now() < 30_000)
      await this.refresh()
    else if (!accessToken && !this.state.ready)
      await this.initialize()
    return accessToken
  }

  private async authenticate(path: string, body: object) {
    const response = await publicFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    })
    this.accept(await parseResponse<AuthResponse>(response), responseRefreshToken(response))
  }

  login(email: string, password: string) {
    return this.authenticate('/api/user/login', { email, password })
  }

  register(email: string, password: string, name: string) {
    return this.authenticate('/api/user/register', { email, password, name })
  }

  async logout() {
    try {
      const response = await publicFetch('/api/user/logout', {
        method: 'POST',
        credentials: 'include',
        headers: refreshHeaders(),
      })
      await parseResponse(response)
    }
    finally {
      this.clear()
    }
  }

  async updateProfile(name: string, avatar: string) {
    const response = await authFetch('/api/user/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, avatar }),
    })
    const account = await parseResponse<Account>(response)
    this.setState({ account })
  }
}

export const authStore = new AuthStore()

configureApiAuth({
  validToken: () => authStore.validToken(),
  refresh: () => authStore.refresh(),
})
