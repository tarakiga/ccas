/**
 * Auth0 sign-in for the browser. Organisation hosts sign in to the
 * organisation's identity-provider organisation; staff sign-in omits it.
 */
import { Auth0Client } from '@auth0/auth0-spa-js'
import type { AuthClient, AuthConfig } from './index'
import { safeReturnTo } from './returnTo'

type AppState = { returnTo?: string }

export function createAuth0Auth(config: AuthConfig): AuthClient {
  let instance: Auth0Client | null = null

  function client(): Auth0Client {
    if (!instance) {
      const origin = window.location.origin
      instance = new Auth0Client({
        domain: process.env.NEXT_PUBLIC_AUTH0_DOMAIN ?? '',
        clientId: process.env.NEXT_PUBLIC_AUTH0_CLIENT_ID ?? '',
        useRefreshTokens: true,
        cacheLocation: 'localstorage',
        authorizationParams: {
          audience: process.env.NEXT_PUBLIC_AUTH0_AUDIENCE,
          redirect_uri: `${origin}/sign-in/callback`,
          ...(!config.staff && config.organizationId ? { organization: config.organizationId } : {}),
        },
      })
    }
    return instance
  }

  return {
    async signIn(o) {
      await client().loginWithRedirect<AppState>({ appState: { returnTo: o?.returnTo } })
    },
    async handleCallback() {
      const result = await client().handleRedirectCallback<AppState>()
      return safeReturnTo(result.appState?.returnTo)
    },
    async signOut() {
      await client().logout({ logoutParams: { returnTo: `${window.location.origin}/sign-in` } })
    },
    async getToken() {
      try {
        return (await client().getTokenSilently()) ?? null
      } catch {
        // No session (login_required and the like): the API answers 401 and sign-in starts.
        return null
      }
    },
  }
}
