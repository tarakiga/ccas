import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/insights/bottlenecks',
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

import type { Insights } from '@/lib/platform/api/endpoints/insights'
import { makeBranch, makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import type { Session } from '@/lib/platform/session/useSession'
import { Bottlenecks, onTimeBand } from './Bottlenecks'

const CUSTOMS = 'd-customs'
const WAREHOUSE = 'd-warehouse'

function overdueRow(n: number, deptId: string, deptName: string) {
  return {
    instance_id: `i${n}`,
    item_id: `item${n}`,
    item_reference: `SHP-${n}`,
    item_values: {},
    step_name: deptName === 'Customs' ? 'Clear customs' : 'Pick and pack',
    department_id: deptId,
    department_name: deptName,
    owner_person_id: 'p9',
    owner_name: `Owner ${n}`,
    owner_source: 'role_at_branch',
    branch_id: 'b1',
    overdue_days: n,
    level: 1,
    waiting_cap_passed: false,
  }
}

function makeInsights(overrides: Partial<Insights> = {}): Insights {
  return {
    stats: {
      on_time_by_step: 82,
      on_time_by_item: 75,
      goal_percent: 90,
      avg_delay_days: 2.5,
      overdue_steps: 4,
      overdue_items: 4,
      with_management: 0,
      open_steps: 6,
      open_items: 5,
      due_within_2_days: 1,
      waiting_external_steps: 0,
      waiting_external_days: 0,
    },
    stages: [
      { key: 'docs', name: 'Documents', waiting: 4, overdue: 3, department_names: ['Customs'] },
      { key: 'ship', name: 'Dispatch', waiting: 2, overdue: 1, department_names: ['Warehouse'] },
    ],
    departments: [
      { id: WAREHOUSE, name: 'Warehouse', open: 2, overdue: 1, on_time_percent: 88, avg_delay_days: 4 },
      { id: CUSTOMS, name: 'Customs', open: 4, overdue: 3, on_time_percent: 60, avg_delay_days: 2 },
    ],
    slowest_steps: [
      {
        step_id: 's1', key: 'clear', name: 'Clear customs', critical: true, department_name: 'Customs',
        role_name: 'Broker', target_days: 2, avg_overrun_days: 1.5, waiting: 4, overdue: 3,
      },
      {
        step_id: 's2', key: 'pack', name: 'Pick and pack', critical: false, department_name: 'Warehouse',
        role_name: 'Picker', target_days: 1, avg_overrun_days: 0.5, waiting: 2, overdue: 1,
      },
    ],
    overdue: [
      overdueRow(1, CUSTOMS, 'Customs'),
      overdueRow(2, CUSTOMS, 'Customs'),
      overdueRow(3, CUSTOMS, 'Customs'),
      overdueRow(4, WAREHOUSE, 'Warehouse'),
    ],
    branches: [],
    ...overrides,
  }
}

function serve(insights: Insights, itemTotal = 5) {
  apiFetch.mockImplementation((path: string) => {
    if (path.endsWith('/insights')) return Promise.resolve(insights)
    if (path.endsWith('/items')) return Promise.resolve({ items: [], total: itemTotal, page: 1, page_size: 1 })
    return Promise.reject(new Error(`unexpected ${path}`))
  })
}

function renderPage(session: Partial<Session> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionWrapper
        session={makeSession({
          session: { branches: [makeBranch(), makeBranch({ id: 'b2', name: 'Sohar', city: 'Sohar' })], ...session },
        })}
      >
        <Bottlenecks />
      </SessionWrapper>
    </QueryClientProvider>,
  )
}

beforeEach(() => apiFetch.mockReset())

it('shows finding banner naming the department with most overdue', async () => {
  serve(makeInsights())
  renderPage()
  expect(await screen.findByText(/Customs is holding 3 of the 4 overdue steps across all branches\./)).toBeInTheDocument()
  expect(screen.getByText(/The longest queue is at Clear customs, which is running 1\.5 days over its target\./)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'See what Customs is holding' })).toBeInTheDocument()
  expect(apiFetch).toHaveBeenCalledWith('/workspaces/w1/insights', { query: { branch_id: null } })
})

it('nothing overdue message when none', async () => {
  const base = makeInsights()
  serve(
    makeInsights({
      stats: { ...base.stats, overdue_steps: 0, overdue_items: 0, open_items: 2 },
      overdue: [],
      departments: base.departments.map((d) => ({ ...d, overdue: 0 })),
    }),
  )
  renderPage()
  expect(
    await screen.findByText('Nothing is overdue across all branches. 2 shipments are moving inside target.'),
  ).toBeInTheDocument()
  expect(screen.getByText('Nothing overdue here. Every shipment is inside its target.')).toBeInTheDocument()
})

it('department filter narrows overdue and slowest tables', async () => {
  serve(makeInsights())
  renderPage()
  const user = userEvent.setup()
  const overdue = await screen.findByRole('region', { name: 'Overdue steps and who owns them' })
  expect(within(overdue).getByRole('link', { name: /SHP-4/ })).toBeInTheDocument()

  const byDept = screen.getByRole('region', { name: 'By department' })
  await user.click(within(byDept).getByRole('button', { name: /Customs/ }))
  expect(within(byDept).getByRole('button', { name: /Customs/ })).toHaveAttribute('aria-pressed', 'true')

  const filtered = screen.getByRole('region', { name: 'Overdue steps and who owns them: Customs' })
  expect(within(filtered).getByRole('link', { name: /SHP-1/ })).toBeInTheDocument()
  expect(within(filtered).queryByRole('link', { name: /SHP-4/ })).not.toBeInTheDocument()
  const slowest = screen.getByRole('region', { name: 'Slowest steps in Customs' })
  expect(within(slowest).getByText('Clear customs')).toBeInTheDocument()
  expect(within(slowest).queryByText('Pick and pack')).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Clear filter' }))
  expect(screen.getByRole('region', { name: 'Slowest steps' })).toBeInTheDocument()
  expect(
    within(screen.getByRole('region', { name: 'Overdue steps and who owns them' })).getByRole('link', { name: /SHP-4/ }),
  ).toBeInTheDocument()
})

it('on-time badge thresholds', async () => {
  expect(onTimeBand(85, 90)).toBe('onTrack')
  expect(onTimeBand(90, 90)).toBe('onTrack')
  expect(onTimeBand(84.9, 90)).toBe('slipping')
  expect(onTimeBand(70, 90)).toBe('slipping')
  expect(onTimeBand(69.9, 90)).toBe('behind')

  serve(makeInsights())
  renderPage()
  const byDept = await screen.findByRole('region', { name: 'By department' })
  expect(within(byDept).getByText('88% on track')).toBeInTheDocument()
  expect(within(byDept).getByText('60% behind')).toBeInTheDocument()
})

it('branch comparison only when all branches and more than one', async () => {
  const rows = [
    { branch_id: 'b1', open_items: 3, overdue_steps: 2, on_time_percent: 80, avg_delay_days: 1, biggest_hold_up: { step_name: 'Clear customs', department_name: 'Customs', count: 2 } },
    { branch_id: 'b2', open_items: 2, overdue_steps: 0, on_time_percent: null, avg_delay_days: null, biggest_hold_up: null },
  ]
  serve(makeInsights({ branches: rows }))
  const first = renderPage()
  const region = await screen.findByRole('region', { name: 'Branch comparison' })
  expect(within(region).getByRole('button', { name: 'Sohar' })).toBeInTheDocument()
  expect(within(region).getByText('None')).toBeInTheDocument()
  first.unmount()

  // A branch is chosen: no comparison even if rows came back.
  serve(makeInsights({ branches: rows }))
  const second = renderPage({ branchId: 'b1' })
  await screen.findByRole('region', { name: 'By department' })
  expect(screen.queryByRole('region', { name: 'Branch comparison' })).not.toBeInTheDocument()
  second.unmount()

  // Only one branch row.
  serve(makeInsights({ branches: rows.slice(0, 1) }))
  renderPage()
  await screen.findByRole('region', { name: 'By department' })
  expect(screen.queryByRole('region', { name: 'Branch comparison' })).not.toBeInTheDocument()
})

it('overdue badge names the escalation level from the backend ladder', async () => {
  const base = makeInsights()
  serve(
    makeInsights({
      overdue: [
        { ...base.overdue[0], level: 1 },
        { ...base.overdue[1], level: 3 },
        { ...base.overdue[2], level: 4 },
      ],
    }),
  )
  renderPage()
  const region = await screen.findByRole('region', { name: 'Overdue steps and who owns them' })
  expect(within(region).getByText('1 day · Due')).toBeInTheDocument()
  expect(within(region).getByText('2 days · With department head')).toBeInTheDocument()
  expect(within(region).getByText('3 days · With management')).toBeInTheDocument()
})
