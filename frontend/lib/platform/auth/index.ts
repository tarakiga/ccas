/**
 * Browser sign-in. `NEXT_PUBLIC_AUTH_MODE=dev` uses development tokens from
 * `POST /dev/token`; anything else uses Auth0 (`@auth0/auth0-spa-js`).
 */
import { createAuth0Auth } from './auth0'
import { createDevAuth } from './dev'

export interface AuthClient {
  signIn(o?: { returnTo?: string }): Promise<void>
  /** Finish a sign-in redirect; resolves to the path to return to. */
  handleCallback(): Promise<string>
  signOut(): Promise<void>
  getToken(): Promise<string | null>
}

export interface AuthConfig {
  /** The identity provider's organisation id; null on the staff host. */
  organizationId: string | null
  staff: boolean
}

export { DEFAULT_RETURN_TO, safeReturnTo } from './returnTo'

/** `signIn` was called before `configureAuth` (Auth0 needs the organisation first). */
export class AuthNotConfiguredError extends Error {
  constructor() {
    super('Sign-in started before the organisation was known')
    this.name = 'AuthNotConfiguredError'
  }
}

let config: AuthConfig = { organizationId: null, staff: false }
let configured = false
let client: AuthClient | null = null

/** Called by SessionProvider once the public organisation is known, before any sign-in. */
export function configureAuth(o: AuthConfig): void {
  config = { organizationId: o.organizationId, staff: o.staff }
  configured = true
  client = null
}

export function isAuthConfigured(): boolean {
  return configured
}

function createClient(): AuthClient {
  const inner = process.env.NEXT_PUBLIC_AUTH_MODE === 'dev' ? createDevAuth() : createAuth0Auth(config)
  return {
    ...inner,
    // Refuse rather than sign in to the wrong (or no) identity-provider organisation.
    async signIn(o) {
      if (!configured) throw new AuthNotConfiguredError()
      return inner.signIn(o)
    },
  }
}

export function getAuth(): AuthClient {
  if (!client) client = createClient()
  return client
}
