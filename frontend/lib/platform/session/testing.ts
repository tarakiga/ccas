/**
 * A signed-in session for component tests. Not used by the app.
 */
import { createElement, type ReactNode } from 'react'
import type { Branch, Me, Organisation, Workspace } from '../api/types'
import { orgFormat } from '../format'
import type { Level } from '../permissions'
import { SessionContext, type Session } from './context'

export function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'w1',
    name: 'Shipments',
    template_code: 'starter',
    template_version: 1,
    item_label: 'Shipments',
    item_one: 'shipment',
    reference_prefix: 'SHP',
    branch_ids: [],
    modules: [],
    archived_at: null,
    ...overrides,
  }
}

export function makeBranch(overrides: Partial<Branch> = {}): Branch {
  return { id: 'b1', name: 'Muscat', city: 'Muscat', kind: 'office', archived_at: null, ...overrides }
}

export function makeSession(o: { level?: Level; session?: Partial<Session>; me?: Partial<Me> } = {}): Session {
  const level = o.level ?? '2'
  const organisation: Organisation = {
    id: 'o1',
    name: 'Meridian Group',
    display_name: 'Meridian',
    subdomain: 'meridian',
    tagline: 'Logistics',
    logo_url: null,
    colours: { brand: '#0066FF' },
    time_zone: 'UTC',
    working_week: [0, 1, 2, 3, 4],
    settings: {},
  }
  const workspace = o.session?.workspace ?? makeWorkspace()
  const me: Me = {
    id: 'p1',
    email: 'sam@m.test',
    full_name: 'Sam Rivera',
    role_id: 'r1',
    branch_id: null,
    status: 'active',
    away_from: null,
    away_until: null,
    stand_in_person_id: null,
    successor_person_id: null,
    level,
    organisation_id: 'o1',
    preferences: { theme: 'system', email_alerts: true },
    ...o.me,
  }
  const optionLists = o.session?.optionLists ?? []
  return {
    me,
    organisation,
    format: orgFormat(organisation, workspace),
    workspaces: [workspace],
    workspace,
    setWorkspaceId: () => undefined,
    branchId: null,
    setBranchId: () => undefined,
    branches: [makeBranch()],
    departments: [],
    roles: [],
    optionLists,
    optionByKey: (key: string) => optionLists.find((l) => l.key === key),
    level,
    ...o.session,
  }
}

export function SessionWrapper({ session, children }: { session: Session; children: ReactNode }) {
  return createElement(SessionContext.Provider, { value: session }, children)
}
