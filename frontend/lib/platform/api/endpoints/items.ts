/**
 * Items in a workspace. Task 9 adds the header search; the list, item page and
 * workflow hooks follow in later tasks.
 */
import { apiFetch } from '../client'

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
