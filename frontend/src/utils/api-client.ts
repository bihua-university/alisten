import { getAppConfig } from './config'
import { applyEnvironment, environmentStorageKey } from './environment'
import { localStorage } from './storage'

/**
 * Rotating refresh token header. Cross-site frontends cannot rely on SameSite
 * cookies, so the token travels in this header on refresh/logout and comes back
 * in the same header on login/register/refresh.
 */
export const REFRESH_HEADER = 'Alisten-Refresh-Token'

const REFRESH_STORAGE_KEY = 'alisten_refresh_token'

interface AuthBridge {
  validToken: () => Promise<string>
  refresh: () => Promise<boolean>
}

let bridge: AuthBridge | null = null

/** Wires the auth store into the shared fetch helpers. */
export function configureApiAuth(value: AuthBridge) {
  bridge = value
}

export function apiURL(path: string) {
  return applyEnvironment(new URL(path, getAppConfig().api.baseUrl))
}

export function readRefreshToken(): string {
  return localStorage.getItem(environmentStorageKey(REFRESH_STORAGE_KEY)) ?? ''
}

export function storeRefreshToken(token: string) {
  const key = environmentStorageKey(REFRESH_STORAGE_KEY)
  if (token)
    localStorage.setItem(key, token)
  else
    localStorage.removeItem(key)
}

/** Refresh token returned by an auth response, empty when absent. */
export function responseRefreshToken(response: Response): string {
  return response.headers.get(REFRESH_HEADER) ?? ''
}

export function refreshHeaders(): HeadersInit {
  const token = readRefreshToken()
  return token ? { [REFRESH_HEADER]: token } : {}
}

/** Unauthenticated request helper. */
export async function publicFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return await fetch(apiURL(path), init)
}

/**
 * Authenticated request helper: attaches the access token, retries once after a
 * successful refresh on 401, and never places tokens in URLs.
 */
export async function authFetch(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const token = await bridge?.validToken() ?? ''
  const headers = new Headers(init.headers)
  if (token)
    headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(apiURL(path), { ...init, headers, credentials: 'include' })
  if (response.status === 401 && retry && bridge && await bridge.refresh())
    return authFetch(path, init, false)
  return response
}
