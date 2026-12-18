/**
 * Development sign-in. The token comes from `POST /dev/token` (only served when
 * the API runs with DEBUG and DEV_AUTH_SECRET) and lives in sessionStorage.
 */
import { apiFetch } from '../api/client'
import type { DevTokenOut } from '../api/types'
import { assignLocation } from '../navigation'
import type { AuthClient } from './index'
import { safeReturnTo } from './returnTo'

export const DEV_TOKEN_KEY = 'platform.devToken'

function storage(): Storage | null {
  return typeof window === 'undefined' ? null : window.sessionStorage
}

export async function devSignIn(email: string): Promise<void> {
  const { access_token } = await apiFetch<DevTokenOut>('/dev/token', { method: 'POST', body: { email } })
  storage()?.setItem(DEV_TOKEN_KEY, access_token)
}

export function createDevAuth(): AuthClient {
  return {
    async signIn(o) {
      const returnTo = o?.returnTo
      assignLocation(returnTo ? `/sign-in?returnTo=${encodeURIComponent(returnTo)}` : '/sign-in')
    },
    async handleCallback() {
      const params = new URLSearchParams(window.location.search)
      return safeReturnTo(params.get('returnTo'))
    },
    async signOut() {
      storage()?.removeItem(DEV_TOKEN_KEY)
      assignLocation('/sign-in')
    },
    async getToken() {
      return storage()?.getItem(DEV_TOKEN_KEY) ?? null
    },
  }
}
