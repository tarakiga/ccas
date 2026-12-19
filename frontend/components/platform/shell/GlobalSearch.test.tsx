import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const push = jest.fn()
// The real Auth0 client is never built here (and its crypto needs a browser).
jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push }),
  usePathname: () => '/work',
}))

const searchItems = jest.fn()
jest.mock('@/lib/platform/api/endpoints/items', () => {
  const actual = jest.requireActual('@/lib/platform/api/endpoints/items')
  return { ...actual, searchItems: (...args: unknown[]) => searchItems(...args) }
})

import type { ItemRow } from '@/lib/platform/api/endpoints/items'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import { GlobalSearch } from './GlobalSearch'

function row(n: number): ItemRow {
  return {
    id: `i${n}`,
    reference: `SHP-${2140 + n}`,
    branch_id: 'b1',
    status: 'open',
    current_steps: [`Step ${n}`],
    worst_level: 0,
    key_date: null,
    deadline: null,
    values: {},
    days_late: 0,
    risk: 'low',
    open_steps: [],
    display_status: 'open',
  }
}

function renderSearch() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={makeSession()}>
        <GlobalSearch />
      </SessionWrapper>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  push.mockReset()
  searchItems.mockReset()
})

it('shows result count and first six', async () => {
  searchItems.mockResolvedValue({ items: [1, 2, 3, 4, 5, 6].map(row), total: 9, page: 1, page_size: 6 })
  renderSearch()
  await userEvent.type(screen.getByRole('combobox'), 'shp')
  expect(await screen.findByText('9 results, showing the first 6. Press Enter to open the first.')).toBeInTheDocument()
  expect(screen.getAllByRole('option')).toHaveLength(6)
  expect(screen.getByRole('link', { name: 'See all 9 in the list' })).toHaveAttribute('href', '/items?q=shp')
  // Debounced: one request for the whole word.
  expect(searchItems).toHaveBeenCalledTimes(1)
  expect(searchItems).toHaveBeenCalledWith('w1', 'shp', null)
})

it('Enter opens the first result', async () => {
  searchItems.mockResolvedValue({ items: [row(1), row(2)], total: 2, page: 1, page_size: 6 })
  renderSearch()
  const box = screen.getByRole('combobox')
  await userEvent.type(box, 'shp')
  expect(await screen.findByText('2 results. Press Enter to open the first.')).toBeInTheDocument()
  await userEvent.keyboard('{Enter}')
  expect(push).toHaveBeenCalledWith('/items/i1')
})

it('empty state names the query', async () => {
  searchItems.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 6 })
  renderSearch()
  await userEvent.type(screen.getByRole('combobox'), 'zz')
  await waitFor(() =>
    expect(screen.getByText('Nothing matches "zz". Try a reference such as SHP-2140, or a name.')).toBeInTheDocument(),
  )
  expect(screen.queryAllByRole('option')).toHaveLength(0)
})

it('Ctrl+K focuses the search', async () => {
  renderSearch()
  await userEvent.keyboard('{Control>}k{/Control}')
  expect(screen.getByRole('combobox')).toHaveFocus()
})
