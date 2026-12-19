'use client'

import { useContext } from 'react'
import { PlatformContext, SessionContext, type PlatformValue, type Session } from './context'

export type { PlatformValue, PublicOrgState, Session } from './context'

/** The signed-in session. Only for pages inside the app shell (not the sign-in pages). */
export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession must be used inside a signed-in SessionProvider')
  return session
}

/** The host's organisation before sign-in, and whether sign-in may start. */
export function usePlatform(): PlatformValue {
  const value = useContext(PlatformContext)
  if (!value) throw new Error('usePlatform must be used inside SessionProvider')
  return value
}
