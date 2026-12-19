/**
 * Organisation-wide reads the session needs: the public branding (before
 * sign-in), the signed-in person and the organisation's shared lists.
 */
import { apiFetch } from '../client'
import type {
  Branch,
  Department,
  Me,
  OptionList,
  Organisation,
  PublicOrganisation,
  Role,
  Workspace,
} from '../types'

/** TanStack Query keys. One page always belongs to one host, so no organisation in the key. */
export const coreKeys = {
  publicOrganisation: ['public', 'organisation'] as const,
  me: ['me'] as const,
  organisation: ['organisation'] as const,
  workspaces: ['workspaces'] as const,
  branches: ['branches'] as const,
  departments: ['departments'] as const,
  roles: ['roles'] as const,
  optionLists: ['option-lists'] as const,
}

export const getPublicOrganisation = () => apiFetch<PublicOrganisation>('/public/organisation')
export const getMe = () => apiFetch<Me>('/me')
export const getOrganisation = () => apiFetch<Organisation>('/organisation')
export const getWorkspaces = () => apiFetch<Workspace[]>('/workspaces')
export const getBranches = () => apiFetch<Branch[]>('/branches')
export const getDepartments = () => apiFetch<Department[]>('/departments')
export const getRoles = () => apiFetch<Role[]>('/roles')
export const getOptionLists = () => apiFetch<OptionList[]>('/option-lists')
