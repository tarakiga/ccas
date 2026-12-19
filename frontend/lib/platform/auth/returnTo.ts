/**
 * Where sign-in may send the user afterwards. Kept apart from `index.ts` so the
 * auth clients can use it without importing the module that creates them.
 */

/** Where to go after sign-in when nothing else is asked for. */
export const DEFAULT_RETURN_TO = '/insights/bottlenecks'

// C0 control characters and DEL: browsers drop tab, CR and LF from URLs, so
// "/\t/evil.example" would become "//evil.example".
const CONTROL = /[\u0000-\u001F\u007F]/

/**
 * Only same-origin paths are followed after sign-in: a single leading `/`, no
 * control characters, and the URL it resolves to has this page's origin.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || CONTROL.test(value)) return DEFAULT_RETURN_TO
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return DEFAULT_RETURN_TO
  const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin
  try {
    if (new URL(value, origin).origin !== origin) return DEFAULT_RETURN_TO
  } catch {
    return DEFAULT_RETURN_TO
  }
  return value
}
