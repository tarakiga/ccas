import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

jest.mock('@auth0/auth0-spa-js', () => ({ Auth0Client: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/work',
  useSearchParams: () => new URLSearchParams(),
}))

const apiFetch = jest.fn()
jest.mock('@/lib/platform/api/client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

import { StepDialogsContext, type StepDialogs } from '@/components/platform/steps/StepDialogs'
import type { WorkRow } from '@/lib/platform/api/endpoints/work'
import type { Me } from '@/lib/platform/api/types'
import type { Level } from '@/lib/platform/permissions'
import { makeSession, SessionWrapper } from '@/lib/platform/session/testing'
import type { Session } from '@/lib/platform/session/useSession'
import { MyWork, WORK_ROWS } from './MyWork'

const ME = 'p1'

function row(n: number, overrides: Partial<WorkRow> = {}): WorkRow {
  return {
    instance_id: `i${n}`,
    item_id: `item${n}`,
    item_reference: `SHP-${n}`,
    item_values: {},
    branch_id: 'b1',
    step_id: 's1',
    step_name: 'Clear customs',
    department_id: 'd1',
    department_name: 'Customs',
    owner_person_id: ME,
    owner_name: 'Sam Rivera',
    owner_source: 'role_at_branch',
    target_date: '2026-12-10',
    overdue_days: 0,
    level: 0,
    waiting: false,
    waiting_party_label: null,
    waiting_expected_on: null,
    status: 'open',
    step_key: 'clear',
    owner_role_id: 'r1',
    alternate_role_id: null,
    optional: false,
    automatic: false,
    kit: null,
    lock_version: 3,
    ...overrides,
  }
}

const INSIGHTS = {
  stats: {
    on_time_by_step: 82, on_time_by_item: 75, goal_percent: 90, avg_delay_days: 1, overdue_steps: 1,
    overdue_items: 1, with_management: 0, open_steps: 3, open_items: 3, due_within_2_days: 0,
    waiting_external_steps: 0, waiting_external_days: 0,
  },
  stages: [],
  departments: [{ id: 'd1', name: 'Customs', open: 3, overdue: 1, on_time_percent: 70, avg_delay_days: 1 }],
  slowest_steps: [],
  overdue: [],
  branches: [],
}

function serve({ work = [row(1)], unowned = [] as WorkRow[] } = {}) {
  apiFetch.mockImplementation((path: string) => {
    if (path === '/workspaces/w1/my-work') return Promise.resolve(work)
    if (path === '/workspaces/w1/unowned') return Promise.resolve(unowned)
    if (path === '/workspaces/w1/insights') return Promise.resolve(INSIGHTS)
    return Promise.reject(new Error(`unexpected ${path}`))
  })
}

function dialogsMock(): jest.Mocked<StepDialogs> {
  return {
    openComplete: jest.fn(),
    openSkip: jest.fn(),
    openWaiting: jest.fn(),
    openSendBack: jest.fn(),
    openReassign: jest.fn(),
    openReopen: jest.fn(),
  }
}

function renderWork(o: { level?: Level; me?: Partial<Me>; session?: Partial<Session>; dialogs?: StepDialogs } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const session = makeSession({
    level: o.level ?? '2',
    me: o.me,
    session: {
      roles: [{ id: 'r1', department_id: 'd1', name: 'Clerk', level: o.level ?? '2' }],
      departments: [
        { id: 'd1', name: 'Customs', head_person_id: null },
        { id: 'd2', name: 'Warehouse', head_person_id: null },
      ],
      ...o.session,
    },
  })
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={client}>
      <SessionWrapper session={session}>
        <StepDialogsContext.Provider value={o.dialogs ?? dialogsMock()}>{children}</StepDialogsContext.Provider>
      </SessionWrapper>
    </QueryClientProvider>
  )
  return render(wrap(<MyWork />))
}

function workCalls() {
  return apiFetch.mock.calls.filter(([path]) => path === '/workspaces/w1/my-work').map(([, opts]) => opts.query)
}

beforeEach(() => apiFetch.mockReset())

it('assigned to me is default for team member', async () => {
  serve()
  renderWork()
  expect(await screen.findByRole('heading', { level: 1, name: 'My work' })).toBeInTheDocument()
  const scope = screen.getByRole('group', { name: 'Show steps' })
  expect(within(scope).getByRole('button', { name: /Assigned to me/ })).toHaveAttribute('aria-pressed', 'true')
  expect(within(scope).getByRole('button', { name: /My department/ })).toHaveAttribute('aria-pressed', 'false')
  expect(workCalls()[0]).toEqual({ scope: 'mine', department_id: null, branch_id: null })
  expect(screen.queryByRole('combobox', { name: 'Department' })).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Unowned work' })).not.toBeInTheDocument()
  expect(apiFetch).not.toHaveBeenCalledWith('/workspaces/w1/unowned', expect.anything())
})

it('department scope refetches with scope department', async () => {
  serve()
  renderWork()
  await screen.findByText('SHP-1')
  await userEvent.click(screen.getByRole('button', { name: /My department/ }))
  await screen.findByText(/Steps waiting for Customs/)
  expect(workCalls()).toContainEqual({ scope: 'department', department_id: null, branch_id: null })
  expect(screen.getByRole('button', { name: /My department/ })).toHaveAttribute('aria-pressed', 'true')
})

it('department head starts on my department', async () => {
  serve()
  renderWork({ session: { departments: [{ id: 'd1', name: 'Customs', head_person_id: ME }] } })
  await screen.findByText('SHP-1')
  expect(workCalls()[0]).toEqual({ scope: 'department', department_id: null, branch_id: null })
})

it('admin sees department select and unowned card', async () => {
  const dialogs = dialogsMock()
  serve({
    work: [row(1, { owner_person_id: 'p9', owner_name: 'Ana Lopez' })],
    unowned: [row(7, { owner_person_id: null, owner_name: null, owner_source: 'unowned' })],
  })
  renderWork({ level: 'admin', dialogs, me: { role_id: 'r-admin' } })
  const select = await screen.findByRole('combobox', { name: 'Department' })
  expect(within(select).getByRole('option', { name: 'All departments' })).toBeInTheDocument()
  expect(screen.queryByRole('group', { name: 'Show steps' })).not.toBeInTheDocument()
  expect(workCalls()[0]).toEqual({ scope: 'all', department_id: null, branch_id: null })

  await userEvent.selectOptions(select, 'd2')
  expect(workCalls()).toContainEqual({ scope: 'all', department_id: 'd2', branch_id: null })

  const unowned = screen.getByRole('region', { name: 'Unowned work' })
  expect(within(unowned).getByText('1 unowned')).toBeInTheDocument()
  expect(await within(unowned).findByText('SHP-7')).toBeInTheDocument()
  // Needs: the owner role of the row's own step.
  expect(within(unowned).getByText('Clerk')).toBeInTheDocument()
  await userEvent.click(within(unowned).getByRole('button', { name: 'Reassign SHP-7' }))
  expect(dialogs.openReassign).toHaveBeenCalledWith(expect.objectContaining({ instanceId: 'i7', itemId: 'item7' }))

  // An admin who is not the owner completes on behalf.
  const steps = screen.getByRole('region', { name: 'Steps to complete' })
  await userEvent.click(await within(steps).findByRole('button', { name: 'Complete on behalf' }))
  expect(dialogs.openComplete).toHaveBeenCalledWith(expect.objectContaining({ instanceId: 'i1' }), { onBehalf: true })
})

it('level 1 sees the limited access badge and no actions on steps not theirs', async () => {
  const dialogs = dialogsMock()
  serve({ work: [row(1, { owner_person_id: 'p9', owner_name: 'Ana Lopez', owner_source: 'department_head' })] })
  // Not the owner and not a holder of the step's role.
  renderWork({ level: '1', dialogs, me: { role_id: 'r-other' } })
  await screen.findByText('SHP-1')
  expect(screen.getByText('Limited access: you can complete your own steps')).toBeInTheDocument()
  expect(screen.queryByText('Read-only access')).not.toBeInTheDocument()
  const steps = screen.getByRole('region', { name: 'Steps to complete' })
  expect(within(steps).queryByRole('button', { name: /Complete/ })).not.toBeInTheDocument()
  expect(within(steps).queryByRole('button', { name: /More actions/ })).not.toBeInTheDocument()
})

it('level 1 completes their own step and sees no other actions', async () => {
  const dialogs = dialogsMock()
  serve({ work: [row(1)] })
  renderWork({ level: '1', dialogs })
  await userEvent.click(await screen.findByRole('button', { name: 'Complete step' }))
  expect(dialogs.openComplete).toHaveBeenCalledWith(expect.objectContaining({ instanceId: 'i1', stepName: 'Clear customs' }), {
    onBehalf: false,
  })
  expect(screen.queryByRole('button', { name: /More actions/ })).not.toBeInTheDocument()
})

it('auditor sees read-only badge and no actions', async () => {
  serve({ work: [row(1)] })
  renderWork({ level: 'auditor', me: { role_id: 'r-audit' } })
  await screen.findByText('SHP-1')
  expect(screen.getByText('Read-only access')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Complete/ })).not.toBeInTheDocument()
})

it('a step renamed in a later workflow version still gives the owner complete', async () => {
  // The published workflow no longer has this step id or name: the row's own step data decides.
  const dialogs = dialogsMock()
  serve({ work: [row(1, { step_id: 's-old', step_name: 'Clear customs (old name)', step_key: 'clear_v1', optional: true })] })
  renderWork({ dialogs })
  await userEvent.click(await screen.findByRole('button', { name: 'Complete step' }))
  expect(dialogs.openComplete).toHaveBeenCalledWith(
    expect.objectContaining({ stepId: 's-old', stepKey: 'clear_v1', ownerRoleId: 'r1', optional: true, lockVersion: 3 }),
    { onBehalf: false },
  )
  expect(apiFetch).not.toHaveBeenCalledWith('/workspaces/w1/workflow', expect.anything())
})

it('rows sorted as returned and show 12 then show all', async () => {
  // The API sorts by days overdue; the screen keeps that order.
  const work = Array.from({ length: 15 }, (_, i) => row(i + 1, { overdue_days: 20 - i, level: 2 }))
  serve({ work })
  renderWork()
  const steps = await screen.findByRole('region', { name: 'Steps to complete' })
  await within(steps).findByText('SHP-1')
  const refs = () => within(steps).getAllByRole('link').map((a) => a.textContent)
  expect(WORK_ROWS).toBe(12)
  expect(refs()).toEqual(work.slice(0, 12).map((r) => r.item_reference))
  await userEvent.click(within(steps).getByRole('button', { name: 'Show all 15' }))
  expect(refs()).toEqual(work.map((r) => r.item_reference))
  expect(within(steps).getByText('20 days overdue')).toBeInTheDocument()
})

it('waiting row shows party badge', async () => {
  const dialogs = dialogsMock()
  serve({
    work: [
      row(1, { status: 'waiting', waiting: true, waiting_party_label: 'Customs broker', waiting_expected_on: '2026-12-24' }),
      row(2, { status: 'rework' }),
    ],
  })
  renderWork({ dialogs })
  expect(await screen.findByText('Waiting on Customs broker')).toBeInTheDocument()
  expect(screen.getByText('Expected 24 Dec 2026')).toBeInTheDocument()
  expect(screen.getByText('Rework')).toBeInTheDocument()

  // A waiting step cannot be completed; its menu offers to resume.
  const first = screen.getByText('SHP-1').closest('tr') as HTMLElement
  expect(within(first).queryByRole('button', { name: 'Complete step' })).not.toBeInTheDocument()
  await userEvent.click(within(first).getByRole('button', { name: 'More actions for SHP-1' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'No longer waiting: resume' }))
  expect(dialogs.openWaiting).toHaveBeenCalledWith(expect.objectContaining({ instanceId: 'i1' }), { waiting: false })
})

it('shows the empty state when nothing is waiting', async () => {
  serve({ work: [] })
  renderWork()
  expect(await screen.findByText('You are all caught up')).toBeInTheDocument()
})
