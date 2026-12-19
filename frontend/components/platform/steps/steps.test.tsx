import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))

const apiFetch = jest.fn()
// The real ApiError (read lazily: the client and auth modules import each other).
jest.mock('@/lib/platform/api/client', () => ({
  get ApiError() {
    return jest.requireActual('@/lib/platform/api/client').ApiError
  },
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}))

import { ApiError } from '@/lib/platform/api/client'
import type { ItemDetail, ItemStep } from '@/lib/platform/api/endpoints/items'
import type { Department, Me, OptionList, Role } from '@/lib/platform/api/types'
import { todayIn } from '@/lib/platform/api/endpoints/work'
import { todayIso } from '@/lib/platform/forms/validate'
import type { Level } from '@/lib/platform/permissions'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import { StepDialogsProvider, useStepDialogs, type StepDialogTarget } from './StepDialogs'

/** Today in the test organisation's time zone (UTC), as the dialogs take it. */
const orgToday = () => todayIn('UTC')

const DEPARTMENTS: Department[] = [
  { id: 'd1', name: 'Customs', head_person_id: 'p-head' },
  { id: 'd2', name: 'Transport', head_person_id: null },
]

const ROLES: Role[] = [
  { id: 'r-admin', department_id: 'd2', name: 'Administrator', level: 'admin' },
  { id: 'r-clerk', department_id: 'd1', name: 'Customs clerk', level: '2' },
  { id: 'r-lead', department_id: 'd1', name: 'Customs lead', level: '3' },
  { id: 'r-driver', department_id: 'd2', name: 'Driver', level: '2' },
  { id: 'r-viewer', department_id: 'd1', name: 'Viewer', level: '1' },
]

const LISTS: OptionList[] = [
  {
    id: 'l-delay',
    name: 'Delay reason',
    system: true,
    template_code: null,
    key: 'delay_reason',
    values: [
      { id: 'v-work', label: 'Workload', position: 0, archived_at: null, colour: null },
      { id: 'v-old', label: 'Old reason', position: 1, archived_at: '2026-01-01T00:00:00Z', colour: null },
    ],
  },
  {
    id: 'l-wait',
    name: 'Waiting on',
    system: true,
    template_code: null,
    key: 'waiting_on',
    values: [
      { id: 'v-bank', label: 'Bank', position: 0, archived_at: null, colour: null },
      { id: 'v-supplier', label: 'Supplier', position: 1, archived_at: null, colour: null },
    ],
  },
]

function step(n: number, overrides: Partial<ItemStep> = {}): ItemStep {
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
    lock_version: 3,
    waiting_party_label: null,
    waiting_expected_on: null,
    waiting_since: null,
    owner_role_id: 'r-clerk',
    alternate_role_id: 'r-lead',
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

function makeItem(open: Partial<ItemStep> = {}, others: ItemStep[] = []): ItemDetail {
  const steps = [
    step(1, {
      step_key: 'docs',
      step_name: 'Collect documents',
      status: 'done',
      owner_person_id: 'p-omar',
      owner_name: 'Omar Haddad',
    }),
    step(2, {
      step_key: 'clear',
      step_name: 'Clear customs',
      status: 'open',
      owner_person_id: 'p-omar',
      owner_name: 'Omar Haddad',
      target_date: '2026-12-10',
      ...open,
    }),
    step(3, { step_key: 'deliver', step_name: 'Deliver', department_id: 'd2', owner_role_id: 'r-driver', alternate_role_id: null }),
    ...others,
  ]
  return {
    id: 'item1',
    workspace_id: 'w1',
    version_id: 'v1',
    reference: 'SHP-1',
    branch_id: 'b1',
    values: {},
    key_date: null,
    key_date_changes: 0,
    key_date_change_limit: null,
    deadline: null,
    status: 'open',
    created_at: '2026-12-01T08:00:00Z',
    created_by: 'p1',
    steps,
    display_status: 'open',
    risk: 'low',
    days_late: 0,
    ...{},
  }
}

function target(item: ItemDetail, key = 'clear'): StepDialogTarget {
  const s = item.steps.find((x) => x.step_key === key)!
  return {
    workspaceId: 'w1',
    itemId: item.id,
    itemReference: item.reference,
    branchId: item.branch_id,
    instanceId: s.instance_id,
    stepId: s.step_id,
    stepKey: s.step_key,
    stepName: s.step_name,
    departmentName: 'Customs',
    ownerName: s.owner_name,
    ownerRoleId: s.owner_role_id,
    alternateRoleId: s.alternate_role_id,
    optional: s.optional,
    automatic: s.automatic,
    kit: s.kit,
    lockVersion: s.lock_version,
  }
}

const PEOPLE = [
  { id: 'p-zed', full_name: 'Zed Driver', role_id: 'r-driver', status: 'active' },
  { id: 'p-amy', full_name: 'Amy Clerk', role_id: 'r-clerk', status: 'active' },
  { id: 'p-gone', full_name: 'Gone Person', role_id: 'r-clerk', status: 'deactivated' },
  { id: 'p-view', full_name: 'Vic Viewer', role_id: 'r-viewer', status: 'active' },
  { id: 'p-omar', full_name: 'Omar Haddad', role_id: 'r-clerk', status: 'active' },
  { id: 'p-bea', full_name: 'Bea Lead', role_id: 'r-lead', status: 'active' },
  { id: 'p-head', full_name: 'Hana Head', role_id: 'r-driver', status: 'active' },
  { id: 'p-otto', full_name: 'Otto Elsewhere', role_id: 'r-clerk', status: 'active', branch_id: 'b2' },
  { id: 'p-nina', full_name: 'Nina Northside', role_id: 'r-clerk', status: 'active', branch_id: 'b1' },
].map((p) => ({
  email: `${p.id}@m.test`,
  branch_id: null as string | null,
  away_from: null,
  away_until: null,
  stand_in_person_id: null,
  successor_person_id: null,
  ...p,
}))

type Post = { path: string; body: unknown }

/** Serves the item and people; records posts and answers them with `reply`. */
function serve(item: ItemDetail, reply: (post: Post) => unknown = () => ({ opened: [] })) {
  const posts: Post[] = []
  let itemReads = 0
  apiFetch.mockImplementation(async (path: string, opts: { method?: string; body?: unknown } = {}) => {
    if (opts.method === 'POST') {
      const post = { path, body: opts.body }
      posts.push(post)
      return reply(post)
    }
    if (path === `/items/${item.id}`) {
      itemReads += 1
      return item
    }
    if (path === '/people') return PEOPLE
    throw new Error(`unexpected ${path}`)
  })
  return { posts, itemReads: () => itemReads }
}

type Opener = (d: ReturnType<typeof useStepDialogs>) => void

function Harness({ open }: { open: Opener }) {
  const dialogs = useStepDialogs()
  return (
    <button type="button" onClick={() => open(dialogs)}>
      Open
    </button>
  )
}

async function renderDialogs(open: Opener, o: { level?: Level; me?: Partial<Me>; timeZone?: string } = {}) {
  const session = makeSession({
    level: o.level ?? '2',
    me: { id: 'p-omar', role_id: 'r-clerk', ...o.me },
    session: { departments: DEPARTMENTS, roles: ROLES, optionLists: LISTS },
  })
  if (o.timeZone) {
    session.organisation = { ...session.organisation, time_zone: o.timeZone }
    session.format = { ...session.format, timeZone: o.timeZone }
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SessionWrapper session={session}>
        <StepDialogsProvider>
          <Harness open={open} />
        </StepDialogsProvider>
      </SessionWrapper>
    </QueryClientProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Open' }))
  return { client }
}

/** The dialog called `name`, once the item has loaded (the loading dialog shares its title). */
async function findDialog(name: string): Promise<HTMLElement> {
  await waitFor(() => expect(screen.queryByText('Loading the step.')).not.toBeInTheDocument())
  return screen.findByRole('dialog', { name })
}

const ADMIN = { level: 'admin' as Level, me: { id: 'p-ada', role_id: 'r-admin' } }

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + days)
  return todayIso(d)
}

beforeEach(() => {
  apiFetch.mockReset()
})

test('complete requires on-behalf reason for admin acting on behalf', async () => {
  const item = makeItem()
  const api = serve(item)
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: true }), ADMIN)

  const dialog = await findDialog('Complete step')
  expect(dialog).toHaveTextContent('SHP-1 · 1.2 Clear customs')
  expect(
    within(dialog).getByText(
      'You are completing this on behalf of Omar Haddad (Customs clerk, alternate Customs lead, Customs). Your name, theirs and your reason go into the audit trail.',
    ),
  ).toBeInTheDocument()
  const reason = within(dialog).getByLabelText(/Reason for completing on behalf/)
  expect(reason).toHaveAttribute('placeholder', 'For example: owner is travelling and confirmed by phone')

  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  expect(await within(dialog).findByText('Nothing has been saved yet.')).toBeInTheDocument()
  expect(reason).toHaveAttribute('aria-invalid', 'true')
  expect(within(dialog).getAllByText('Enter the reason for completing on behalf.').length).toBeGreaterThan(0)
  expect(api.posts).toHaveLength(0)

  await userEvent.type(reason, 'Owner is travelling')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect(api.posts[0].path).toBe('/steps/i2/complete')
  expect(api.posts[0].body).toEqual({
    lock_version: 3,
    values: {},
    done_on: orgToday(),
    on_behalf_reason: 'Owner is travelling',
  })
})

test('level 1 completes own step without date or on-behalf controls', async () => {
  const item = makeItem()
  const api = serve(item)
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }), { level: '1' })

  const dialog = await findDialog('Complete step')
  expect(within(dialog).queryByLabelText(/Date completed/)).not.toBeInTheDocument()
  expect(within(dialog).queryByLabelText(/Reason for completing on behalf/)).not.toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect(api.posts[0].body).toEqual({ lock_version: 3, values: {} })
})

test('level 1 who does not own the step gets no dialog', async () => {
  const item = makeItem()
  const api = serve(item)
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: true }), {
    level: '1',
    me: { id: 'p-view', role_id: 'r-viewer' },
  })
  const dialog = await findDialog('Complete step')
  expect(await within(dialog).findByText('You cannot do this on this step now. The page shows its latest state.')).toBeInTheDocument()
  expect(within(dialog).queryByRole('button', { name: 'Complete step' })).not.toBeInTheDocument()
  expect(api.posts).toHaveLength(0)
})

test('an item that is no longer open allows no step dialog', async () => {
  const item = { ...makeItem(), status: 'done' }
  serve(item)
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const dialog = await findDialog('Complete step')
  expect(await within(dialog).findByText('This item is no longer open.')).toBeInTheDocument()
  expect(within(dialog).queryByLabelText(/Date completed/)).not.toBeInTheDocument()
})

test('delay reason shown only when overdue', async () => {
  const late = makeItem({ overdue_days: 2 })
  serve(late)
  await renderDialogs((d) => d.openComplete(target(late), { onBehalf: false }))
  let dialog = await findDialog('Complete step')
  expect(within(dialog).getByText(/This step is 2 days past its target of 10 Dec 2026\. Completing it stops the escalation\./)).toBeInTheDocument()
  const select = within(dialog).getByLabelText(/Reason for the delay/)
  // Archived values are not offered.
  expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose one', 'Workload'])
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

  const onTime = makeItem({ overdue_days: 0 })
  serve(onTime)
  await userEvent.click(screen.getByRole('button', { name: 'Open' }))
  dialog = await findDialog('Complete step')
  await within(dialog).findByLabelText(/Date completed/)
  expect(within(dialog).queryByLabelText(/Reason for the delay/)).not.toBeInTheDocument()
  expect(within(dialog).queryByText(/past its target/)).not.toBeInTheDocument()
})

test('date completed cannot be in the future', async () => {
  const item = makeItem({
    fields: [
      { key: 'permit', label: 'Permit number', type: 'text', option_list_id: null, position: 0, required: true },
      { key: 'scan', label: 'Scan', type: 'document', option_list_id: null, position: 1, required: false },
    ],
  })
  const api = serve(item)
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const dialog = await findDialog('Complete step')
  // Document fields wait for Plan 2b.
  expect(within(dialog).queryByLabelText(/Scan/)).not.toBeInTheDocument()
  const date = within(dialog).getByLabelText(/Date completed/)
  expect(date).toHaveValue(orgToday())
  expect(date).toHaveAttribute('max', orgToday())
  expect(within(dialog).getByText('More than a day back is flagged as backdated.')).toBeInTheDocument()

  await userEvent.type(within(dialog).getByLabelText(/Permit number/), 'P-1')
  await userEvent.clear(date)
  await userEvent.type(date, addDays(orgToday(), 1))
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  expect((await within(dialog).findAllByText('Choose today or an earlier date.')).length).toBeGreaterThan(0)
  expect(api.posts).toHaveLength(0)

  await userEvent.clear(date)
  await userEvent.type(date, addDays(orgToday(), -2))
  await userEvent.type(within(dialog).getByLabelText(/Notes/), 'Filed late')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect(api.posts[0].body).toEqual({
    lock_version: 3,
    values: { permit: 'P-1' },
    done_on: addDays(orgToday(), -2),
    note: 'Filed late',
  })
})

test('a 422 on a step field shows under that field', async () => {
  const item = makeItem({
    fields: [{ key: 'permit', label: 'Permit number', type: 'text', option_list_id: null, position: 0, required: false }],
  })
  serve(item, () => {
    throw new ApiError(422, { errors: { permit: 'Unknown permit' } })
  })
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const dialog = await findDialog('Complete step')
  await userEvent.type(within(dialog).getByLabelText(/Permit number/), 'P-9')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  const input = within(dialog).getByLabelText(/Permit number/)
  await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
  expect(within(dialog).getAllByText('Unknown permit').length).toBeGreaterThan(0)
})

test('skip requires reason and posts skip', async () => {
  const item = makeItem({ optional: true })
  const api = serve(item)
  await renderDialogs((d) => d.openSkip(target(item)))
  const dialog = await findDialog('Complete step')
  const skipMode = within(dialog).getByRole('button', { name: 'Skip with a reason' })
  expect(skipMode).toHaveAttribute('aria-pressed', 'true')
  expect(
    within(dialog).getByText(
      'This step is optional. Skipping moves SHP-1 on to the next step. The skip, your name and your reason are recorded, and the step counts as skipped, not as on time or late.',
    ),
  ).toBeInTheDocument()

  await userEvent.click(within(dialog).getByRole('button', { name: 'Skip this step' }))
  expect((await within(dialog).findAllByText('Enter the reason for skipping.')).length).toBeGreaterThan(0)
  expect(api.posts).toHaveLength(0)

  await userEvent.type(within(dialog).getByLabelText(/Reason for skipping/), 'Not selected for a random check')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Skip this step' }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect(api.posts[0]).toEqual({ path: '/steps/i2/skip', body: { lock_version: 3, reason: 'Not selected for a random check' } })

  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

test('segmented control switches an optional step to complete', async () => {
  const item = makeItem({ optional: true })
  serve(item)
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const dialog = await findDialog('Complete step')
  expect(within(dialog).getByRole('button', { name: 'Complete it' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Skip with a reason' }))
  expect(await screen.findByLabelText(/Reason for skipping/)).toBeInTheDocument()
})

test('complete dialog shows conflict and refetches on 409', async () => {
  const item = makeItem()
  const api = serve(item, () => {
    throw new ApiError(409, { detail: 'this step has changed; reload and try again' })
  })
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const dialog = await findDialog('Complete step')
  await within(dialog).findByLabelText(/Date completed/)
  expect(api.itemReads()).toBe(1)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  expect(await within(dialog).findByText('this step has changed; reload and try again')).toBeInTheDocument()
  await waitFor(() => expect(api.itemReads()).toBe(2))
  expect(screen.getByRole('dialog', { name: 'Complete step' })).toBeInTheDocument()
})

test('a 403 says the page was refreshed', async () => {
  const item = makeItem()
  const api = serve(item, () => {
    throw new ApiError(403, { detail: 'you cannot complete this step' })
  })
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const dialog = await findDialog('Complete step')
  await within(dialog).findByLabelText(/Date completed/)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  expect(await within(dialog).findByText('You can no longer do this. The page has been refreshed.')).toBeInTheDocument()
  await waitFor(() => expect(api.itemReads()).toBe(2))
})

test('waiting requires party and date', async () => {
  const item = makeItem()
  const api = serve(item, () => step(2, { status: 'waiting_external' }))
  await renderDialogs((d) => d.openWaiting(target(item), { waiting: true }))
  const dialog = await findDialog('Waiting on an external party')
  const date = within(dialog).getByLabelText(/When do you expect it/)
  expect(date).toHaveValue(addDays(orgToday(), 3))
  expect(date).toHaveAttribute('min', orgToday())

  await userEvent.clear(date)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as waiting' }))
  expect((await within(dialog).findAllByText('Choose who you are waiting on.')).length).toBeGreaterThan(0)
  expect(within(dialog).getAllByText('Choose a date for when you expect it.').length).toBeGreaterThan(0)
  expect(api.posts).toHaveLength(0)

  await userEvent.selectOptions(within(dialog).getByLabelText(/Who are you waiting on/), 'Supplier')
  await userEvent.type(date, addDays(orgToday(), 5))
  await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as waiting' }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect(api.posts[0]).toEqual({
    path: '/steps/i2/waiting',
    body: { waiting: true, party_value_id: 'v-supplier', expected_on: addDays(orgToday(), 5) },
  })
  expect(await screen.findByRole('status')).toHaveTextContent('Clear customs is waiting on Supplier. Escalation is paused for this step.')
})

test('resume posts waiting false without a dialog and shows a toast', async () => {
  const item = makeItem({ status: 'waiting_external', waiting_party_label: 'Bank' })
  const api = serve(item, () => step(2, { status: 'open' }))
  await renderDialogs((d) => d.openWaiting(target(item), { waiting: false }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect(api.posts[0]).toEqual({ path: '/steps/i2/waiting', body: { waiting: false } })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(await screen.findByRole('status')).toHaveTextContent('Clear customs is no longer waiting. Escalation has resumed.')
})

test('send back targets first predecessor', async () => {
  const item = makeItem({ after_keys: ['docs', 'deliver'] })
  const api = serve(item, () => item.steps[0])
  await renderDialogs((d) => d.openSendBack(target(item)), { level: '3', me: { id: 'p-head', role_id: 'r-lead' } })
  const dialog = await findDialog('Send back to the previous owner')
  expect(
    within(dialog).getByText(
      'SHP-1 goes back to "Collect documents", owned by Omar Haddad in Customs. Your step closes until they complete theirs again. It is counted as rework against the step that let it through, and shows in Metrics.',
    ),
  ).toBeInTheDocument()
  await userEvent.type(within(dialog).getByLabelText(/What needs to be put right/), 'Declaration number does not match')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect(api.posts[0]).toEqual({
    path: '/steps/i2/send-back',
    body: { to_step_key: 'docs', reason: 'Declaration number does not match' },
  })
})

test('send back falls back to the previous step by position', async () => {
  const item = makeItem({ after_keys: [] })
  const api = serve(item, () => item.steps[0])
  await renderDialogs((d) => d.openSendBack(target(item)), { level: '3', me: { id: 'p-head', role_id: 'r-lead' } })
  const dialog = await findDialog('Send back to the previous owner')
  await userEvent.type(within(dialog).getByLabelText(/What needs to be put right/), 'Wrong file')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect((api.posts[0].body as { to_step_key: string }).to_step_key).toBe('docs')
})

test('level 2 owner gets no send back dialog', async () => {
  const item = makeItem()
  serve(item)
  await renderDialogs((d) => d.openSendBack(target(item)))
  const dialog = await findDialog('Send back to the previous owner')
  expect(await within(dialog).findByText('You cannot do this on this step now. The page shows its latest state.')).toBeInTheDocument()
  expect(within(dialog).queryByRole('button', { name: 'Send back' })).not.toBeInTheDocument()
})

test('reassign lists same department first', async () => {
  // The alternate role is a level 1 role: level is not part of who may own a step.
  const item = makeItem({ overdue_days: 2, owner_source: 'role_at_branch', alternate_role_id: 'r-viewer' })
  const api = serve(item, () => step(2, { owner_name: 'Amy Clerk' }))
  await renderDialogs((d) => d.openReassign(target(item)), ADMIN)
  const dialog = await findDialog('Reassign step')
  expect(within(dialog).getByText('Now with Omar Haddad (Role holder at this branch).')).toBeInTheDocument()
  const select = await within(dialog).findByLabelText(/Give this step to/)
  await waitFor(() => expect(within(select).getAllByRole('option').length).toBeGreaterThan(1))
  // Who may own the step, as the API decides (canOwnStep): active holders of the owner or
  // alternate role at the item's branch (or all branches), and the department head.
  // Customs first, then by name. Not offered: Bea Lead (Customs, but holds neither role),
  // Zed Driver (other role), Otto Elsewhere (role holder tied to another branch), Gone Person.
  expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
    'Choose one',
    'Amy Clerk · Customs clerk, Customs',
    'Nina Northside · Customs clerk, Customs',
    'Omar Haddad · Customs clerk, Customs',
    'Vic Viewer · Viewer, Customs',
    'Hana Head · Driver, Transport',
  ])
  expect(within(dialog).getByText('People in Customs are listed first. This changes the owner of this one step on SHP-1 only.')).toBeInTheDocument()
  expect(
    within(dialog).getByText(
      'Lateness follows who held the step. Omar Haddad keeps the 2 days it has been late so far. The new owner is measured from today. The change, your name and your reason are recorded.',
    ),
  ).toBeInTheDocument()

  await userEvent.selectOptions(select, 'p-amy')
  await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'On leave until next week')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reassign' }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect(api.posts[0]).toEqual({
    path: '/steps/i2/reassign',
    body: { to_person_id: 'p-amy', reason: 'On leave until next week' },
  })
  expect(await screen.findByRole('status')).toHaveTextContent('Clear customs is now with Amy Clerk.')
})

test('a loading dialog shows while the item loads', async () => {
  const item = makeItem()
  let release: (value: ItemDetail) => void = () => undefined
  apiFetch.mockImplementation(
    (path: string) =>
      new Promise((resolve, reject) => {
        if (path === `/items/${item.id}`) release = resolve
        else reject(new Error(`unexpected ${path}`))
      }),
  )
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const loading = await screen.findByRole('dialog', { name: 'Complete step' })
  expect(within(loading).getByText('Loading the step.')).toBeInTheDocument()
  await act(async () => release(item))
  expect(await screen.findByLabelText(/Date completed/)).toBeInTheDocument()
})

test('the conflict message stays when the refreshed step can no longer be completed', async () => {
  let item = makeItem()
  const api = serve(item, () => {
    item = makeItem({ status: 'done' })
    apiFetch.mockImplementation(async (path: string) => {
      if (path === `/items/${item.id}`) return item
      throw new Error(`unexpected ${path}`)
    })
    throw new ApiError(409, { detail: 'this step has changed; reload and try again' })
  })
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const dialog = await findDialog('Complete step')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  const locked = await screen.findByText('You cannot do this on this step now. The page shows its latest state.')
  const replaced = locked.closest('[role="dialog"]') as HTMLElement
  expect(within(replaced).getByText('this step has changed; reload and try again')).toBeInTheDocument()
  expect(api.posts).toHaveLength(1)
})

test('waiting shows a note error from the API under the note', async () => {
  const item = makeItem()
  serve(item, () => {
    throw new ApiError(422, { errors: { reason: 'Keep the reason under 1000 characters' } })
  })
  await renderDialogs((d) => d.openWaiting(target(item), { waiting: true }))
  const dialog = await findDialog('Waiting on an external party')
  await userEvent.selectOptions(within(dialog).getByLabelText(/Who are you waiting on/), 'Bank')
  await userEvent.type(within(dialog).getByLabelText(/^Note/), 'Long note')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as waiting' }))
  const note = within(dialog).getByLabelText(/^Note/)
  await waitFor(() => expect(note).toHaveAttribute('aria-invalid', 'true'))
  expect(within(dialog).getAllByText('Keep the reason under 1000 characters').length).toBeGreaterThan(0)
})

test('reopen asks for a reason and posts it', async () => {
  const item = makeItem()
  const api = serve(item, () => item.steps[0])
  await renderDialogs((d) => d.openReopen(target(item, 'docs')), { level: '3', me: { id: 'p-head', role_id: 'r-lead' } })
  const dialog = await findDialog('Reopen a completed step')
  expect(dialog).toHaveTextContent('SHP-1 · Collect documents')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reopen step' }))
  expect((await within(dialog).findAllByText('Enter the reason for reopening.')).length).toBeGreaterThan(0)
  await userEvent.type(within(dialog).getByLabelText(/Reason for reopening/), 'The wrong duty amount was recorded')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reopen step' }))
  await waitFor(() => expect(api.posts).toHaveLength(1))
  expect(api.posts[0]).toEqual({ path: '/steps/i1/reopen', body: { reason: 'The wrong duty amount was recorded' } })
})

test('toast names next owner', async () => {
  const item = makeItem()
  serve(item, () => ({
    opened: [step(3, { step_name: 'Deliver', status: 'open', owner_person_id: 'p-lina', owner_name: 'Lina Said' })],
  }))
  const { client } = await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const invalidate = jest.spyOn(client, 'invalidateQueries')
  const dialog = await findDialog('Complete step')
  await within(dialog).findByLabelText(/Date completed/)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Deliver can now start, owned by Lina Said.')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ws', 'w1'] })
})

test('toast names the role queue when the next step has no owner', async () => {
  const item = makeItem()
  serve(item, () => ({
    opened: [step(3, { step_name: 'Deliver', status: 'open', owner_role_id: 'r-driver', owner_name: null })],
  }))
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const dialog = await findDialog('Complete step')
  await within(dialog).findByLabelText(/Date completed/)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Deliver can now start, owned by the Driver queue.')
  await act(async () => undefined)
})

test('completion fields have the item form limits: text length and 0 or more', async () => {
  const item = makeItem({
    fields: [
      { key: 'permit', label: 'Permit number', type: 'text', option_list_id: null, position: 0, required: false },
      { key: 'remarks', label: 'Remarks', type: 'long_text', option_list_id: null, position: 1, required: false },
      { key: 'count', label: 'Packages', type: 'number', option_list_id: null, position: 2, required: false },
      { key: 'fee', label: 'Fee', type: 'money', option_list_id: null, position: 3, required: false },
    ],
  })
  const api = serve(item)
  await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }))
  const dialog = await findDialog('Complete step')
  await userEvent.click(within(dialog).getByLabelText(/Permit number/))
  await userEvent.paste('x'.repeat(81))
  await userEvent.click(within(dialog).getByLabelText(/Remarks/))
  await userEvent.paste('y'.repeat(2001))
  await userEvent.type(within(dialog).getByLabelText(/Packages/), '-1')
  await userEvent.type(within(dialog).getByLabelText(/Fee/), '-2')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Complete step' }))
  expect((await within(dialog).findAllByText('Enter 0 or more.')).length).toBeGreaterThan(1)
  expect(within(dialog).getAllByText('Keep this to 80 characters or fewer.').length).toBeGreaterThan(0)
  expect(within(dialog).getAllByText('Keep this to 2000 characters or fewer.').length).toBeGreaterThan(0)
  expect(api.posts).toHaveLength(0)
})

describe('dialogs take today from the organisation time zone', () => {
  // 11:00 UTC: already the next day at UTC+14, still today in every zone up to UTC+12.
  const NOW = new Date('2026-12-19T11:00:00Z')
  const ZONE = 'Pacific/Kiritimati'
  const ORG_TODAY = '2026-12-20'

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'nextTick', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'hrtime'] })
    jest.setSystemTime(NOW)
  })
  afterEach(() => jest.useRealTimers())

  test('complete defaults the date completed to the organisation today', async () => {
    const item = makeItem()
    serve(item)
    await renderDialogs((d) => d.openComplete(target(item), { onBehalf: false }), { timeZone: ZONE })
    const dialog = await findDialog('Complete step')
    const date = await within(dialog).findByLabelText(/Date completed/)
    expect(date).toHaveValue(ORG_TODAY)
    expect(date).toHaveAttribute('max', ORG_TODAY)
  })

  test('waiting takes the expected date from the organisation today', async () => {
    const item = makeItem()
    serve(item)
    await renderDialogs((d) => d.openWaiting(target(item), { waiting: true }), { timeZone: ZONE })
    const dialog = await findDialog('Waiting on an external party')
    const date = within(dialog).getByLabelText(/When do you expect it/)
    expect(date).toHaveValue(addDays(ORG_TODAY, 3))
    expect(date).toHaveAttribute('min', ORG_TODAY)
  })
})
