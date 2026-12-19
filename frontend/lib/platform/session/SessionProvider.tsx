'use client'

/**
 * The platform session.
 *
 * 1. The host names the organisation (`parseHost`). A host that names none is
 *    "not found" without asking the API.
 * 2. `GET /public/organisation` gives the branding and the identity-provider
 *    organisation; `configureAuth` is called with it, and only then is
 *    `authReady` true. Signed-in calls wait for that, so sign-in (which a 401
 *    starts) always knows the organisation. `getAuth().signIn` also refuses to
 *    run before `configureAuth`.
 * 3. Outside the sign-in pages, the signed-in data loads with TanStack Query and
 *    `useSession()` becomes available to the children.
 * 4. The brand colours go on `<html>` as CSS variables, and the signed-in
 *    person's theme as the `dark` class.
 */
import { useQuery } from '@tanstack/react-query'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { StatusScreen } from '@/components/platform/session/StatusScreen'
import { ApiError } from '../api/client'
import {
  coreKeys,
  getBranches,
  getDepartments,
  getMe,
  getOptionLists,
  getOrganisation,
  getPublicOrganisation,
  getRoles,
  getWorkspaces,
} from '../api/endpoints/core'
import type { Branch, Workspace } from '../api/types'
import { configureAuth } from '../auth'
import { applyPalette, brandColour, brandPalette, sidebarStyle } from '../branding'
import { orgFormat } from '../format'
import { parseHost, platformDomain } from '../host'
import { t } from '../messages'
import { isLevel } from '../permissions'
import { isTheme, setPageTheme } from '../theme'
import { PlatformContext, SessionContext, type PlatformValue, type PublicOrgState, type Session } from './context'

export const WORKSPACE_KEY_PREFIX = 'platform.workspace.'
export const BRANCH_KEY_PREFIX = 'platform.branch.'

export function isSignInPath(pathname: string | null | undefined): boolean {
  return !!pathname && (pathname === '/sign-in' || pathname.startsWith('/sign-in/'))
}

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStored(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for this page only.
  }
}

/** 404 and other 4xx answers will not change on a retry. */
function retryUnlessClientError(failures: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status < 500) return false
  return failures < 2
}

export function pickWorkspace(workspaces: Workspace[], wanted: string | null): Workspace | null {
  const live = workspaces.filter((w) => !w.archived_at)
  return live.find((w) => w.id === wanted) ?? live[0] ?? null
}

export function pickBranch(branches: Branch[], workspace: Workspace, wanted: string | null): string | null {
  if (!wanted) return null
  const ok = branches.some(
    (b) =>
      b.id === wanted &&
      !b.archived_at &&
      (workspace.branch_ids.length === 0 || workspace.branch_ids.includes(b.id)),
  )
  return ok ? wanted : null
}

export function SessionProvider({ host, children }: { host?: string; children: ReactNode }) {
  // The host is read after mounting so the server render and the first client render match.
  const [resolvedHost, setResolvedHost] = useState<string | null>(host ?? null)
  useEffect(() => {
    setResolvedHost(host ?? window.location.host)
  }, [host])

  const hostKind = useMemo(
    () => (resolvedHost === null ? null : parseHost(resolvedHost, platformDomain())),
    [resolvedHost],
  )

  const publicQuery = useQuery({
    queryKey: coreKeys.publicOrganisation,
    queryFn: getPublicOrganisation,
    enabled: hostKind !== null && hostKind.kind !== 'none',
    retry: retryUnlessClientError,
    staleTime: Infinity,
  })

  const publicOrg: PublicOrgState = useMemo(() => {
    if (hostKind === null) return { status: 'loading' }
    if (hostKind.kind === 'none') return { status: 'not_found' }
    if (publicQuery.isError) {
      const err = publicQuery.error
      if (err instanceof ApiError && err.status === 404) return { status: 'not_found' }
      return { status: 'error', retry: () => void publicQuery.refetch() }
    }
    if (!publicQuery.data) return { status: 'loading' }
    if (publicQuery.data.kind === 'staff') return { status: 'staff' }
    return { status: 'organisation', organisation: publicQuery.data }
  }, [hostKind, publicQuery])

  // Configure auth for this host before anything can start sign-in.
  const [authReady, setAuthReady] = useState(false)
  const identityOrgId = publicOrg.status === 'organisation' ? publicOrg.organisation.identity_org_id : null
  useEffect(() => {
    if (publicOrg.status === 'organisation') {
      configureAuth({ organizationId: identityOrgId, staff: false })
      setAuthReady(true)
    } else if (publicOrg.status === 'staff') {
      configureAuth({ organizationId: null, staff: true })
      setAuthReady(true)
    }
  }, [publicOrg.status, identityOrgId])

  const pathname = usePathname() ?? (typeof window === 'undefined' ? null : window.location.pathname)
  const onSignInPage = isSignInPath(pathname)
  const wantSession = authReady && publicOrg.status === 'organisation' && !onSignInPage

  const common = { enabled: wantSession, retry: retryUnlessClientError }
  const meQ = useQuery({ queryKey: coreKeys.me, queryFn: getMe, ...common })
  const orgQ = useQuery({ queryKey: coreKeys.organisation, queryFn: getOrganisation, ...common })
  const workspacesQ = useQuery({ queryKey: coreKeys.workspaces, queryFn: getWorkspaces, ...common })
  const branchesQ = useQuery({ queryKey: coreKeys.branches, queryFn: getBranches, ...common })
  const departmentsQ = useQuery({ queryKey: coreKeys.departments, queryFn: getDepartments, ...common })
  const rolesQ = useQuery({ queryKey: coreKeys.roles, queryFn: getRoles, ...common })
  const optionListsQ = useQuery({ queryKey: coreKeys.optionLists, queryFn: getOptionLists, ...common })
  const sessionQueries = [meQ, orgQ, workspacesQ, branchesQ, departmentsQ, rolesQ, optionListsQ]

  // Brand colours: the signed-in organisation wins over the public branding. A
  // host that names no organisation never gets anyone's colours.
  const colourSource =
    orgQ.data ?? (publicOrg.status === 'organisation' ? publicOrg.organisation : null)
  const brandHex = colourSource ? brandColour(colourSource) : null
  const sidebar = colourSource ? sidebarStyle(colourSource) : null
  useEffect(() => {
    if (brandHex && sidebar) applyPalette(brandPalette(brandHex, sidebar))
  }, [brandHex, sidebar])

  // The person's theme (Profile changes it straight away as well).
  const theme = meQ.data?.preferences?.theme
  useEffect(() => {
    if (isTheme(theme)) setPageTheme(theme)
  }, [theme])

  // Workspace and branch choices, kept in localStorage.
  const subdomain = hostKind?.kind === 'organisation' ? hostKind.subdomain : null
  const workspaceKey = subdomain ? WORKSPACE_KEY_PREFIX + subdomain : null
  const [chosenWorkspace, setChosenWorkspace] = useState<string | null>(null)
  const [chosenBranches, setChosenBranches] = useState<Record<string, string | null>>({})

  const workspaces = workspacesQ.data
  const workspace = useMemo(() => {
    if (!workspaces) return null
    const wanted = chosenWorkspace ?? (workspaceKey ? readStored(workspaceKey) : null)
    return pickWorkspace(workspaces, wanted)
  }, [workspaces, chosenWorkspace, workspaceKey])

  const branches = branchesQ.data
  const branchId = useMemo(() => {
    if (!workspace || !branches) return null
    const wanted =
      workspace.id in chosenBranches ? chosenBranches[workspace.id] : readStored(BRANCH_KEY_PREFIX + workspace.id)
    return pickBranch(branches, workspace, wanted)
  }, [workspace, branches, chosenBranches])

  const setWorkspaceId = useCallback(
    (id: string) => {
      setChosenWorkspace(id)
      if (workspaceKey) writeStored(workspaceKey, id)
    },
    [workspaceKey],
  )

  const workspaceId = workspace?.id ?? null
  const setBranchId = useCallback(
    (id: string | null) => {
      if (!workspaceId) return
      setChosenBranches((prev) => ({ ...prev, [workspaceId]: id }))
      writeStored(BRANCH_KEY_PREFIX + workspaceId, id)
    },
    [workspaceId],
  )

  const session: Session | null = useMemo(() => {
    const me = meQ.data
    const organisation = orgQ.data
    const departments = departmentsQ.data
    const roles = rolesQ.data
    const optionLists = optionListsQ.data
    if (!me || !organisation || !workspaces || !workspace || !branches || !departments || !roles || !optionLists) {
      return null
    }
    if (!isLevel(me.level)) return null
    return {
      me,
      organisation,
      format: orgFormat(organisation, workspace),
      workspaces,
      workspace,
      setWorkspaceId,
      branchId,
      setBranchId,
      branches,
      departments,
      roles,
      optionLists,
      optionByKey: (key: string) => optionLists.find((l) => l.key === key),
      level: me.level,
    }
  }, [
    meQ.data,
    orgQ.data,
    workspaces,
    workspace,
    branches,
    departmentsQ.data,
    rolesQ.data,
    optionListsQ.data,
    setWorkspaceId,
    branchId,
    setBranchId,
  ])

  const platform: PlatformValue = useMemo(
    () => ({ host: hostKind, publicOrg, authReady }),
    [hostKind, publicOrg, authReady],
  )

  let body: ReactNode
  if (onSignInPage || publicOrg.status === 'staff') {
    // The sign-in pages and the staff console manage their own states.
    body = children
  } else if (publicOrg.status === 'not_found') {
    body = <StatusScreen title={t('signIn.notFound.title')} body={t('signIn.notFound.body')} />
  } else if (publicOrg.status === 'error') {
    body = <StatusScreen title={t('signIn.loadError')} action={<RetryButton onRetry={publicOrg.retry} />} />
  } else if (session) {
    body = <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
  } else {
    const failed = sessionQueries.find((q) => q.isError)
    if (failed && failed.error instanceof ApiError && failed.error.status === 401) {
      // apiFetch has started sign-in (or sent the user to the sign-in error).
      body = <StatusScreen busy title={t('session.signingIn')} />
    } else if (failed) {
      const retry = () => sessionQueries.filter((q) => q.isError).forEach((q) => void q.refetch())
      body = <StatusScreen title={t('session.error')} action={<RetryButton onRetry={retry} />} />
    } else if (meQ.data && !isLevel(meQ.data.level)) {
      body = <StatusScreen title={t('session.notSetUp.title')} body={t('session.notSetUp.body')} />
    } else if (workspaces && !workspace) {
      body = <StatusScreen title={t('session.noWorkspace.title')} body={t('session.noWorkspace.body')} />
    } else {
      body = <StatusScreen busy title={t('session.loading')} />
    }
  }

  return <PlatformContext.Provider value={platform}>{body}</PlatformContext.Provider>
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button
      type="button"
      onClick={onRetry}
      className="rounded-lg bg-[var(--brand,#0066FF)] px-4 py-2 text-sm font-medium text-[var(--brand-on,#FFFFFF)] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--brand,#0066FF)]"
    >
      {t('signIn.retry')}
    </button>
  )
}
