import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/work',
  useSearchParams: () => new URLSearchParams('tab=alerts'),
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

import type { AlertRow } from '@/lib/platform/api/endpoints/work'
import type { Level } from '@/lib/platform/permissions'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import { WorkScreen } from './MyWork'

function alert(id: string, level: number, overrides: Partial<AlertRow> = {}): AlertRow {
  return {
    id,
    instance_id: `i-${id}`,
    item_id: `item-${id}`,
    level,
    opened_at: '2026-12-10T08:00:00Z',
    created_at: '2026-12-15T08:00:00Z',
    acknowledged_at: null,
    item_reference: `SHP-${id}`,
    step_name: 'Clear customs',
    department_name: 'Customs',
    owner_name: 'Ana Lopez',
    overdue_days: 3,
    branch_id: 'b1',
    acknowledged_by_me: false,
    step_status: 'open',
    ...overrides,
  }
}

/** A stateful API: acknowledging an alert changes what later reads return. */
function serve(initial: AlertRow[]) {
  const alerts = new Map(initial.map((a) => [a.id, { ...a }]))
  apiFetch.mockImplementation((path: string, opts: { method?: string; query?: Record<string, unknown> } = {}) => {
    const ack = /^\/alerts\/(.+)\/acknowledge$/.exec(path)
    if (ack && opts.method === 'POST') {
      const a = alerts.get(ack[1])!
      a.acknowledged_at = '2026-12-19T09:00:00Z'
      a.acknowledged_by_me = true
      return Promise.resolve({ ...a })
    }
    if (path === '/alerts') {
      const all = [...alerts.values()]
      return Promise.resolve(opts.query?.unread_only ? all.filter((a) => !a.acknowledged_by_me) : all)
    }
    return Promise.reject(new Error(`unexpected ${path}`))
  })
}

function renderAlerts(level: Level = '2') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={makeSession({ level })}>
        <WorkScreen tab="alerts" />
      </SessionWrapper>
    </QueryClientProvider>,
  )
}

function acks() {
  return apiFetch.mock.calls.filter(([, opts]) => opts?.method === 'POST').map(([path]) => path)
}

beforeEach(() => apiFetch.mockReset())

it('acknowledge marks row and decrements count', async () => {
  serve([alert('a1', 2), alert('a2', 4), alert('a3', 3, { acknowledged_at: '2026-12-16T08:00:00Z', acknowledged_by_me: true })])
  renderAlerts()
  expect(await screen.findByRole('link', { name: 'Alerts (2)' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('heading', { level: 1, name: 'Alerts' })).toBeInTheDocument()
  const first = (await screen.findByText('SHP-a1')).closest('tr') as HTMLElement
  expect(within(first).getByText('Clear customs is 3 days overdue')).toBeInTheDocument()
  expect(screen.getAllByText('You acknowledged')).toHaveLength(1)

  await userEvent.click(within(first).getByRole('button', { name: 'Acknowledge SHP-a1' }))
  expect(acks()).toEqual(['/alerts/a1/acknowledge'])
  await waitFor(() => expect(within(first).getByText('You acknowledged')).toBeInTheDocument())
  expect(await screen.findByRole('link', { name: 'Alerts (1)' })).toBeInTheDocument()
  expect(screen.getByText('Acknowledging records that you have seen an alert. It does not stop escalation.')).toBeInTheDocument()
})

it('mark all read acknowledges every unread', async () => {
  serve([alert('a1', 2), alert('a2', 4), alert('a3', 3, { acknowledged_at: '2026-12-16T08:00:00Z', acknowledged_by_me: true })])
  renderAlerts()
  await screen.findByText('SHP-a1')
  await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }))
  await waitFor(() => expect(screen.getAllByText('You acknowledged')).toHaveLength(3))
  expect(acks().sort()).toEqual(['/alerts/a1/acknowledge', '/alerts/a2/acknowledge'])
  expect(screen.getByRole('button', { name: 'Mark all read' })).toBeDisabled()
  expect(await screen.findByRole('link', { name: 'Alerts (0)' })).toBeInTheDocument()
})

it('level filter counts', async () => {
  serve([alert('a1', 2), alert('a2', 4), alert('a3', 2), alert('a4', 3)])
  renderAlerts()
  await screen.findByText('SHP-a1')
  const filter = screen.getByRole('group', { name: 'Escalation level' })
  const buttons = within(filter).getAllByRole('button')
  // All first, then the levels above due, highest first, each with its count.
  expect(buttons.map((b) => b.textContent)).toEqual(['All4', 'With management1', 'With department head1', 'Late2'])
  await userEvent.click(within(filter).getByRole('button', { name: /Late/ }))
  expect(screen.getByText('SHP-a1')).toBeInTheDocument()
  expect(screen.getByText('SHP-a3')).toBeInTheDocument()
  expect(screen.queryByText('SHP-a2')).not.toBeInTheDocument()
  expect(screen.queryByText('SHP-a4')).not.toBeInTheDocument()
})

it('level 1 acknowledges their own alerts', async () => {
  serve([alert('a1', 2), alert('a2', 3)])
  renderAlerts('1')
  const first = (await screen.findByText('SHP-a1')).closest('tr') as HTMLElement
  expect(screen.getByRole('button', { name: 'Mark all read' })).toBeEnabled()
  await userEvent.click(within(first).getByRole('button', { name: /Acknowledge/ }))
  expect(acks()).toEqual(['/alerts/a1/acknowledge'])
  await waitFor(() => expect(within(first).getByText('You acknowledged')).toBeInTheDocument())
})

it('an auditor sees no acknowledge or mark all read', async () => {
  serve([alert('a1', 2)])
  renderAlerts('auditor')
  await screen.findByText('SHP-a1')
  expect(screen.queryByRole('button', { name: /Acknowledge/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Mark all read' })).not.toBeInTheDocument()
  expect(screen.getByText('Not seen yet')).toBeInTheDocument()
})

it('a due alert on an open step reads as due today; waiting and finished steps read as such', async () => {
  serve([
    alert('a1', 1, { overdue_days: 0, step_status: 'open' }),
    alert('a2', 2, { overdue_days: 0, step_status: 'done' }),
    alert('a3', 2, { overdue_days: 0, step_status: 'waiting_external', step_name: 'Book truck' }),
  ])
  renderAlerts()
  const due = (await screen.findByText('SHP-a1')).closest('tr') as HTMLElement
  expect(within(due).getByText('Clear customs is due today')).toBeInTheDocument()
  expect(within(due).getByText('Due')).toBeInTheDocument()
  const done = screen.getByText('SHP-a2').closest('tr') as HTMLElement
  expect(within(done).getByText('Clear customs is no longer open')).toBeInTheDocument()
  const waiting = screen.getByText('SHP-a3').closest('tr') as HTMLElement
  expect(within(waiting).getByText('Book truck is waiting on an external party')).toBeInTheDocument()
})

it('shows the empty state with no alerts', async () => {
  serve([])
  renderAlerts()
  expect(await screen.findByText('No alerts')).toBeInTheDocument()
  expect(screen.getByText('Every open step is inside its target.')).toBeInTheDocument()
})
