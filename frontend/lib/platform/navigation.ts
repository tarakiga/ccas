/**
 * Full-page navigation, kept in one place so tests can replace it (jsdom does
 * not navigate). Use the Next router for in-app moves; these are for leaving
 * the app (sign-in) or reloading into a new session.
 */

export function assignLocation(url: string): void {
  window.location.assign(url)
}

export function replaceLocation(url: string): void {
  window.location.replace(url)
}
