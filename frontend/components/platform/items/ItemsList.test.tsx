import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/items',
  useSearchParams: () => new URLSearchParams(),
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

import { ItemFormLauncherContext, type ItemFormLauncher } from '@/components/platform/items/ItemFormLauncher'
import type { ItemRow, OpenStepRow, Workflow, WorkflowField } from '@/lib/platform/api/endpoints/items'
import type { OptionList } from '@/lib/platform/api/types'
import type { Level } from '@/lib/platform/permissions'
import { makeSession, makeWorkspace, SessionWrapper } from '@/lib/platform/session/testing'
import { ItemsList, itemsHref, parseItemsQuery, type ItemsQuery } from './ItemsList'

function field(key: string, label: string, position: number, overrides: Partial<WorkflowField> = {}): WorkflowField {
  return {
    id: `f-${key}`,
    key,
    label,
    type: 'text',
    required: false,
    group: 'Details',
    on_create: true,
    option_list_id: null,
    key_date: false,
    position,
    step_id: null,
    ...overrides,
  }
}

const WORKFLOW: Workflow = {
  id: 'wf1',
  workspace_id: 'w1',
  number: 1,
  status: 'published',
  published_at: '2026-12-01T00:00:00Z',
  stages: [],
  steps: [],
  fields: [
    field('party', 'Customer', 0),
    field('eta', 'Arrival date', 1, { type: 'date', key_date: true }),
    field('supplier', 'Supplier', 2),
    field('port', 'Port', 3),
    field('notes', 'Notes', 4),
    // A step field: never a list column.
    field('permit', 'Permit number', 5, { step_id: 's1' }),
  ],
}

function step(n: number, overrides: Partial<OpenStepRow> = {}): OpenStepRow {
  return {
    instance_id: `i${n}`,
    step_name: 'Clear customs',
    department_name: 'Customs',
    owner_name: 'Sam Rivera',
    overdue_days: 0,
    level: 0,
    waiting: false,
    ...overrides,
  }
}

function item(n: number, overrides: Partial<ItemRow> = {}): ItemRow {
  return {
    id: `item${n}`,
    reference: `SHP-${n}`,
    branch_id: 'b1',
    status: 'open',
    current_steps: ['Clear customs'],
    worst_level: 0,
    key_date: '2026-12-20',
    deadline: null,
    values: { party: 'Acme Trading', supplier: 'Northwind', port: 'Sohar', notes: 'Fragile' },
    days_late: 0,
    risk: 'low',
    open_steps: [step(1)],
    display_status: 'open',
    ...overrides,
  }
}

const COUNTS = { open: 12, soon: 3, overdue: 2 }

function serve({
  items = [item(1)],
  total = items.length,
  workspaceTotal = COUNTS.open,
}: { items?: ItemRow[]; total?: number; workspaceTotal?: number } = {}) {
  apiFetch.mockImplementation((path: string, opts?: { query?: Record<string, unknown> }) => {
    if (path === '/workspaces/w1/workflow') return Promise.resolve(WORKFLOW)
    if (path === '/workspaces/w1/items') {
      const query = opts?.query ?? {}
      // Every open item in the workspace: no branch, search or due filter.
      if (query.page_size === 1 && !query.branch_id && !query.q && !query.due) {
        return Promise.resolve({ items: [], total: workspaceTotal, page: 1, page_size: 1 })
      }
      if (query.page_size === 1) {
        const due = (query.due as 'soon' | 'overdue' | undefined) ?? 'open'
        return Promise.resolve({ items: [], total: COUNTS[due], page: 1, page_size: 1 })
      }
      return Promise.resolve({ items, total, page: query.page ?? 1, page_size: 10 })
    }
    return Promise.reject(new Error(`unexpected ${path}`))
  })
}

/** The list requests (not the segment counts), newest last. */
function listCalls(): Record<string, unknown>[] {
  return apiFetch.mock.calls
    .filter(([path, opts]) => path === '/workspaces/w1/items' && opts?.query?.page_size === 10)
    .map(([, opts]) => opts.query)
}

const STATUS_LIST: OptionList = {
  id: 'ls',
  name: 'Item status',
  system: true,
  template_code: 'starter',
  key: 'item_status',
  values: [
    { id: 'v0', label: 'Moving', position: 0, archived_at: null, colour: '#3B82F6' },
    { id: 'v1', label: 'Slipping', position: 1, archived_at: null, colour: '#F59E0B' },
    { id: 'v2', label: 'Stuck', position: 2, archived_at: null, colour: '#EF4444' },
  ],
}

interface RenderOptions {
  level?: Level
  query?: Partial<ItemsQuery>
  workspaceId?: string
  launcher?: ItemFormLauncher
  optionLists?: OptionList[]
  branchId?: string | null
}

function renderList(o: RenderOptions = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const changes: ItemsQuery[] = []
  const session = makeSession({
    level: o.level ?? '2',
    session: {
      workspace: makeWorkspace({ id: o.workspaceId ?? 'w1' }),
      optionLists: o.optionLists ?? [],
      branchId: o.branchId ?? null,
    },
  })
  function Harness() {
    const [query, setQuery] = useState<ItemsQuery>({ q: '', status: 'open', page: 1, ...o.query })
    return (
      <ItemsList
        query={query}
        onQueryChange={(next) => {
          changes.push(next)
          setQuery(next)
        }}
      />
    )
  }
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={client}>
      <SessionWrapper session={session}>
        <ItemFormLauncherContext.Provider value={o.launcher ?? { openItemForm: jest.fn() }}>
          {children}
        </ItemFormLauncherContext.Provider>
      </SessionWrapper>
    </QueryClientProvider>
  )
  const utils = render(wrap(<Harness />))
  return { ...utils, changes }
}

beforeEach(() => {
  apiFetch.mockReset()
  window.localStorage.clear()
})

it('search updates query and resets page', async () => {
  serve()
  const { changes } = renderList({ query: { page: 3 } })
  await screen.findByRole('link', { name: 'SHP-1' })
  expect(listCalls()[0]).toMatchObject({ status: 'open', page: 3, page_size: 10 })

  await userEvent.type(screen.getByRole('searchbox', { name: 'Search shipments' }), 'acme')

  await waitFor(() => expect(changes).toContainEqual({ q: 'acme', status: 'open', page: 1 }))
  await waitFor(() => expect(listCalls().at(-1)).toMatchObject({ q: 'acme', page: 1 }))
  // Debounced: no request for the letters typed on the way.
  expect(listCalls().some((q) => q.q === 'a' || q.q === 'ac' || q.q === 'acm')).toBe(false)
})

it('status segment maps to due parameter', async () => {
  serve()
  const { changes } = renderList({ query: { page: 2 }, optionLists: [STATUS_LIST] })
  const group = await screen.findByRole('group', { name: 'Status' })

  // Labels come from the item_status list, with the counts beside them.
  const atRisk = await within(group).findByRole('button', { name: /Slipping/ })
  await waitFor(() => expect(atRisk).toHaveTextContent('3'))
  expect(within(group).getByRole('button', { name: /All open/ })).toHaveAttribute('aria-pressed', 'true')

  await userEvent.click(within(group).getByRole('button', { name: /Stuck/ }))
  expect(changes.at(-1)).toEqual({ q: '', status: 'overdue', page: 1 })
  await waitFor(() => expect(listCalls().at(-1)).toMatchObject({ status: 'open', due: 'overdue', page: 1 }))

  await userEvent.click(within(group).getByRole('button', { name: /Slipping/ }))
  await waitFor(() => expect(listCalls().at(-1)).toMatchObject({ due: 'soon', page: 1 }))

  await userEvent.click(within(group).getByRole('button', { name: /All open/ }))
  await waitFor(() => expect(listCalls().at(-1)).toMatchObject({ status: 'open', due: null }))
})

it('columns menu persists per workspace', async () => {
  serve()
  const first = renderList()
  const table = await screen.findByRole('table')
  const headers = () => within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent)

  // The first item field sits under the reference; the next two are default columns.
  expect(headers()).toEqual(['Reference', 'Arrival date', 'Waiting at', 'Status', 'Supplier', 'Port'])
  expect(within(table).getByText('Acme Trading')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Columns' }))
  const menu = screen.getByRole('menu', { name: 'Show columns' })
  await userEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Supplier' }))
  await userEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Notes' }))

  expect(headers()).toEqual(['Reference', 'Arrival date', 'Waiting at', 'Status', 'Port', 'Notes'])
  expect(JSON.parse(window.localStorage.getItem('platform.columns.w1') ?? '{}')).toEqual({ supplier: false, notes: true })

  first.unmount()
  renderList()
  await screen.findByRole('table')
  expect(headers()).toEqual(['Reference', 'Arrival date', 'Waiting at', 'Status', 'Port', 'Notes'])
})

it('columns are kept apart for each workspace', async () => {
  window.localStorage.setItem('platform.columns.w1', JSON.stringify({ supplier: false }))
  apiFetch.mockImplementation((path: string, opts?: { query?: Record<string, unknown> }) => {
    if (path === '/workspaces/w2/workflow') return Promise.resolve({ ...WORKFLOW, workspace_id: 'w2' })
    if (path === '/workspaces/w2/items') {
      return Promise.resolve({ items: [item(1)], total: 1, page: 1, page_size: opts?.query?.page_size })
    }
    return Promise.reject(new Error(`unexpected ${path}`))
  })
  renderList({ workspaceId: 'w2' })
  const table = await screen.findByRole('table')
  expect(within(table).getByRole('columnheader', { name: 'Supplier' })).toBeInTheDocument()
})

it('parallel open steps show also open rows', async () => {
  serve({
    items: [
      item(1, {
        days_late: 4,
        risk: 'high',
        display_status: 'overdue',
        open_steps: [
          step(1, { overdue_days: 4 }),
          step(2, { step_name: 'Book truck', department_name: 'Transport', owner_name: 'Lee Chan' }),
          step(3, { step_name: 'Check paperwork', department_name: 'Finance', owner_name: null }),
        ],
      }),
    ],
  })
  renderList()
  const row = (await screen.findByRole('link', { name: 'SHP-1' })).closest('tr') as HTMLElement

  expect(within(row).getByText('Clear customs')).toBeInTheDocument()
  expect(within(row).getByText('Customs')).toBeInTheDocument()
  expect(within(row).getByText('Owner: Sam Rivera')).toBeInTheDocument()
  const also = within(row).getAllByText('Also open')
  expect(also).toHaveLength(2)
  expect(within(row).getByText('Book truck')).toBeInTheDocument()
  expect(within(row).getByText('Transport')).toBeInTheDocument()
  expect(within(row).getByText('Check paperwork')).toBeInTheDocument()

  // Status, days late and risk folded together.
  expect(within(row).getByText('Delayed')).toBeInTheDocument()
  expect(within(row).getByText('4 days late')).toBeInTheDocument()
  expect(within(row).getByText('High risk')).toBeInTheDocument()
})

it('new button hidden for level 1', async () => {
  serve()
  const launcher = { openItemForm: jest.fn() }
  const level2 = renderList({ level: '2', launcher })
  await userEvent.click(await screen.findByRole('button', { name: 'New shipment' }))
  expect(launcher.openItemForm).toHaveBeenCalledWith({ mode: 'create' })
  level2.unmount()

  for (const level of ['1', 'auditor'] as Level[]) {
    const view = renderList({ level })
    await screen.findByRole('link', { name: 'SHP-1' })
    expect(screen.queryByRole('button', { name: 'New shipment' })).not.toBeInTheDocument()
    view.unmount()
  }
})

it('empty and no-match states', async () => {
  serve({ items: [], total: 0, workspaceTotal: 0 })
  const first = renderList()
  expect(await screen.findByText('No shipments yet')).toBeInTheDocument()
  first.unmount()

  // An empty workspace is empty whichever branch is chosen.
  const branch = renderList({ branchId: 'b1' })
  expect(await screen.findByText('No shipments yet')).toBeInTheDocument()
  branch.unmount()

  // The workspace has items, none matching the search.
  serve({ items: [], total: 0, workspaceTotal: 5 })
  renderList({ query: { q: 'zzz' } })
  expect(await screen.findByText('No shipments match')).toBeInTheDocument()
  expect(screen.getByText('Try a different search or clear the status filter.')).toBeInTheDocument()
})

it('a branch with nothing in a workspace that has items shows no match', async () => {
  serve({ items: [], total: 0, workspaceTotal: 5 })
  renderList({ branchId: 'b1' })
  expect(await screen.findByText('No shipments match')).toBeInTheDocument()
})

it('a row in the at risk segment shows the at risk badge', async () => {
  // Due within a day, not escalated: risk is low, but the API says at risk.
  serve({ items: [item(1, { display_status: 'at_risk', risk: 'low', days_late: 0 })] })
  renderList({ query: { status: 'soon' }, optionLists: [STATUS_LIST] })
  const row = (await screen.findByRole('link', { name: 'SHP-1' })).closest('tr') as HTMLElement
  expect(within(row).getByText('Slipping')).toBeInTheDocument()
  expect(within(row).queryByText('Moving')).not.toBeInTheDocument()
})

it('pages ten at a time with previous and next', async () => {
  serve({ items: Array.from({ length: 10 }, (_, n) => item(n + 1)), total: 23 })
  const { changes } = renderList()
  await screen.findByRole('link', { name: 'SHP-1' })
  expect(screen.getByText('Showing 1 to 10 of 23')).toBeInTheDocument()
  expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()

  // Hold page 2 so the previous rows stay on screen as placeholders.
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => (release = resolve))
  const base = apiFetch.getMockImplementation()!
  apiFetch.mockImplementation(async (path: string, opts?: { query?: Record<string, unknown> }) => {
    if (opts?.query?.page === 2) await held
    return base(path, opts)
  })

  await userEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(changes.at(-1)).toEqual({ q: '', status: 'open', page: 2 })
  await waitFor(() => expect(listCalls().at(-1)).toMatchObject({ page: 2 }))
  // The placeholder rows are page 1's, so the text still says page 1.
  expect(screen.getByText('Showing 1 to 10 of 23')).toBeInTheDocument()
  expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()

  release()
  expect(await screen.findByText('Showing 11 to 20 of 23')).toBeInTheDocument()
  expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
})

it('reads and writes the url query', () => {
  expect(parseItemsQuery(new URLSearchParams('q=acme&status=overdue&page=3'))).toEqual({ q: 'acme', status: 'overdue', page: 3 })
  expect(parseItemsQuery(new URLSearchParams('status=bogus&page=-2'))).toEqual({ q: '', status: 'open', page: 1 })
  expect(parseItemsQuery(null)).toEqual({ q: '', status: 'open', page: 1 })
  expect(itemsHref({ q: '', status: 'open', page: 1 })).toBe('/items')
  expect(itemsHref({ q: 'a b', status: 'soon', page: 2 })).toBe('/items?q=a+b&status=soon&page=2')
})
