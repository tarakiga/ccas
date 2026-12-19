/**
 * Which organisation a host names. Same rules as the API's
 * `organisation_from_host` and `is_staff_host`: port, case and a trailing dot
 * are ignored, nested subdomains and other domains give `none`.
 */

export type HostKind = { kind: 'organisation'; subdomain: string } | { kind: 'staff' } | { kind: 'none' }

const STAFF_SUBDOMAIN = 'staff'

function normalisedHost(host: string): string {
  const h = (host || '').trim().toLowerCase()
  if (h.startsWith('[')) return '' // IPv6 literal: never an organisation
  return h.split(':', 1)[0].replace(/\.+$/, '')
}

export function parseHost(host: string, platformDomain: string): HostKind {
  const h = normalisedHost(host)
  const domain = (platformDomain || '').trim().toLowerCase().replace(/\.+$/, '')
  if (!h || !domain || !h.endsWith(`.${domain}`)) return { kind: 'none' }
  const sub = h.slice(0, -(domain.length + 1))
  if (!sub || sub.includes('.')) return { kind: 'none' }
  if (sub === STAFF_SUBDOMAIN) return { kind: 'staff' }
  return { kind: 'organisation', subdomain: sub }
}

/** `NEXT_PUBLIC_PLATFORM_DOMAIN`, default `localhost`. */
export function platformDomain(): string {
  return process.env.NEXT_PUBLIC_PLATFORM_DOMAIN || 'localhost'
}
