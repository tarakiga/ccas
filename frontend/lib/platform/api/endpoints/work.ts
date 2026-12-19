/**
 * My work and alerts: `GET /workspaces/{id}/my-work`, `GET /workspaces/{id}/unowned`,
 * `GET /alerts` and `POST /alerts/{id}/acknowledge`.
 *
 * Every key sits under `['ws', workspaceId]`, so a step action or an
 * acknowledgement that invalidates that prefix refreshes these lists, the bell
 * and the sidebar's insights together.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../client'

/** One open or waiting step (`WorkRowOut`). Most overdue first, as the API sorts them. */
export interface WorkRow {
  instance_id: string
  item_id: string
  item_reference: string
  item_values: Record<string, unknown>
  branch_id: string
  step_id: string
  step_name: string
  department_id: string
  department_name: string
  owner_person_id: string | null
  owner_name: string | null
  owner_source: string
  /** A date (`YYYY-MM-DD`). */
  target_date: string | null
  overdue_days: number
  /** The escalation ladder level: 0 not escalated, then 1 to 4. */
  level: number
  waiting: boolean
  waiting_party_label: string | null
  waiting_expected_on: string | null
  status: 'open' | 'waiting' | 'rework'
  /**
   * The instance's own step definition (its workflow version). Publishing a
   * workflow gives steps new ids, so these, not the published workflow, decide
   * what may be done with the row.
   */
  step_key: string
  owner_role_id: string
  alternate_role_id: string | null
  optional: boolean
  automatic: boolean
  kit: string | null
  lock_version: number
}

/** `mine`: my steps. `department`: my role's department. `all`: every step (level 3, admin, auditor). */
export type WorkScope = 'mine' | 'department' | 'all'

export interface WorkFilter {
  scope: WorkScope
  departmentId: string | null
  branchId: string | null
}

export const workKey = (workspaceId: string, { scope, departmentId, branchId }: WorkFilter) =>
  ['ws', workspaceId, 'my-work', scope, departmentId, branchId] as const

export const getWork = (workspaceId: string, { scope, departmentId, branchId }: WorkFilter) =>
  apiFetch<WorkRow[]>(`/workspaces/${workspaceId}/my-work`, {
    query: { scope, department_id: departmentId, branch_id: branchId },
  })

/** Keeps the last rows on screen while another scope, department or branch loads. */
export function useWork(workspaceId: string, filter: WorkFilter) {
  return useQuery({
    queryKey: workKey(workspaceId, filter),
    queryFn: () => getWork(workspaceId, filter),
    placeholderData: keepPreviousData,
  })
}

/** Open steps nobody owns. Administrators only (the API refuses everyone else). */
export function useUnowned(workspaceId: string, branchId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['ws', workspaceId, 'unowned', branchId] as const,
    queryFn: () => apiFetch<WorkRow[]>(`/workspaces/${workspaceId}/unowned`, { query: { branch_id: branchId } }),
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** `AlertOut`: one escalation alert sent to the signed-in person. */
export interface AlertRow {
  id: string
  instance_id: string
  item_id: string
  level: number
  opened_at: string
  created_at: string
  acknowledged_at: string | null
  item_reference: string
  step_name: string
  department_name: string
  owner_name: string | null
  overdue_days: number
  branch_id: string
  acknowledged_by_me: boolean
  /** The step instance's status: pending, open, waiting_external, done or skipped. */
  step_status: string
}

/** The bell's query: unread alerts in the workspace, every branch. */
export const unreadAlertsKey = (workspaceId: string) => ['ws', workspaceId, 'alerts', 'unread'] as const

export function useUnreadAlerts(workspaceId: string) {
  return useQuery({
    queryKey: unreadAlertsKey(workspaceId),
    queryFn: () => apiFetch<AlertRow[]>('/alerts', { query: { workspace_id: workspaceId, unread_only: true } }),
  })
}

export const alertsKey = (workspaceId: string, branchId: string | null) =>
  ['ws', workspaceId, 'alerts', 'all', branchId] as const

/** Every alert in the workspace, read and unread, newest first. The level filter works on these rows. */
export function useAlerts(workspaceId: string, branchId: string | null) {
  return useQuery({
    queryKey: alertsKey(workspaceId, branchId),
    queryFn: () =>
      apiFetch<AlertRow[]>('/alerts', {
        query: { workspace_id: workspaceId, branch_id: branchId, unread_only: false },
      }),
    placeholderData: keepPreviousData,
  })
}

export const acknowledgeAlert = (alertId: string) =>
  apiFetch<AlertRow>(`/alerts/${alertId}/acknowledge`, { method: 'POST' })

/**
 * Acknowledges one or more alerts, one request each. Each reply replaces its
 * row at once; when all are done, everything under `['ws', id]` is refreshed
 * (the bell, the alert lists and the sidebar's insights).
 */
export function useAcknowledge(workspaceId: string, branchId: string | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (alertIds: string[]) => {
      for (const id of alertIds) {
        const updated = await acknowledgeAlert(id)
        client.setQueryData<AlertRow[]>(alertsKey(workspaceId, branchId), (rows) =>
          rows?.map((r) => (r.id === updated.id ? updated : r)),
        )
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['ws', workspaceId] }),
  })
}

/** Today's date (`YYYY-MM-DD`) in the organisation's time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** Whole calendar days from `from` to `to` (both `YYYY-MM-DD`); null when either cannot be read. */
export function daysBetween(from: string, to: string): number | null {
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b)) return null
  return Math.round((b - a) / 86_400_000)
}
