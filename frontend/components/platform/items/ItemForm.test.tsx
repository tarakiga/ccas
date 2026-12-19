import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))

const push = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: jest.fn(), prefetch: jest.fn() }),
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({
  get ApiError() {
    return jest.requireActual('@/lib/platform/api/client').ApiError
  },
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}))

import { ApiError } from '@/lib/platform/api/client'
import type { ItemDetail, ItemStep, Workflow, WorkflowField } from '@/lib/platform/api/endpoints/items'
import type { Department } from '@/lib/platform/api/types'
import type { Level } from '@/lib/platform/permissions'
import { makeBranch, makeSession, makeWorkspace, SessionWrapper } from '@/lib/platform/session/testing'
import { ItemFormLauncherProvider, useItemFormLauncher, type ItemFormRequest } from './ItemFormLauncher'

function field(key: string, label: string, position: number, o: Partial<WorkflowField> = {}): WorkflowField {
  return {
    id: `f-${key}`,
    key,
    label,
    type: 'text',
    required: false,
    group: 'Order',
    on_create: true,
    option_list_id: null,
    key_date: false,
    position,
    step_id: null,
    ...o,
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
    field('supplier', 'Supplier', 0, { required: true }),
    field('eta', 'Arrival date', 1, { type: 'date', key_date: true }),
    field('notes', 'Notes', 2, { on_create: false }),
  ],
}

function step(n: number, o: Partial<ItemStep> = {}): ItemStep {
  return {
    instance_id: `i${n}`,
    step_id: `s${n}`,
    step_key: `k${n}`,
    step_name: `Step ${n}`,
    status: 'pending',
    owner_person_id: null,
    owner_source: 'role_at_branch',
    opened_at: null,
    target_date: null,
    completed_at: null,
    done_on: null,
    completed_by: null,
    on_behalf_reason: null,
    backdated: false,
    values: {},
    escalation_level: 0,
    lock_version: 1,
    waiting_party_label: null,
    waiting_expected_on: null,
    waiting_since: null,
    owner_role_id: 'r-clerk',
    alternate_role_id: null,
    optional: false,
    automatic: false,
    critical: false,
    kit: null,
    department_id: 'd1',
    position: n,
    after_keys: [],
    stage_key: 'prep',
    stage_name: 'Preparation',
    stage_position: 0,
    fields: [],
    owner_name: null,
    overdue_days: 0,
    rework_by: null,
    rework_reason: null,
    ...o,
  }
}

function makeItem(o: Partial<ItemDetail> = {}): ItemDetail {
  return {
    id: 'item1',
    workspace_id: 'w1',
    version_id: 'v1',
    reference: 'SHP-7',
    branch_id: 'b1',
    values: { supplier: 'Acme', eta: '2026-12-20', notes: 'Fragile' },
    key_date: '2026-12-20',
    key_date_changes: 0,
    key_date_change_limit: null,
    deadline: null,
    status: 'open',
    created_at: '2026-12-01T08:00:00Z',
    created_by: 'p1',
    steps: [step(1, { status: 'open', owner_name: 'Omar Haddad' }), step(2)],
    display_status: 'open',
    risk: 'low',
    days_late: 0,
    ...o,
  }
}

const DEPARTMENTS: Department[] = [{ id: 'd1', name: 'Customs', head_person_id: 'p1' }]

type Call = { path: string; method: string; body: unknown }

function serve(item: ItemDetail, reply: (call: Call) => unknown = () => item, workflow: Workflow = WORKFLOW) {
  const calls: Call[] = []
  apiFetch.mockImplementation(async (path: string, opts: { method?: string; body?: unknown } = {}) => {
    if (opts.method === 'POST' || opts.method === 'PUT') {
      const call = { path, method: opts.method, body: opts.body }
      calls.push(call)
      return reply(call)
    }
    if (path === '/workspaces/w1/workflow') return workflow
    if (path === `/items/${item.id}`) return item
    if (path === '/people') return []
    throw new Error(`unexpected ${path}`)
  })
  return calls
}

function Harness({ request }: { request: ItemFormRequest }) {
  const { openItemForm } = useItemFormLauncher()
  return (
    <button type="button" onClick={() => openItemForm(request)}>
      Open
    </button>
  )
}

function renderForm(request: ItemFormRequest, level: Level = '2') {
  const session = makeSession({
    level,
    session: {
      workspace: makeWorkspace({ branch_ids: ['b1', 'b2'] }),
      branches: [makeBranch(), makeBranch({ id: 'b2', name: 'Sohar', city: 'Sohar' })],
      branchId: 'b1',
      departments: DEPARTMENTS,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={session}>
        <ItemFormLauncherProvider>
          <Harness request={request} />
        </ItemFormLauncherProvider>
      </SessionWrapper>
    </QueryClientProvider>,
  )
  return { user: userEvent.setup() }
}

beforeEach(() => {
  apiFetch.mockReset()
  push.mockReset()
})

test('create posts values and shows toast with owner', async () => {
  const created = makeItem({ id: 'new1', reference: 'SHP-12' })
  const calls = serve(makeItem(), () => created)
  const { user } = renderForm({ mode: 'create' })
  await user.click(screen.getByRole('button', { name: 'Open' }))

  expect(await screen.findByRole('dialog', { name: 'New shipment' })).toBeInTheDocument()
  expect(screen.getByText('Assigned when you save')).toBeInTheDocument()
  expect(screen.queryByLabelText(/Notes/)).not.toBeInTheDocument()
  expect(screen.getByLabelText(/Branch/)).toHaveValue('b1')

  await user.type(screen.getByLabelText(/Supplier/), 'Acme')
  await user.type(screen.getByLabelText(/Arrival date/), '2026-12-20')
  await user.click(screen.getByRole('button', { name: 'Create shipment' }))

  await waitFor(() => expect(calls).toHaveLength(1))
  expect(calls[0]).toEqual({
    path: '/workspaces/w1/items',
    method: 'POST',
    body: { branch_id: 'b1', values: { supplier: 'Acme', eta: '2026-12-20' } },
  })
  expect(
    await screen.findByText('SHP-12 created. Its first step is with Omar Haddad.'),
  ).toBeInTheDocument()
  expect(push).toHaveBeenCalledWith('/items/new1')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('create shows the API 422 under its field', async () => {
  serve(makeItem(), () => {
    throw new ApiError(422, { errors: { supplier: 'Supplier is required' } })
  })
  const { user } = renderForm({ mode: 'create' })
  await user.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByRole('dialog', { name: 'New shipment' })
  await user.type(screen.getByLabelText(/Supplier/), 'Acme')
  await user.type(screen.getByLabelText(/Arrival date/), '2026-12-20')
  await user.click(screen.getByRole('button', { name: 'Create shipment' }))
  expect(await screen.findAllByText('Supplier is required')).not.toHaveLength(0)
  expect(screen.getByLabelText(/Supplier/)).toHaveAttribute('aria-invalid', 'true')
})

test('waits for people before showing a form with a person field', async () => {
  const workflow = { ...WORKFLOW, fields: [...WORKFLOW.fields, field('agent', 'Agent', 3, { type: 'person' })] }
  let release: (people: unknown[]) => void = () => undefined
  serve(makeItem(), undefined, workflow)
  const base = apiFetch.getMockImplementation()!
  apiFetch.mockImplementation((path: string, opts?: unknown) =>
    path === '/people' ? new Promise((resolve) => (release = resolve)) : base(path, opts),
  )
  const { user } = renderForm({ mode: 'create' })
  await user.click(screen.getByRole('button', { name: 'Open' }))
  expect(await screen.findByText('Loading the form.')).toBeInTheDocument()
  expect(screen.queryByLabelText(/Agent/)).not.toBeInTheDocument()
  release([
    {
      id: 'p9',
      email: 'a@m.test',
      full_name: 'Amy Agent',
      role_id: 'r1',
      branch_id: null,
      status: 'active',
      away_from: null,
      away_until: null,
      stand_in_person_id: null,
      successor_person_id: null,
    },
  ])
  expect(await screen.findByRole('option', { name: 'Amy Agent' })).toBeInTheDocument()
})

test('level 1 cannot use the form', async () => {
  serve(makeItem())
  const { user } = renderForm({ mode: 'create' }, '1')
  await user.click(screen.getByRole('button', { name: 'Open' }))
  expect(await screen.findByText('Your role cannot use this form.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Create shipment' })).not.toBeInTheDocument()
})

test('edit with no changes shows no changes toast', async () => {
  const calls = serve(makeItem())
  const { user } = renderForm({ mode: 'edit', item: { id: 'item1' } })
  await user.click(screen.getByRole('button', { name: 'Open' }))
  expect(await screen.findByRole('dialog', { name: 'Edit SHP-7' })).toBeInTheDocument()
  expect(screen.getByLabelText(/Notes/)).toHaveValue('Fragile')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText('No changes to SHP-7.')).toBeInTheDocument()
  expect(calls).toHaveLength(0)
})

test('edit sends only the changed values and counts them', async () => {
  const calls = serve(makeItem(), () => makeItem({ values: { supplier: 'Beta', eta: '2026-12-20', notes: 'Fragile' } }))
  const { user } = renderForm({ mode: 'edit', item: { id: 'item1' } })
  await user.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByRole('dialog', { name: 'Edit SHP-7' })
  const supplier = screen.getByLabelText(/Supplier/)
  await user.clear(supplier)
  await user.type(supplier, 'Beta')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(calls).toHaveLength(1))
  expect(calls[0]).toEqual({ path: '/items/item1', method: 'PUT', body: { values: { supplier: 'Beta' } } })
  expect(await screen.findByText('SHP-7 saved. 1 change recorded in the audit trail.')).toBeInTheDocument()
})

test('edit saves an item whose untouched values break the form limits', async () => {
  const long = 'x'.repeat(81)
  const item = makeItem({ values: { supplier: long, eta: '2026-12-20', notes: 'Fragile' } })
  const calls = serve(item, () => makeItem({ values: { supplier: long, eta: '2026-12-20', notes: 'Handle with care' } }))
  const { user } = renderForm({ mode: 'edit', item: { id: 'item1' } })
  await user.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByRole('dialog', { name: 'Edit SHP-7' })
  const notes = screen.getByLabelText(/Notes/)
  await user.clear(notes)
  await user.type(notes, 'Handle with care')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(calls).toHaveLength(1))
  expect(calls[0].body).toEqual({ values: { notes: 'Handle with care' } })
  expect(await screen.findByText('SHP-7 saved. 1 change recorded in the audit trail.')).toBeInTheDocument()
})

test('edit saves an item with a stored negative number', async () => {
  const workflow = { ...WORKFLOW, fields: [...WORKFLOW.fields, field('count', 'Packages', 3, { type: 'number' })] }
  const item = makeItem({ values: { supplier: 'Acme', eta: '2026-12-20', notes: 'Fragile', count: '-2' } })
  const calls = serve(item, () => makeItem({ values: { ...item.values, supplier: 'Beta' } }), workflow)
  const { user } = renderForm({ mode: 'edit', item: { id: 'item1' } })
  await user.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByRole('dialog', { name: 'Edit SHP-7' })
  const supplier = screen.getByLabelText(/Supplier/)
  await user.clear(supplier)
  await user.type(supplier, 'Beta')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(calls).toHaveLength(1))
  expect(calls[0].body).toEqual({ values: { supplier: 'Beta' } })
})

test('edit of a closed item is refused', async () => {
  serve(makeItem({ status: 'done' }))
  const { user } = renderForm({ mode: 'edit', item: { id: 'item1' } })
  await user.click(screen.getByRole('button', { name: 'Open' }))
  expect(await screen.findByText('This shipment is no longer open, so it cannot be changed.')).toBeInTheDocument()
})

test('key date shows changes left', async () => {
  serve(makeItem({ key_date_changes: 1, key_date_change_limit: 3 }))
  const { user } = renderForm({ mode: 'keyDate', item: { id: 'item1' } }, '3')
  await user.click(screen.getByRole('button', { name: 'Open' }))
  expect(await screen.findByRole('dialog', { name: 'Update arrival date' })).toBeInTheDocument()
  expect(screen.getByText(/1 change so far\. 2 changes left for this shipment\./)).toBeInTheDocument()
  expect(screen.getByLabelText(/New arrival date/)).toHaveValue('2026-12-20')
})

test('key date at limit shows lock for non admin', async () => {
  serve(makeItem({ key_date_changes: 2, key_date_change_limit: 2 }))
  const { user } = renderForm({ mode: 'keyDate', item: { id: 'item1' } }, '3')
  await user.click(screen.getByRole('button', { name: 'Open' }))
  expect(await screen.findByText(/The limit is reached: 2 changes so far\./)).toBeInTheDocument()
  expect(screen.getByText(/Only an administrator can change the arrival date now\./)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Confirm change' })).not.toBeInTheDocument()
  expect(screen.queryByLabelText(/Reason for the change/)).not.toBeInTheDocument()
})

test('admin at limit can still change with reason', async () => {
  const calls = serve(makeItem({ key_date_changes: 2, key_date_change_limit: 2 }), () =>
    makeItem({ key_date: '2026-12-28', key_date_changes: 3, key_date_change_limit: 2 }),
  )
  const { user } = renderForm({ mode: 'keyDate', item: { id: 'item1' } }, 'admin')
  await user.click(screen.getByRole('button', { name: 'Open' }))
  expect(await screen.findByText(/As an administrator you can still make one more change\./)).toBeInTheDocument()

  // The reason is required.
  await user.click(screen.getByRole('button', { name: 'Confirm change' }))
  expect(await screen.findByText('Enter the reason for the change.', { selector: 'p' })).toBeInTheDocument()
  expect(calls).toHaveLength(0)

  const date = screen.getByLabelText(/New arrival date/)
  await user.clear(date)
  await user.type(date, '2026-12-28')
  await user.type(screen.getByLabelText(/Reason for the change/), 'Vessel rolled')
  await user.click(screen.getByRole('button', { name: 'Confirm change' }))
  await waitFor(() => expect(calls).toHaveLength(1))
  expect(calls[0]).toEqual({
    path: '/items/item1/key-date',
    method: 'PUT',
    body: { new_date: '2026-12-28', reason: 'Vessel rolled' },
  })
  expect(await screen.findByText('Arrival date for SHP-7 changed to 28 Dec 2026.')).toBeInTheDocument()
})

test('key date 409 shows the API detail in place', async () => {
  serve(makeItem(), () => {
    throw new ApiError(409, { detail: 'this item is done and cannot be changed' })
  })
  const { user } = renderForm({ mode: 'keyDate', item: { id: 'item1' } }, 'admin')
  await user.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByRole('dialog', { name: 'Update arrival date' })
  await user.type(screen.getByLabelText(/Reason for the change/), 'Moved')
  await user.click(screen.getByRole('button', { name: 'Confirm change' }))
  expect(await screen.findByText('this item is done and cannot be changed')).toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: 'Update arrival date' })).toBeInTheDocument()
})
