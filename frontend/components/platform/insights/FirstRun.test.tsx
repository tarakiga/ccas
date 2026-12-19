import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/insights/bottlenecks',
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

import { ItemFormLauncherContext } from '@/components/platform/items/ItemFormLauncher'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import type { Level } from '@/lib/platform/permissions'
import { Bottlenecks } from './Bottlenecks'
import { FirstRun } from './FirstRun'

const emptyStats = {
  on_time_by_step: null,
  on_time_by_item: null,
  goal_percent: 90,
  avg_delay_days: null,
  overdue_steps: 0,
  overdue_items: 0,
  with_management: 0,
  open_steps: 0,
  open_items: 0,
  due_within_2_days: 0,
  waiting_external_steps: 0,
  waiting_external_days: 0,
}

function serve(itemTotal: number) {
  apiFetch.mockImplementation((path: string) => {
    if (path.endsWith('/insights'))
      return Promise.resolve({ stats: emptyStats, stages: [], departments: [], slowest_steps: [], overdue: [], branches: [] })
    if (path.endsWith('/items')) return Promise.resolve({ items: [], total: itemTotal, page: 1, page_size: 1 })
    return Promise.reject(new Error(`unexpected ${path}`))
  })
}

function renderWith(ui: React.ReactNode, level: Level = '2', openItemForm = jest.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const session = makeSession({
    level,
    session: {
      roles: [
        { id: 'r1', department_id: 'd1', name: 'Clerk', level: '1' },
        { id: 'r2', department_id: 'd1', name: 'Coordinator', level: '2' },
      ],
    },
  })
  render(
    <QueryClientProvider client={client}>
      <ItemFormLauncherContext.Provider value={{ openItemForm }}>
        <SessionWrapper session={session}>{ui}</SessionWrapper>
      </ItemFormLauncherContext.Provider>
    </QueryClientProvider>,
  )
  return { openItemForm }
}

beforeEach(() => apiFetch.mockReset())

it('first run shows when no items', async () => {
  serve(0)
  renderWith(<Bottlenecks />)
  expect(await screen.findByRole('heading', { level: 1, name: 'Welcome to Meridian' })).toBeInTheDocument()
  expect(screen.getByText('Workspace set up')).toBeInTheDocument()
  expect(screen.getByText('Invite your team')).toBeInTheDocument()
  expect(screen.getByText('Check the workflow and publish it')).toBeInTheDocument()
  expect(screen.getByText('Create your first shipment')).toBeInTheDocument()
  expect(apiFetch).toHaveBeenCalledWith('/workspaces/w1/items', { query: { page_size: 1 } })
})

it('no first run when the workspace has items but none open', async () => {
  serve(3)
  renderWith(<Bottlenecks />)
  expect(await screen.findByRole('heading', { level: 1, name: 'Bottlenecks' })).toBeInTheDocument()
  expect(screen.queryByText('Welcome to Meridian')).not.toBeInTheDocument()
})

it('create button only for creators', async () => {
  const user = userEvent.setup()
  const { openItemForm } = renderWith(<FirstRun />, '2')
  await user.click(screen.getByRole('button', { name: 'New shipment' }))
  expect(openItemForm).toHaveBeenCalledWith({ mode: 'create' })
  expect(screen.getAllByText('Done by your administrator')).toHaveLength(2)
})

it('level 1 sees who creates instead of the button', () => {
  renderWith(<FirstRun />, '1')
  expect(screen.queryByRole('button', { name: 'New shipment' })).not.toBeInTheDocument()
  expect(screen.getByText('Done by Coordinator')).toBeInTheDocument()
})

it('admin sees setup done in Admin', () => {
  renderWith(<FirstRun />, 'admin')
  expect(screen.getAllByText('Done in Admin')).toHaveLength(2)
  expect(screen.getByRole('button', { name: 'New shipment' })).toBeInTheDocument()
})
