/**
 * Sign-in loop guard. Before a sign-in redirect starts we note the time in
 * sessionStorage; a successful signed-in API call clears it. If the API still
 * answers 401 within a minute of the last attempt, the user is sent to the
 * sign-in page with an error instead of round the identity provider again.
 */

export const SIGN_IN_ATTEMPT_KEY = 'platform.signInAttempt'
export const SIGN_IN_RETRY_MS = 60_000
/** The sign-in page shows `signIn.error.signin_failed` for this. */
export const SIGN_IN_FAILED_PATH = '/sign-in?error=signin_failed'

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

export function recordSignInAttempt(now: number = Date.now()): void {
  storage()?.setItem(SIGN_IN_ATTEMPT_KEY, String(now))
}

export function clearSignInAttempt(): void {
  storage()?.removeItem(SIGN_IN_ATTEMPT_KEY)
}

/** Whether a sign-in was started less than a minute ago. */
export function recentSignInAttempt(now: number = Date.now()): boolean {
  const raw = storage()?.getItem(SIGN_IN_ATTEMPT_KEY)
  if (!raw) return false
  const at = Number(raw)
  return Number.isFinite(at) && now - at >= 0 && now - at < SIGN_IN_RETRY_MS
}
