import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/insights/metrics',
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

import type { Metrics as MetricsData } from '@/lib/platform/api/endpoints/insights'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import { Metrics } from './Metrics'
import { periodRange, todayIn } from './period'

function makeMetrics(overrides: Partial<MetricsData> = {}): MetricsData {
  const weekly = Array.from({ length: 8 }, (_, i) => ({
    week_start: `2026-11-${String(2 + i * 3).padStart(2, '0')}`,
    avg_cycle_days: 10 + i,
    on_time_by_step: 80 + i,
  }))
  return {
    on_time: {
      by_step: 82,
      by_item: 64,
      steps_on_time: 41,
      steps_measured: 50,
      items_measured: 12,
      automatic_steps: 2,
      skipped: 3,
      goal_percent: 90,
    },
    deadline: null,
    key_date_changes: { by_department: [], total: 0, unlocked: 0, items_at_limit: 0 },
    waiting: { by_reason: [], open_waiting_steps: 0, waiting_days_total: 0, passed_cap: 0 },
    rework: { sent_back_or_reopened: 1, reassigned: 2, on_behalf: 0, backdated: 1 },
    weekly,
    status_counts: { in_progress: 4, at_risk: 1, delayed: 2, completed: 9 },
    avg_delay_by_department: [{ department_name: 'Customs', days: 2.5 }],
    summary: { completed_items: 9, avg_cycle_days: 11.2, est_cost_of_delay: null, late_days: 6, cost_per_day_late: null },
    ...overrides,
  }
}

function serve(metrics: MetricsData) {
  apiFetch.mockImplementation((path: string) => {
    if (path.endsWith('/metrics')) return Promise.resolve(metrics)
    if (path.endsWith('/insights')) {
      return Promise.resolve({
        stats: {},
        stages: [],
        departments: [{ id: 'd1', name: 'Customs', open: 3, overdue: 2, on_time_percent: 60, avg_delay_days: 2 }],
        slowest_steps: [],
        overdue: [],
        branches: [],
      })
    }
    return Promise.reject(new Error(`unexpected ${path}`))
  })
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={makeSession()}>
        <Metrics />
      </SessionWrapper>
    </QueryClientProvider>,
  )
}

beforeEach(() => apiFetch.mockReset())

it('on-time by item never above by step in copy', async () => {
  serve(makeMetrics())
  renderPage()
  const card = await screen.findByRole('region', { name: 'On-time rate, measured two ways' })
  expect(within(card).getByText('82%')).toBeInTheDocument()
  expect(within(card).getByText('64%')).toBeInTheDocument()
  expect(
    within(card).getByText(
      'A shipment on which every measured step was completed on or before its target. One late step makes the shipment late, so this is always the lower number.',
    ),
  ).toBeInTheDocument()
  expect(
    within(card).getByText('41 on time out of 50 steps completed in the period, on 12 shipments, less 3 skipped.'),
  ).toBeInTheDocument()
  expect(within(card).getByText(/Goal 90%\. Neither counts automatic steps \(2 in this workflow\)/)).toBeInTheDocument()
})

it('no deadline shows admin hint', async () => {
  serve(makeMetrics({ deadline: null }))
  renderPage()
  const card = await screen.findByRole('region', { name: 'Deadline for the whole shipment' })
  expect(
    within(card).getByText(
      'This workspace has no deadline for the whole shipment, only step targets. An administrator can set one in Admin, On-time rules.',
    ),
  ).toBeInTheDocument()
})

it('deadline card shows the four rows and never a zero cost when none is set', async () => {
  serve(
    makeMetrics({
      deadline: { days: 30, cost_per_day: null, open_past: 2, open_total: 7, days_past_total: 9, cost_so_far: null, reaching_in_3_days: 1 },
    }),
  )
  renderPage()
  const card = await screen.findByRole('region', { name: 'Deadline for the whole shipment' })
  expect(within(card).getByText('2 of 7')).toBeInTheDocument()
  expect(within(card).getByText('Not set')).toBeInTheDocument()
  expect(within(card).queryByText(/^0/)).toBeNull()
})

it('waiting empty state', async () => {
  serve(makeMetrics())
  renderPage()
  const card = await screen.findByRole('region', { name: 'Waiting on external parties' })
  expect(within(card).getByText('No step is waiting on an external party.')).toBeInTheDocument()
})

it('period change refetches with new from and to', async () => {
  serve(makeMetrics())
  renderPage()
  const today = todayIn('UTC')
  const eight = periodRange('last8Weeks', today)
  await screen.findByRole('region', { name: 'On-time rate, measured two ways' })
  expect(apiFetch).toHaveBeenCalledWith('/workspaces/w1/metrics', {
    query: { from: eight.from, to: eight.to, branch_id: null },
  })

  const user = userEvent.setup()
  await user.selectOptions(screen.getByLabelText('Period'), 'thisYear')
  const year = periodRange('thisYear', today)
  expect(apiFetch).toHaveBeenLastCalledWith('/workspaces/w1/metrics', {
    query: { from: year.from, to: year.to, branch_id: null },
  })
  // The page keeps the last numbers while the new period loads.
  expect(screen.getByRole('region', { name: 'On-time rate, measured two ways' })).toBeInTheDocument()
})

describe('periodRange', () => {
  it('counts the default periods back from today', () => {
    expect(periodRange('last8Weeks', '2026-12-19')).toEqual({ from: '2026-10-25', to: '2026-12-19' })
    expect(periodRange('lastQuarter', '2026-12-19')).toEqual({ from: '2026-07-01', to: '2026-09-30' })
    expect(periodRange('lastQuarter', '2026-02-10')).toEqual({ from: '2025-10-01', to: '2025-12-31' })
    expect(periodRange('thisYear', '2026-12-19')).toEqual({ from: '2026-01-01', to: '2026-12-19' })
    expect(periodRange('last30Days', '2026-03-01')).toEqual({ from: '2026-01-31', to: '2026-03-01' })
    expect(periodRange('last7Days', '2026-12-19')).toEqual({ from: '2026-12-13', to: '2026-12-19' })
    expect(periodRange('thisMonth', '2026-12-19')).toEqual({ from: '2026-12-01', to: '2026-12-19' })
    expect(periodRange('thisQuarter', '2026-12-19')).toEqual({ from: '2026-10-01', to: '2026-12-19' })
  })
})
