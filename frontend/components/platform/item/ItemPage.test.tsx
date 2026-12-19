import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/items/item1',
  useSearchParams: () => new URLSearchParams(),
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => {
  class ApiError extends Error {
    status: number
    detail: string | null
    fieldErrors: Record<string, string> = {}
    body: unknown = null
    constructor(status: number, detail: string | null = null) {
      super(detail ?? `Request failed with status ${status}`)
      this.status = status
      this.detail = detail
    }
  }
  return { ApiError, apiFetch: (...args: unknown[]) => apiFetch(...args) }
})

import { ItemFormLauncherContext, type ItemFormLauncher } from '@/components/platform/items/ItemFormLauncher'
import { StepDialogsContext, type StepDialogs } from '@/components/platform/steps/StepDialogs'
import { ApiError } from '@/lib/platform/api/client'
import type { AuditEntry, ItemDetail, ItemStep, Workflow, WorkflowField } from '@/lib/platform/api/endpoints/items'
import type { Department, Me } from '@/lib/platform/api/types'
import type { Level } from '@/lib/platform/permissions'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import { ItemPage, type ItemTab } from './ItemPage'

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

// Published out of order on purpose: the page sorts by position.
const WORKFLOW: Workflow = {
  id: 'wf2',
  workspace_id: 'w1',
  number: 2,
  status: 'published',
  published_at: '2026-12-01T00:00:00Z',
  stages: [],
  // The published workflow has new step ids: the page never reads steps from here.
  steps: [],
  fields: [
    field('notes', 'Notes', 3),
    field('party', 'Customer', 0),
    field('eta', 'Arrival date', 2, { type: 'date', key_date: true }),
    field('category', 'Category', 1),
  ],
}

function step(n: number, overrides: Partial<ItemStep> = {}): ItemStep {
  return {
    instance_id: `i${n}`,
    step_id: `old-s${n}`,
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
    lock_version: 3,
    waiting_party_label: null,
    waiting_expected_on: null,
    waiting_since: null,
    owner_role_id: 'r2',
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
    ...overrides,
  }
}

const STEPS: ItemStep[] = [
  step(1, {
    step_key: 'docs',
    step_name: 'Collect documents',
    status: 'done',
    done_on: '2026-12-10',
    completed_at: '2026-12-10T09:00:00Z',
    owner_person_id: 'p2',
    owner_name: 'Omar Haddad',
  }),
  step(2, {
    step_key: 'clear',
    step_name: 'Clear customs',
    status: 'open',
    owner_person_id: 'p2',
    owner_name: 'Omar Haddad',
    target_date: '2026-12-18',
    overdue_days: 1,
    critical: true,
    fields: [{ key: 'permit', label: 'Permit number', type: 'text', option_list_id: null, position: 0 }],
    rework_by: 'Ada Admin',
    rework_reason: 'Wrong permit',
  }),
  step(3, {
    step_key: 'deliver',
    step_name: 'Deliver',
    department_id: 'd2',
    owner_role_id: 'r3',
    stage_key: 'move',
    stage_name: 'Delivery',
    stage_position: 1,
    optional: true,
    fields: [{ key: 'pod', label: 'Proof of delivery', type: 'text', option_list_id: null, position: 0 }],
    values: { pod: 'Signed by guard' },
  }),
]

function makeItem(overrides: Partial<ItemDetail> = {}): ItemDetail {
  return {
    id: 'item1',
    workspace_id: 'w1',
    version_id: 'v1',
    reference: 'SHP-1',
    branch_id: 'b1',
    values: { party: 'Acme Trading', category: 'Electronics', eta: '2026-12-20', notes: 'Fragile' },
    key_date: '2026-12-20',
    key_date_changes: 1,
    key_date_change_limit: 2,
    deadline: null,
    status: 'open',
    created_at: '2026-12-01T08:00:00Z',
    created_by: 'p1',
    steps: STEPS,
    display_status: 'overdue',
    risk: 'high',
    days_late: 1,
    ...overrides,
  }
}

function entry(n: number, overrides: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: `a${n}`,
    at: `2026-12-1${n}T10:00:00Z`,
    actor_person_id: 'p2',
    actor_label: 'Omar Haddad',
    area: 'items',
    entity: 'shipment',
    entity_id: 'item1',
    entity_label: 'SHP-1',
    action: `Action ${n}`,
    changes: [],
    reason: null,
    workspace_id: 'w1',
    ...overrides,
  }
}

const ACTIVITY: AuditEntry[] = [
  entry(5, {
    action: 'Step completed',
    entity_label: 'SHP-1: Collect documents',
    changes: [{ field: 'Invoice number', before: null, after: 'INV-77' }],
  }),
  entry(4, { action: 'Key date changed', changes: [{ field: 'Arrival date', before: '2026-12-15', after: '2026-12-20' }], reason: 'Vessel delayed' }),
  entry(3),
  entry(2),
  entry(1, { action: 'Created' }),
]

function serve({ item = makeItem(), activity = ACTIVITY }: { item?: ItemDetail | Error; activity?: AuditEntry[] } = {}) {
  apiFetch.mockImplementation((path: string) => {
    if (path === '/workspaces/w1/workflow') return Promise.resolve(WORKFLOW)
    if (path === '/items/item1') return item instanceof Error ? Promise.reject(item) : Promise.resolve(item)
    if (path === '/items/item1/activity') return Promise.resolve(activity)
    return Promise.reject(new Error(`unexpected ${path}`))
  })
}

const DEPARTMENTS: Department[] = [
  { id: 'd1', name: 'Customs', head_person_id: 'p9' },
  { id: 'd2', name: 'Transport', head_person_id: null },
]

function dialogsMock(): StepDialogs {
  return {
    openComplete: jest.fn(),
    openSkip: jest.fn(),
    openWaiting: jest.fn(),
    openSendBack: jest.fn(),
    openReassign: jest.fn(),
    openReopen: jest.fn(),
  }
}

interface RenderOptions {
  level?: Level
  me?: Partial<Me>
  departments?: Department[]
  tab?: ItemTab
  dialogs?: StepDialogs
  launcher?: ItemFormLauncher
}

function renderPage({ level = '2', me, departments = DEPARTMENTS, tab = 'overview', dialogs, launcher }: RenderOptions = {}) {
  const session = makeSession({
    level,
    me,
    session: {
      departments,
      roles: [
        { id: 'r2', department_id: 'd1', name: 'Customs clerk', level: '2' },
        { id: 'r3', department_id: 'd2', name: 'Driver', level: '1' },
      ],
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={client}>
      <SessionWrapper session={session}>
        <ItemFormLauncherContext.Provider value={launcher ?? { openItemForm: jest.fn() }}>
          <StepDialogsContext.Provider value={dialogs ?? dialogsMock()}>{children}</StepDialogsContext.Provider>
        </ItemFormLauncherContext.Provider>
      </SessionWrapper>
    </QueryClientProvider>
  )
  return render(wrap(<ItemPage itemId="item1" tab={tab} />))
}

beforeEach(() => {
  apiFetch.mockReset()
})

test('overview lists fields in order and key date line', async () => {
  serve()
  const launcher = { openItemForm: jest.fn() }
  // The head of Customs, which owns steps on this item: may update the key date.
  renderPage({ launcher, me: { id: 'p9' } })

  expect(await screen.findByRole('heading', { level: 1, name: 'Shipment SHP-1' })).toBeInTheDocument()
  // Status from the API's display_status (no item_status list: the template default), and the risk.
  expect(screen.getByText('Delayed')).toBeInTheDocument()
  expect(screen.getByText('High risk')).toBeInTheDocument()
  expect(screen.getByText('Arrival date 20 Dec 2026 · 1 change to the date, 1 left')).toBeInTheDocument()

  const details = await screen.findByRole('region', { name: 'Shipment details' })
  await waitFor(() => expect(within(details).getByText('Customer')).toBeInTheDocument())
  const terms = within(details)
    .getAllByRole('term')
    .map((dt) => dt.textContent)
  expect(terms).toEqual(['Reference', 'Customer', 'Category', 'Notes', 'Arrival date', 'Open step', 'Owner'])
  expect(within(details).getByText('Acme Trading')).toBeInTheDocument()
  expect(within(details).getByText('Clear customs')).toBeInTheDocument()
  expect(within(details).getByText('Omar Haddad')).toBeInTheDocument()

  // One alert per open step, and the last four activity rows.
  expect(screen.getByText('Clear customs is with Omar Haddad (Customs). It is 1 day overdue.')).toBeInTheDocument()
  const recent = screen.getByRole('region', { name: 'Recent activity' })
  expect(within(recent).getAllByRole('listitem')).toHaveLength(4)
  expect(screen.getByRole('region', { name: 'Progress' })).toHaveTextContent('1 of 3 steps')

  await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
  expect(launcher.openItemForm).toHaveBeenCalledWith({ mode: 'edit', item: { id: 'item1' } })
  await userEvent.click(screen.getByRole('button', { name: 'Update arrival date' }))
  expect(launcher.openItemForm).toHaveBeenCalledWith({ mode: 'keyDate', item: { id: 'item1' } })
})

test.each([
  ['a level 2 person who heads no department of the item', '2', 'p1', 1, false],
  ['the head of a department with a step on the item', '2', 'p9', 1, true],
  ['that head once the limit is reached', '2', 'p9', 2, false],
  ['an administrator once the limit is reached', 'admin', 'p1', 2, true],
  ['a level 1 head', '1', 'p9', 0, false],
  ['an auditor', 'auditor', 'p1', 0, false],
] as const)('update key date for %s: %s', async (_who, level, id, changes, shown) => {
  serve({ item: makeItem({ key_date_changes: changes }) })
  renderPage({ level, me: { id } })
  await screen.findByRole('heading', { level: 1, name: 'Shipment SHP-1' })
  const button = screen.queryByRole('button', { name: 'Update arrival date' })
  if (shown) expect(button).toBeInTheDocument()
  else expect(button).not.toBeInTheDocument()
})

test('a head of a department with no step on the item gets no key date button', async () => {
  serve()
  renderPage({ me: { id: 'p8' }, departments: [...DEPARTMENTS, { id: 'd3', name: 'Finance', head_person_id: 'p8' }] })
  await screen.findByRole('heading', { level: 1, name: 'Shipment SHP-1' })
  expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Update arrival date' })).not.toBeInTheDocument()
})

test('overview shows finish by and limit reached', async () => {
  serve({ item: makeItem({ key_date_changes: 2, deadline: '2027-01-19' }) })
  renderPage()
  expect(await screen.findByText('Arrival date 20 Dec 2026 · 2 changes to the date, limit reached')).toBeInTheDocument()
  const details = screen.getByRole('region', { name: 'Shipment details' })
  expect(within(details).getByText('Finish by')).toBeInTheDocument()
  expect(within(details).getByText(/^19 Jan 2027, 30 days after arrival date/)).toBeInTheDocument()
})

test('workflow groups by stage and shows reopen only for head or admin', async () => {
  serve()
  const dialogs = dialogsMock()
  const { unmount } = renderPage({ tab: 'workflow', level: 'admin', dialogs })

  const prep = await screen.findByRole('region', { name: 'Preparation' })
  const delivery = screen.getByRole('region', { name: 'Delivery' })
  expect(within(prep).getByText('Collect documents')).toBeInTheDocument()
  expect(within(prep).getByText('Clear customs')).toBeInTheDocument()
  expect(within(delivery).getByText('Deliver')).toBeInTheDocument()
  expect(within(delivery).queryByText('Clear customs')).not.toBeInTheDocument()
  expect(within(prep).getByText('Critical')).toBeInTheDocument()
  expect(within(delivery).getByText('Optional')).toBeInTheDocument()
  expect(within(prep).getByText('Rework, sent by Ada Admin: Wrong permit')).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Progress by department' })).toHaveTextContent('Customs1 of 2')

  // The admin may reopen the completed step; the dialog gets the instance's own step.
  await userEvent.click(within(prep).getByRole('button', { name: 'Reopen Collect documents' }))
  expect(dialogs.openReopen).toHaveBeenCalledWith(
    expect.objectContaining({
      workspaceId: 'w1',
      itemId: 'item1',
      itemReference: 'SHP-1',
      branchId: 'b1',
      instanceId: 'i1',
      stepId: 'old-s1',
      stepKey: 'docs',
      ownerRoleId: 'r2',
      lockVersion: 3,
      departmentName: 'Customs',
    }),
  )
  // The open step: complete on behalf for an admin who is not the owner.
  await userEvent.click(within(prep).getByRole('button', { name: 'Complete on behalf' }))
  expect(dialogs.openComplete).toHaveBeenCalledWith(expect.objectContaining({ instanceId: 'i2' }), { onBehalf: true })
  unmount()

  // A level 2 person who is not the head: no reopen.
  renderPage({ tab: 'workflow', level: '2' })
  await screen.findByRole('region', { name: 'Preparation' })
  expect(screen.queryByRole('button', { name: /^Reopen/ })).not.toBeInTheDocument()
})

test('workflow shows reopen to the department head', async () => {
  serve()
  renderPage({ tab: 'workflow', level: '2', me: { id: 'p9' } })
  const prep = await screen.findByRole('region', { name: 'Preparation' })
  expect(within(prep).getByRole('button', { name: 'Reopen Collect documents' })).toBeInTheDocument()
})

test('by department tab lists steps of chosen department', async () => {
  serve()
  renderPage({ tab: 'department' })

  const select = await screen.findByLabelText('Department')
  await waitFor(() => expect(screen.getByRole('option', { name: 'Customs (1 of 2 done)' })).toBeInTheDocument())
  expect(screen.getByRole('option', { name: 'Transport (0 of 1 done)' })).toBeInTheDocument()
  const card = () => screen.getByRole('region', { name: /^(Customs|Transport)$/ })
  expect(within(card()).getByText('Collect documents')).toBeInTheDocument()
  expect(within(card()).getByText('Clear customs')).toBeInTheDocument()
  expect(within(card()).getByText('Permit number')).toBeInTheDocument()
  expect(within(card()).getByText('To be filled in')).toBeInTheDocument()
  expect(within(card()).queryByText('Deliver')).not.toBeInTheDocument()

  await userEvent.selectOptions(select, 'd2')
  expect(within(card()).getByText('Deliver')).toBeInTheDocument()
  expect(within(card()).queryByText('Clear customs')).not.toBeInTheDocument()
  expect(within(card()).getByText('Proof of delivery')).toBeInTheDocument()
  expect(within(card()).getByText('Signed by guard')).toBeInTheDocument()
})

test('activity shows changes on toggle', async () => {
  serve()
  const { unmount } = renderPage({ tab: 'activity', level: 'admin' })

  const table = await screen.findByRole('table', { name: 'Audit trail for SHP-1' })
  expect(within(table).getByText('Step completed')).toBeInTheDocument()
  expect(within(table).queryByText('Invoice number')).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('checkbox', { name: 'Show changes' }))
  expect(within(table).getByText('Invoice number')).toBeInTheDocument()
  expect(within(table).getByText('INV-77')).toBeInTheDocument()
  expect(within(table).getByText('Reason: Vessel delayed')).toBeInTheDocument()

  expect(screen.getByRole('link', { name: 'Open full audit trail' })).toHaveAttribute('href', '/admin/audit?q=SHP-1')
  unmount()

  renderPage({ tab: 'activity', level: '2' })
  await screen.findByRole('table', { name: 'Audit trail for SHP-1' })
  expect(screen.queryByRole('link', { name: 'Open full audit trail' })).not.toBeInTheDocument()
})

test('closed item shows no longer open', async () => {
  const steps = STEPS.map((s) => (s.status === 'open' ? { ...s, status: 'done' } : s))
  serve({ item: makeItem({ status: 'done', display_status: 'closed', steps }) })
  renderPage({ tab: 'workflow', level: 'admin' })

  expect(await screen.findByText('This shipment is no longer open.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Back to shipments' })).toHaveAttribute('href', '/items')
  // The header's status badge reads the closed item's status.
  expect(screen.getByRole('heading', { level: 1 }).nextElementSibling).toHaveTextContent('Completed')
  await screen.findByRole('region', { name: 'Preparation' })
  // No step actions at all on a closed item, even for an admin.
  expect(screen.queryByRole('button', { name: /^Reopen/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Complete/ })).not.toBeInTheDocument()
})

test('level 1 on a closed item sees read-only access', async () => {
  serve({ item: makeItem({ status: 'cancelled', display_status: 'closed' }) })
  renderPage({ level: '1' })
  await screen.findByText('This shipment is no longer open.')
  expect(screen.getByText('Read-only access')).toBeInTheDocument()
  expect(screen.queryByText('Limited access: you can complete your own steps')).not.toBeInTheDocument()
})

test('step dialog targets use the item workspace', async () => {
  serve()
  const dialogs = dialogsMock()
  renderPage({ tab: 'workflow', level: 'admin', dialogs })
  const prep = await screen.findByRole('region', { name: 'Preparation' })
  await userEvent.click(within(prep).getByRole('button', { name: 'Reopen Collect documents' }))
  expect(dialogs.openReopen).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'w1' }))
})

test('read-only badge for level 1', async () => {
  serve()
  const { unmount } = renderPage({ level: '1', tab: 'workflow' })
  await screen.findByRole('heading', { level: 1, name: 'Shipment SHP-1' })
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Update/ })).not.toBeInTheDocument()
  // Ruling R7 (as on My work): level 1 may complete their own steps, so the badge says so.
  expect(screen.getByText('Limited access: you can complete your own steps')).toBeInTheDocument()
  unmount()

  serve()
  renderPage({ level: 'auditor', tab: 'workflow' })
  await screen.findByRole('region', { name: 'Preparation' })
  expect(screen.getByText('Read-only access')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^(Complete|Reopen)/ })).not.toBeInTheDocument()
})

test('level 1 completes only a step they own', async () => {
  serve()
  renderPage({ level: '1', tab: 'workflow', me: { id: 'p2' } })
  const prep = await screen.findByRole('region', { name: 'Preparation' })
  expect(within(prep).getByRole('button', { name: 'Complete step' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Reopen/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^More actions/ })).not.toBeInTheDocument()
})

test('a missing item shows the not-found state', async () => {
  serve({ item: new ApiError(404, 'item not found') })
  renderPage()
  expect(await screen.findByRole('heading', { name: 'We could not find this shipment' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Back to shipments' })).toHaveAttribute('href', '/items')
})
