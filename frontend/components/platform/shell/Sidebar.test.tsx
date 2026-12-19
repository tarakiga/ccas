import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// The real Auth0 client is never built here (and its crypto needs a browser).
jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/items',
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

import { makeSession, makeWorkspace, SessionWrapper } from '@/lib/platform/session/testing'
import type { Session } from '@/lib/platform/session/useSession'
import type { Level } from '@/lib/platform/permissions'
import { Sidebar } from './Sidebar'

function renderSidebar(level: Level, session: Partial<Session> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={makeSession({ level, session })}>
        <Sidebar />
      </SessionWrapper>
    </QueryClientProvider>,
  )
}

function navLinks() {
  return within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link')
}

beforeEach(() => {
  apiFetch.mockReset()
  apiFetch.mockResolvedValue({ stats: { overdue_steps: 3 } })
})

it('admin sees four items with Admin', () => {
  renderSidebar('admin')
  const links = navLinks()
  expect(links).toHaveLength(4)
  expect(links.map((l) => l.getAttribute('href'))).toEqual([
    '/insights/bottlenecks',
    '/work',
    '/items',
    '/admin/audit',
  ])
  expect(screen.getByRole('link', { name: 'Admin' })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Audit trail' })).not.toBeInTheDocument()
  expect(screen.getByText('Admin access')).toBeInTheDocument()
})

it('auditor sees Audit trail and no Admin', () => {
  renderSidebar('auditor')
  expect(navLinks()).toHaveLength(4)
  expect(screen.getByRole('link', { name: 'Audit trail' })).toHaveAttribute('href', '/admin/audit')
  expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument()
  expect(screen.getByText('Level 1 access')).toBeInTheDocument()
})

it('level 2 sees three items', () => {
  renderSidebar('2')
  const links = navLinks()
  expect(links).toHaveLength(3)
  expect(screen.getByText('Level 2 access')).toBeInTheDocument()
})

it('items entry uses workspace label', async () => {
  renderSidebar('2', { workspace: makeWorkspace({ id: 'w9', item_label: 'Import orders' }) })
  const items = screen.getByRole('link', { name: /Import orders/ })
  expect(items).toHaveAttribute('href', '/items')
  expect(items).toHaveAttribute('aria-current', 'page')
  await waitFor(() => expect(within(items).getByText('3')).toBeInTheDocument())
  expect(apiFetch).toHaveBeenCalledWith('/workspaces/w9/insights', { query: { branch_id: null } })
})

it('shows workspace name when more than one workspace', () => {
  const one = makeWorkspace({ id: 'w1', name: 'Shipments' })
  const two = makeWorkspace({ id: 'w2', name: 'Contracts' })
  const { unmount } = renderSidebar('2', { workspace: one, workspaces: [one] })
  const single = screen.getByRole('button', { name: /Switch workspace/ })
  expect(within(single).getByText('Logistics')).toBeInTheDocument()
  unmount()

  renderSidebar('2', { workspace: one, workspaces: [one, two] })
  const brand = screen.getByRole('button', { name: /Switch workspace/ })
  expect(within(brand).getByText('Shipments')).toBeInTheDocument()
  expect(within(brand).queryByText('Logistics')).not.toBeInTheDocument()
})

it('aside does not clip the workspace menu when folded', async () => {
  const { container } = renderSidebar('2')
  const aside = container.querySelector('aside')!
  expect(aside.className).not.toMatch(/overflow-(hidden|clip|auto|scroll)/)
  await userEvent.click(screen.getByRole('button', { name: /Switch workspace/ }))
  const menu = screen.getByRole('menu', { name: 'Workspaces' })
  expect(menu).toBeInTheDocument()
  // No ancestor between the menu and the page clips it.
  let el: HTMLElement | null = menu.parentElement
  while (el && el !== document.body) {
    expect(el.className).not.toMatch(/overflow-(hidden|clip)/)
    el = el.parentElement
  }
})

it('How to dialog renders on body, outside the aside', async () => {
  const { container } = renderSidebar('2')
  await userEvent.click(screen.getByRole('button', { name: /How to/ }))
  const dialog = screen.getByRole('dialog', { name: 'How to' })
  expect(container.querySelector('aside')!.contains(dialog)).toBe(false)
  expect(dialog.closest('body')).toBe(document.body)
})
