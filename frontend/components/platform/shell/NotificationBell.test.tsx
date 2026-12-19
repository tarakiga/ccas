import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

import type { AlertRow } from '@/lib/platform/api/endpoints/work'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import { NotificationBell } from './NotificationBell'

function alert(id: string, overrides: Partial<AlertRow> = {}): AlertRow {
  return {
    id,
    instance_id: `i-${id}`,
    item_id: `item-${id}`,
    level: 2,
    opened_at: '2026-12-10T08:00:00Z',
    created_at: '2026-12-15T08:00:00Z',
    acknowledged_at: null,
    item_reference: `SHP-${id}`,
    step_name: 'Clear customs',
    department_name: 'Customs',
    owner_name: 'Ana Lopez',
    overdue_days: 0,
    branch_id: 'b1',
    acknowledged_by_me: false,
    step_status: 'open',
    ...overrides,
  }
}

async function openBell(alerts: AlertRow[]) {
  apiFetch.mockResolvedValue(alerts)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={makeSession()}>
        <NotificationBell />
      </SessionWrapper>
    </QueryClientProvider>,
  )
  await userEvent.click(await screen.findByRole('button', { name: `Notifications, ${alerts.length} unread` }))
  return screen.getByRole('menu', { name: 'Notifications' })
}

function row(menu: HTMLElement, ref: string): HTMLElement {
  return within(menu).getByText(new RegExp(`^${ref}:`)).closest('a') as HTMLElement
}

beforeEach(() => apiFetch.mockReset())

test('bell rows use the alert wording: overdue, due today, waiting, no longer open', async () => {
  const menu = await openBell([
    alert('a1', { overdue_days: 3 }),
    alert('a2', { level: 1 }),
    alert('a3', { step_status: 'waiting_external', owner_name: null }),
    alert('a4', { step_status: 'done' }),
  ])
  expect(within(row(menu, 'SHP-a1')).getByText('3 days overdue, owner Ana Lopez')).toBeInTheDocument()
  expect(within(row(menu, 'SHP-a2')).getByText('Due today, owner Ana Lopez')).toBeInTheDocument()
  expect(within(row(menu, 'SHP-a3')).getByText('Waiting on an external party, no owner')).toBeInTheDocument()
  expect(within(row(menu, 'SHP-a4')).getByText('No longer open, owner Ana Lopez')).toBeInTheDocument()
  expect(within(menu).queryByText(/0 days overdue/)).not.toBeInTheDocument()
})
