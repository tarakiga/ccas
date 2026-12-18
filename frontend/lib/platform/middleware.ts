/**
 * Host routing for `middleware.ts`, kept free of Next imports so it can be
 * tested on its own.
 *
 * - `/` on an organisation host goes to Bottlenecks, on the staff host to
 *   `/staff`; any other host passes through (the legacy home page).
 * - `/staff` and below exist only on the staff host.
 * - The organisation screens do not exist on the staff host.
 */
import { parseHost } from './host'

export interface HostRoute {
  redirect?: string
  notFound?: boolean
}

export const ORGANISATION_HOME = '/insights/bottlenecks'
export const STAFF_HOME = '/staff'

/** Organisation screens (the app shell and its access-denied page). */
export const ORGANISATION_PREFIXES = ['/insights', '/work', '/items', '/profile', '/admin', '/no-access'] as const

function underPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + '/')
}

export function routeForHost(host: string, path: string, platformDomain: string): HostRoute {
  const kind = parseHost(host, platformDomain).kind
  if (path === '/') {
    if (kind === 'organisation') return { redirect: ORGANISATION_HOME }
    if (kind === 'staff') return { redirect: STAFF_HOME }
    return {}
  }
  if (underPrefix(path, STAFF_HOME)) return kind === 'staff' ? {} : { notFound: true }
  if (kind === 'staff' && ORGANISATION_PREFIXES.some((p) => underPrefix(path, p))) return { notFound: true }
  return {}
}
