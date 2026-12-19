/**
 * Items in a workspace. Task 9 adds the header search, Task 14 the published
 * workflow; the list and item page follow in later tasks.
 */
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '../client'
import type { Step } from '../types'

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
