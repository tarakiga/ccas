/**
 * The person's theme: the `dark` class on `<html>` (Tailwind's `darkMode: ['class']`).
 * "system" follows the device's colour scheme and keeps following it while applied.
 */
export type Theme = 'light' | 'dark' | 'system'

export const THEMES: readonly Theme[] = ['light', 'dark', 'system']

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value)
}

function prefersDark(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  return window.matchMedia('(prefers-color-scheme: dark)')
}

/**
 * Puts the theme on `root` straight away. Returns a function that stops
 * following the device (only "system" follows it).
 */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): () => void {
  const media = theme === 'system' ? prefersDark() : null
  const set = () => root.classList.toggle('dark', theme === 'dark' || (theme === 'system' && !!media?.matches))
  set()
  if (!media) return () => undefined
  media.addEventListener('change', set)
  return () => media.removeEventListener('change', set)
}

let stopFollowing: (() => void) | null = null

/** Applies the theme to the page, replacing whatever was applied before. */
export function setPageTheme(theme: Theme): void {
  stopFollowing?.()
  stopFollowing = applyTheme(theme)
}
