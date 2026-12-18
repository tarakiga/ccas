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

/** Where to go after sign-in when nothing else is asked for. */
export const DEFAULT_RETURN_TO = '/insights/bottlenecks'

/** Only same-origin paths are followed after sign-in. */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return DEFAULT_RETURN_TO
  }
  return value
}

let config: AuthConfig = { organizationId: null, staff: false }
let client: AuthClient | null = null

export function configureAuth(o: AuthConfig): void {
  config = { organizationId: o.organizationId, staff: o.staff }
  client = null
}

export function getAuth(): AuthClient {
  if (!client) {
    client = process.env.NEXT_PUBLIC_AUTH_MODE === 'dev' ? createDevAuth() : createAuth0Auth(config)
  }
  return client
}
