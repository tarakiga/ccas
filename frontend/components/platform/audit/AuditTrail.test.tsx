import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
const replace = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace, prefetch: jest.fn() }),
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({
  get ApiError() {
    return jest.requireActual('@/lib/platform/api/client').ApiError
  },
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}))

import type { AuditEntry, AuditPage } from '@/lib/platform/api/endpoints/admin'
import type { Level } from '@/lib/platform/permissions'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import { AuditTrail } from './AuditTrail'

function entry(o: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: 'a1',
    at: '2026-12-18T09:30:00Z',
    actor_person_id: 'p2',
    actor_label: 'Omar Haddad',
    area: 'Items',
    entity: 'Shipment',
    entity_id: 'item1',
    entity_label: 'SHP-7: Customs check',
    action: 'Step completed',
    changes: [{ field: 'Supplier', before: 'Acme', after: 'Beta' }],
    reason: null,
    workspace_id: 'w1',
    backdated: false,
    ...o,
  }
}

function page(items: AuditEntry[], o: Partial<AuditPage> = {}): AuditPage {
  return { items, total: items.length, page: 1, page_size: 50, ...o }
}

function renderAudit({
  level = 'admin',
  initialQuery = '',
}: { level?: Level; initialQuery?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={makeSession({ level })}>
        <AuditTrail initialQuery={initialQuery} />
      </SessionWrapper>
    </QueryClientProvider>
  )
}

const ACTIONS = ['Admin invited', 'Created', 'Step completed', 'Updated']

/** Answers the actions list and the audit pages. */
function api(
  pages: AuditPage | ((query: { page: number }) => AuditPage),
  actions: string[] = ACTIONS
) {
  return (path: string, o?: { query: { page: number } }) => {
    if (path === '/audit/actions') return Promise.resolve(actions)
    return Promise.resolve(typeof pages === 'function' ? pages(o!.query) : pages)
  }
}

function lastQuery() {
  const calls = apiFetch.mock.calls.filter(([path]) => path === '/audit')
  return calls[calls.length - 1]?.[1]?.query
}

beforeEach(() => {
  apiFetch.mockReset()
  replace.mockClear()
})

test('filters send action and q', async () => {
  const user = userEvent.setup()
  apiFetch.mockImplementation(api(page([entry()])))
  renderAudit({ initialQuery: 'SHP-7' })

  // The ?q= text is read on load.
  await waitFor(() =>
    expect(lastQuery()).toEqual({ q: 'SHP-7', action: undefined, page: 1, page_size: 50 })
  )
  const search = screen.getByRole('searchbox', { name: 'Search by user, record or reference' })
  expect(search).toHaveValue('SHP-7')

  await user.clear(search)
  await user.type(search, 'Omar')
  await waitFor(() =>
    expect(lastQuery()).toEqual({ q: 'Omar', action: undefined, page: 1, page_size: 50 })
  )
  // Debounced: no request for the partial words.
  expect(apiFetch.mock.calls.some(([, o]) => o?.query?.q === 'Om')).toBe(false)

  // The actions come from the API: a catalogue label where there is one, else the stored text.
  const select = screen.getByLabelText('Action')
  await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(5))
  const options = within(select)
    .getAllByRole('option')
    .map((o) => [o.getAttribute('value'), o.textContent])
  expect(options).toEqual([
    ['', 'All actions'],
    ['Admin invited', 'Administrator invited'],
    ['Created', 'Created'],
    ['Step completed', 'Step completed'],
    ['Updated', 'Updated'],
  ])
  await user.selectOptions(select, 'Step completed')
  await waitFor(() =>
    expect(lastQuery()).toEqual({ q: 'Omar', action: 'Step completed', page: 1, page_size: 50 })
  )
})

test('an action without a catalogue label shows the stored text', async () => {
  apiFetch.mockImplementation(api(page([entry()]), ['Imported from spreadsheet', 'Step completed']))
  renderAudit()
  const select = screen.getByLabelText('Action')
  expect(
    await within(select).findByRole('option', { name: 'Imported from spreadsheet' })
  ).toHaveAttribute('value', 'Imported from spreadsheet')
})

test('previous and next move by pages of 50', async () => {
  const user = userEvent.setup()
  apiFetch.mockImplementation(
    api((q) => page([entry({ id: `a${q.page}` })], { total: 120, page: q.page }))
  )
  renderAudit()
  expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await waitFor(() => expect(lastQuery()).toMatchObject({ page: 2, page_size: 50 }))
  expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument()
})

test('show changes reveals before and after', async () => {
  const user = userEvent.setup()
  apiFetch.mockImplementation(
    api(
      page([
        entry({
          changes: [
            { field: 'Supplier', before: 'Acme', after: 'Beta' },
            { field: 'Notes', before: null, after: '<b>Fragile</b>' },
            { field: 'Branch', before: 'Muscat', after: null },
          ],
        }),
        entry({
          id: 'a2',
          action: 'Requested',
          entity: 'Password',
          entity_label: 'Sam Rivera',
          changes: [],
        }),
      ])
    )
  )
  renderAudit()

  const [first, second] = await screen.findAllByRole('button', { name: 'Show changes' })
  expect(first).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('Acme')).not.toBeInTheDocument()
  await user.click(first)
  expect(first).toHaveAttribute('aria-expanded', 'true')
  expect(first).toHaveTextContent('Hide changes')

  const changes = screen.getByRole('table', { name: 'Changes to SHP-7: Customs check' })
  expect(within(changes).getByText('Supplier')).toBeInTheDocument()
  expect(within(changes).getByText('Acme')).toBeInTheDocument()
  expect(within(changes).getByText('Beta')).toBeInTheDocument()
  expect(within(changes).getByText('Empty')).toBeInTheDocument()
  expect(within(changes).getByText('Removed')).toBeInTheDocument()
  // Values are text, never markup.
  expect(within(changes).getByText('<b>Fragile</b>')).toBeInTheDocument()
  expect(changes.querySelector('b')).toBeNull()

  await user.click(second)
  expect(screen.getByText('No field values changed.')).toBeInTheDocument()
})

test('backdated badge', async () => {
  apiFetch.mockImplementation(
    api(
      page([entry({ backdated: true }), entry({ id: 'a2', entity_label: 'SHP-8: Customs check' })])
    )
  )
  renderAudit()
  const badges = await screen.findAllByText('Backdated')
  expect(badges).toHaveLength(1)
  expect(screen.getAllByText('Omar Haddad', { selector: 'td *' })).toHaveLength(2)
  expect(screen.getAllByText('Step completed', { selector: 'td *' }).length).toBe(2)
})

test('level 2 redirected', () => {
  renderAudit({ level: '2' })
  expect(replace).toHaveBeenCalledWith('/no-access')
  expect(apiFetch).not.toHaveBeenCalled()
  expect(screen.queryByRole('heading', { name: 'Audit trail' })).not.toBeInTheDocument()
})

test('auditors see the trail', async () => {
  apiFetch.mockImplementation(api(page([entry()])))
  renderAudit({ level: 'auditor' })
  expect(await screen.findByRole('heading', { level: 1, name: 'Audit trail' })).toBeInTheDocument()
  expect(replace).not.toHaveBeenCalled()
})
