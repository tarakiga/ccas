/**
 * Items in a workspace: the header search, the items list, one item and its
 * activity, and the published workflow.
 *
 * Every key sits under `['ws', workspaceId]` (the list and the item under
 * `['ws', workspaceId, 'items', ...]`), so a step action that invalidates the
 * workspace prefix refreshes them all.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { apiFetch } from '../client'
import type { Step, StepInstance } from '../types'

/** One open step on a list row (`OpenStepOut`). */
export interface OpenStepRow {
  instance_id: string
  step_name: string
  department_name: string
  owner_name: string | null
  overdue_days: number
  level: number
  waiting: boolean
}

export type Risk = 'low' | 'medium' | 'high' | 'critical'

/**
 * The item's status for badges, worked out by the API with the same rule as
 * the list's `due` filter: `overdue` (an open step past its target),
 * `at_risk` (one due within a day, none overdue), `open`, or `closed` (the
 * item is no longer open; `status` says done or cancelled).
 */
export type DisplayStatus = 'open' | 'at_risk' | 'overdue' | 'closed'

/** One row of `GET /workspaces/{id}/items` (`ItemRowOut`). */
export interface ItemRow {
  id: string
  reference: string
  branch_id: string
  status: string
  current_steps: string[]
  worst_level: number
  key_date: string | null
  deadline: string | null
  values: Record<string, unknown>
  days_late: number
  risk: Risk
  open_steps: OpenStepRow[]
  display_status: DisplayStatus
}

export interface ItemPage {
  items: ItemRow[]
  total: number
  page: number
  page_size: number
}

export const SEARCH_PAGE_SIZE = 6

/** The header search: up to six items matching `q` (reference, values, open steps and owners). */
export function searchItems(workspaceId: string, q: string, branchId: string | null): Promise<ItemPage> {
  return apiFetch<ItemPage>(`/workspaces/${workspaceId}/items`, {
    query: { q, page_size: SEARCH_PAGE_SIZE, branch_id: branchId },
  })
}

// --- The items list, `GET /workspaces/{id}/items` -------------------------------------------

/** `soon`: an open step due within a day and none overdue. `overdue`: an open step past its target. */
export type ItemsDue = 'soon' | 'overdue'

export interface ItemsFilter {
  branchId: string | null
  q: string
  due: ItemsDue | null
  page: number
  pageSize: number
}

export const itemsKey = (workspaceId: string, { branchId, q, due, page, pageSize }: ItemsFilter) =>
  ['ws', workspaceId, 'items', 'list', branchId, q, due, page, pageSize] as const

/** Open items only, worst escalation first, then the earliest target date. */
export const getItems = (workspaceId: string, { branchId, q, due, page, pageSize }: ItemsFilter) =>
  apiFetch<ItemPage>(`/workspaces/${workspaceId}/items`, {
    query: { status: 'open', branch_id: branchId, q: q || null, due, page, page_size: pageSize, sort: 'risk' },
  })

/** Keeps the last page on screen while another search, filter or page loads. */
export function useItems(workspaceId: string, filter: ItemsFilter) {
  return useQuery({
    queryKey: itemsKey(workspaceId, filter),
    queryFn: () => getItems(workspaceId, filter),
    placeholderData: keepPreviousData,
  })
}

/** How many open items match, for the status filter's counts (one row is fetched). */
export function useItemCount(workspaceId: string, filter: Pick<ItemsFilter, 'branchId' | 'q' | 'due'>) {
  const full: ItemsFilter = { ...filter, page: 1, pageSize: 1 }
  return useQuery({
    queryKey: itemsKey(workspaceId, full),
    queryFn: () => getItems(workspaceId, full),
    select: (page) => page.total,
    placeholderData: keepPreviousData,
  })
}

// --- One item, `GET /items/{id}` and `GET /items/{id}/activity` ------------------------------

/** A completion field of a step instance's own step (`StepFieldOut`). */
export interface StepField {
  key: string
  label: string
  type: string
  option_list_id: string | null
  position: number
  /** Whether completing the step needs a value (absent from replies before Task 17). */
  required?: boolean
}

/**
 * One step of the item (`StepInstanceOut`), with its instance's own step
 * definition (its workflow version). After a republish the published steps
 * have new ids, so the item page reads roles, flags, stage and fields from
 * here, never from the published workflow.
 */
export interface ItemStep extends StepInstance {
  waiting_since: string | null
  owner_role_id: string
  alternate_role_id: string | null
  optional: boolean
  automatic: boolean
  critical: boolean
  kit: string | null
  department_id: string
  position: number
  after_keys: string[]
  stage_key: string
  stage_name: string
  stage_position: number
  fields: StepField[]
  owner_name: string | null
  /** Days past the target, by the workspace's on-time rule; 0 unless the step is in progress. */
  overdue_days: number
  /** Set while the step is in progress after being reopened or sent back to. */
  rework_by: string | null
  rework_reason: string | null
}

/** `ItemOut`: the item with every step instance of its own workflow version. */
export interface ItemDetail {
  id: string
  workspace_id: string
  version_id: string
  reference: string
  branch_id: string
  values: Record<string, unknown>
  key_date: string | null
  key_date_changes: number
  deadline: string | null
  status: string
  created_at: string
  created_by: string | null
  steps: ItemStep[]
  display_status: DisplayStatus
  /** As on the list: from the worst escalation level of the open steps. */
  risk: Risk
  days_late: number
  /** The on-time rule's limit on key date changes; null when there is none. */
  key_date_change_limit: number | null
}

/** `AuditEntryOut`: one audit entry for the item or one of its steps. */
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
  changes: Record<string, unknown>[]
  reason: string | null
  workspace_id: string | null
}

export const itemKey = (workspaceId: string, itemId: string) => ['ws', workspaceId, 'items', 'detail', itemId] as const

export function useItem(workspaceId: string, itemId: string, enabled = true) {
  return useQuery({
    queryKey: itemKey(workspaceId, itemId),
    queryFn: () => apiFetch<ItemDetail>(`/items/${itemId}`),
    enabled,
  })
}

/** Audit entries for the item and its steps, newest first. */
export function useItemActivity(workspaceId: string, itemId: string, limit = 50) {
  return useQuery({
    queryKey: ['ws', workspaceId, 'items', 'activity', itemId, limit] as const,
    queryFn: () => apiFetch<AuditEntry[]>(`/items/${itemId}/activity`, { query: { limit } }),
  })
}

// --- The published workflow, `GET /workspaces/{id}/workflow` (`WorkflowOut`) ---------------

export interface WorkflowStage {
  id: string
  key: string
  name: string
  position: number
}

/** An item field, or (with `step_id`) a field filled in when completing that step. */
export interface WorkflowField {
  id: string
  key: string
  label: string
  type: string
  required: boolean
  group: string
  on_create: boolean
  option_list_id: string | null
  key_date: boolean
  position: number
  step_id: string | null
}

export interface Workflow {
  id: string
  workspace_id: string
  number: number
  status: string
  published_at: string | null
  stages: WorkflowStage[]
  steps: Step[]
  fields: WorkflowField[]
}

export const workflowKey = (workspaceId: string) => ['ws', workspaceId, 'workflow'] as const

export const getWorkflow = (workspaceId: string) => apiFetch<Workflow>(`/workspaces/${workspaceId}/workflow`)

/** The workspace's published workflow: its steps (for `stepActions`) and fields. Changes rarely. */
export function useWorkflow(workspaceId: string) {
  return useQuery({
    queryKey: workflowKey(workspaceId),
    queryFn: () => getWorkflow(workspaceId),
    staleTime: 5 * 60_000,
  })
}

// --- Creating and changing items ------------------------------------------------------------

/** `audit_entry.reason` is String(1000) and `manage._reason` refuses longer reasons. */
const MAX_KEY_DATE_REASON = 1000

/** `ItemCreate`: the branch and the `on_create` values (blank optional values left out). */
export const itemCreateBody = z.strictObject({
  branch_id: z.string().min(1),
  values: z.record(z.string(), z.unknown()),
})

/** `ItemEdit`: the values to change; keys left out keep their value, an empty value clears one. */
export const itemEditBody = z.strictObject({ values: z.record(z.string(), z.unknown()) })

/** `KeyDateIn`: the new date and a reason (trimmed, 1 to 1000 characters). */
export const keyDateBody = z.strictObject({
  new_date: z.iso.date(),
  reason: z.string().trim().min(1).max(MAX_KEY_DATE_REASON),
})

export type ItemCreateBody = z.infer<typeof itemCreateBody>
export type ItemEditBody = z.infer<typeof itemEditBody>
export type KeyDateBody = z.infer<typeof keyDateBody>

/** `POST /workspaces/{id}/items` (level 2 and above). Replies with the new item and its opened steps. */
export const createItem = (workspaceId: string, body: ItemCreateBody) =>
  apiFetch<ItemDetail>(`/workspaces/${workspaceId}/items`, { method: 'POST', body: itemCreateBody.parse(body) })

/** `PUT /items/{id}` (level 2 and above): the item's own values, never the key date or the branch. 409 when closed. */
export const editItem = (itemId: string, body: ItemEditBody) =>
  apiFetch<ItemDetail>(`/items/${itemId}`, { method: 'PUT', body: itemEditBody.parse(body) })

/** `PUT /items/{id}/key-date`: an administrator, or a head of a department with a step on the item, under the limit. */
export const changeKeyDate = (itemId: string, body: KeyDateBody) =>
  apiFetch<ItemDetail>(`/items/${itemId}/key-date`, { method: 'PUT', body: keyDateBody.parse(body) })
