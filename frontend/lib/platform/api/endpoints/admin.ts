/**
 * The audit trail (`GET /audit`, `GET /audit/actions`) and the signed-in person's own settings
 * (`PUT /me/preferences`, `POST /me/password-reset`).
 *
 * Request bodies are checked against zod schemas that mirror the API's request
 * models (backend/app/platform/api/schemas.py: `PreferencesIn`) and the
 * service's rules (`org/people.set_preferences`: the theme is light, dark or
 * system; email alerts are on or off).
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { THEMES } from '../../theme'
import { apiFetch } from '../client'
import type { Me } from '../types'

// --- Audit trail -----------------------------------------------------------------------------

/** One changed value in an audit entry. Values are whatever the API stored: text, numbers, flags or lists. */
export interface AuditChange {
  field: string
  before: unknown
  after: unknown
}

/** `AuditEntryOut`. `backdated` marks a completion dated before the day it was recorded. */
export interface AuditEntry {
  id: string
  at: string
  actor_person_id: string | null
  actor_label: string
  area: string
  entity: string
  entity_id: string | null
  entity_label: string
  action: string
  changes: AuditChange[]
  reason: string | null
  workspace_id: string | null
  backdated: boolean
}

/** `AuditPage`. */
export interface AuditPage {
  items: AuditEntry[]
  total: number
  page: number
  page_size: number
}

export const AUDIT_PAGE_SIZE = 50

export interface AuditFilters {
  /** Matches who, the record or its id (the API ignores case). Blank for all. */
  q: string
  /** An exact action, or null for all. */
  action: string | null
  page: number
}

export const auditKeys = {
  all: ['audit'] as const,
  list: (f: AuditFilters) => ['audit', f.q, f.action, f.page] as const,
}

export const getAudit = (f: AuditFilters) =>
  apiFetch<AuditPage>('/audit', {
    query: { q: f.q || undefined, action: f.action ?? undefined, page: f.page, page_size: AUDIT_PAGE_SIZE },
  })

/** One page of the audit trail. While the filters or the page change, the previous rows stay. */
export function useAudit(filters: AuditFilters, enabled = true) {
  return useQuery({
    queryKey: auditKeys.list(filters),
    queryFn: () => getAudit(filters),
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** Every action recorded in this organisation, sorted (`GET /audit/actions`): the action filter's choices. */
export function useAuditActions(enabled = true) {
  return useQuery({
    queryKey: [...auditKeys.all, 'actions'] as const,
    queryFn: () => apiFetch<string[]>('/audit/actions'),
    enabled,
    staleTime: 60_000,
  })
}

// --- The signed-in person ----------------------------------------------------------------------

export const preferencesBody = z
  .strictObject({
    theme: z.enum(THEMES).optional(),
    email_alerts: z.boolean().optional(),
  })
  .refine((b) => b.theme !== undefined || b.email_alerts !== undefined, { error: 'Nothing to change' })

export type PreferencesBody = z.infer<typeof preferencesBody>

/** Changes the given preferences; the others keep their value. Replies with the person. */
export const putPreferences = (body: PreferencesBody) =>
  apiFetch<Me>('/me/preferences', { method: 'PUT', body: preferencesBody.parse(body) })

/** Asks the identity provider to email the person a link to set a new password. 202 with no body. */
export const requestPasswordReset = () => apiFetch<void>('/me/password-reset', { method: 'POST' })
