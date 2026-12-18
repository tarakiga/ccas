/**
 * The Bottlenecks read model, `GET /workspaces/{id}/insights` (`InsightsOut`).
 * The sidebar's overdue badge reads the same query, so both share one request.
 */
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '../client'
import type { ItemPage } from './items'

export interface InsightsStats {
  on_time_by_step: number | null
  on_time_by_item: number | null
  goal_percent: number
  avg_delay_days: number | null
  overdue_steps: number
  overdue_items: number
  with_management: number
  open_steps: number
  open_items: number
  due_within_2_days: number
  waiting_external_steps: number
  waiting_external_days: number
}

export interface StageLoad {
  key: string
  name: string
  waiting: number
  overdue: number
  department_names: string[]
}

export interface DepartmentInsight {
  id: string
  name: string
  open: number
  overdue: number
  on_time_percent: number | null
  avg_delay_days: number | null
}

export interface SlowStep {
  step_id: string
  key: string
  name: string
  critical: boolean
  department_name: string
  role_name: string
  target_days: number
  avg_overrun_days: number
  waiting: number
  overdue: number
}

export interface OverdueStep {
  instance_id: string
  item_id: string
  item_reference: string
  item_values: Record<string, unknown>
  step_name: string
  department_id: string
  department_name: string
  owner_person_id: string | null
  owner_name: string | null
  owner_source: string
  branch_id: string
  overdue_days: number
  level: number
  waiting_cap_passed: boolean
}

export interface HoldUp {
  step_name: string
  department_name: string
  count: number
}

export interface BranchInsight {
  branch_id: string
  open_items: number
  overdue_steps: number
  on_time_percent: number | null
  avg_delay_days: number | null
  biggest_hold_up: HoldUp | null
}

export interface Insights {
  stats: InsightsStats
  stages: StageLoad[]
  departments: DepartmentInsight[]
  slowest_steps: SlowStep[]
  overdue: OverdueStep[]
  /** Filled only with no branch filter and two or more branches. */
  branches: BranchInsight[]
}

export const insightsKey = (workspaceId: string, branchId: string | null) =>
  ['ws', workspaceId, 'insights', branchId] as const

export const getInsights = (workspaceId: string, branchId: string | null) =>
  apiFetch<Insights>(`/workspaces/${workspaceId}/insights`, { query: { branch_id: branchId } })

export function useInsights(workspaceId: string, branchId: string | null) {
  return useQuery({
    queryKey: insightsKey(workspaceId, branchId),
    queryFn: () => getInsights(workspaceId, branchId),
  })
}

/**
 * How many items the workspace has in any status and branch. Only asked for
 * when nothing is open, to tell a new workspace (first run) from a quiet one.
 */
export function useItemCount(workspaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['ws', workspaceId, 'items', 'count'] as const,
    queryFn: () => apiFetch<ItemPage>(`/workspaces/${workspaceId}/items`, { query: { page_size: 1 } }),
    select: (page) => page.total,
    enabled,
  })
}
