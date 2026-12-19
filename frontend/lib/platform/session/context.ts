import { createContext } from 'react'
import type {
  Branch,
  Department,
  Me,
  OptionList,
  Organisation,
  PublicOrganisation,
  Role,
  Workspace,
} from '../api/types'
import type { OrgFormat } from '../format'
import type { HostKind } from '../host'
import type { Level } from '../permissions'

/** The organisation named by the host, before sign-in. */
export type PublicOrgState =
  | { status: 'loading' }
  | { status: 'not_found' }
  | { status: 'error'; retry: () => void }
  | { status: 'organisation'; organisation: PublicOrganisation }
  | { status: 'staff' }

export interface PlatformValue {
  host: HostKind | null
  publicOrg: PublicOrgState
  /** True once `configureAuth` has been called for this host; sign-in may start. */
  authReady: boolean
}

export interface Session {
  me: Me
  organisation: Organisation
  format: OrgFormat
  workspaces: Workspace[]
  workspace: Workspace
  setWorkspaceId(id: string): void
  branchId: string | null
  setBranchId(id: string | null): void
  branches: Branch[]
  departments: Department[]
  roles: Role[]
  optionLists: OptionList[]
  optionByKey(key: string): OptionList | undefined
  level: Level
}

export const PlatformContext = createContext<PlatformValue | null>(null)
export const SessionContext = createContext<Session | null>(null)
