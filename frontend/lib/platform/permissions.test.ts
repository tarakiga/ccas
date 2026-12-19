import { can, canChangeKeyDate, canOwnStep, stepActions, type Level } from './permissions'
import type { Department, Me, Step, StepInstance } from './api/types'

const LEVELS: Level[] = ['1', '2', '3', 'admin', 'auditor']

function allowed(action: Parameters<typeof can>[1]): Level[] {
  return LEVELS.filter((level) => can(level, action))
}

test.each([
  ['createItem', ['2', '3', 'admin']],
  ['editItem', ['2', '3', 'admin']],
  // Every recipient may mark their own alerts read (the API allows it); auditors get none.
  ['acknowledge', ['1', '2', '3', 'admin']],
  ['remind', ['2', '3', 'admin']],
  ['admin', ['admin']],
  ['audit', ['admin', 'auditor']],
  ['allWork', ['3', 'admin', 'auditor']],
] as const)('can(%s) allows exactly %j', (action, levels) => {
  expect(allowed(action)).toEqual(levels)
})

function me(over: Partial<Me> = {}): Me {
  return {
    id: 'p-me',
    email: 'me@example.test',
    full_name: 'Me',
    role_id: 'r-other',
    branch_id: null,
    status: 'active',
    away_from: null,
    away_until: null,
    stand_in_person_id: null,
    successor_person_id: null,
    level: '2',
    organisation_id: 'o1',
    preferences: { theme: 'system', email_alerts: true },
    ...over,
  }
}

function step(over: Partial<Step> = {}): Step {
  return {
    id: 's1',
    key: 'docs',
    stage_id: 'st1',
    name: 'Collect documents',
    department_id: 'd1',
    owner_role_id: 'r-owner',
    alternate_role_id: 'r-alt',
    target_days: 2,
    after_keys: [],
    critical: false,
    automatic: false,
    optional: false,
    kit: null,
    position: 1,
    ...over,
  }
}

function instance(over: Partial<StepInstance> = {}): StepInstance {
  return {
    instance_id: 'i1',
    step_id: 's1',
    step_key: 'docs',
    step_name: 'Collect documents',
    status: 'open',
    owner_person_id: 'p-someone',
    owner_source: 'role_at_branch',
    opened_at: '2026-12-01T08:00:00Z',
    target_date: '2026-12-03',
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
    ...over,
  }
}

const departments: Department[] = [{ id: 'd1', name: 'Clearance', head_person_id: 'p-head' }]

const NOTHING = { complete: null, skip: false, waiting: false, sendBack: false, reassign: false, reopen: false }

test('owner-role holder completes in their own right but cannot manage the step', () => {
  const a = stepActions({ me: me({ role_id: 'r-owner' }), level: '1', instance: instance(), step: step(), departments })
  expect(a).toEqual({ complete: 'own', skip: false, waiting: false, sendBack: false, reassign: false, reopen: false })
})

test('alternate-role holder completes in their own right', () => {
  const a = stepActions({ me: me({ role_id: 'r-alt' }), level: '2', instance: instance(), step: step(), departments })
  expect(a.complete).toBe('own')
})

test('the current owner completes and may mark the step as waiting', () => {
  const a = stepActions({ me: me({ id: 'p-someone' }), level: '2', instance: instance(), step: step(), departments })
  expect(a.complete).toBe('own')
  expect(a.waiting).toBe(true)
  expect(a.sendBack).toBe(false)
  expect(a.reassign).toBe(false)
})

test('the department head completes, and may reassign, send back and mark waiting', () => {
  const a = stepActions({ me: me({ id: 'p-head' }), level: '3', instance: instance(), step: step(), departments })
  expect(a).toEqual({ complete: 'own', skip: false, waiting: true, sendBack: true, reassign: true, reopen: false })
})

test('an admin who is none of those completes on behalf and manages the step', () => {
  const a = stepActions({ me: me({ level: 'admin' }), level: 'admin', instance: instance(), step: step(), departments })
  expect(a).toEqual({ complete: 'on_behalf', skip: false, waiting: true, sendBack: true, reassign: true, reopen: false })
})

test('level 1 with no tie to the step gets nothing', () => {
  const a = stepActions({ me: me({ level: '1' }), level: '1', instance: instance(), step: step(), departments })
  expect(a).toEqual(NOTHING)
})

test('an auditor gets nothing, even holding the role', () => {
  const a = stepActions({
    me: me({ role_id: 'r-owner', level: 'auditor' }),
    level: 'auditor',
    instance: instance(),
    step: step(),
    departments,
  })
  expect(a).toEqual(NOTHING)
})

test('an optional step can be skipped by whoever can complete it', () => {
  const a = stepActions({
    me: me({ role_id: 'r-owner' }),
    level: '2',
    instance: instance(),
    step: step({ optional: true }),
    departments,
  })
  expect(a.skip).toBe(true)
  const outsider = stepActions({ me: me(), level: '2', instance: instance(), step: step({ optional: true }), departments })
  expect(outsider.skip).toBe(false)
})

test('a role holder at another branch is not a holder for this item', () => {
  const a = stepActions({
    me: me({ role_id: 'r-owner', branch_id: 'b2' }),
    level: '2',
    instance: instance(),
    step: step(),
    departments,
    itemBranchId: 'b1',
  })
  expect(a.complete).toBeNull()
  const allBranches = stepActions({
    me: me({ role_id: 'r-owner', branch_id: null }),
    level: '2',
    instance: instance(),
    step: step(),
    departments,
    itemBranchId: 'b1',
  })
  expect(allBranches.complete).toBe('own')
})

test('step status decides which actions apply', () => {
  const head = me({ id: 'p-head' })
  const waiting = stepActions({ me: head, level: '3', instance: instance({ status: 'waiting_external' }), step: step(), departments })
  expect(waiting).toEqual({ complete: null, skip: false, waiting: true, sendBack: true, reassign: true, reopen: false })

  const done = stepActions({ me: head, level: '3', instance: instance({ status: 'done' }), step: step(), departments })
  expect(done).toEqual({ complete: null, skip: false, waiting: false, sendBack: false, reassign: false, reopen: true })

  const pending = stepActions({ me: head, level: '3', instance: instance({ status: 'pending' }), step: step(), departments })
  expect(pending).toEqual(NOTHING)
})

test('a kit step is never completed here and an automatic step is never reopened', () => {
  const head = me({ id: 'p-head' })
  const kit = stepActions({ me: head, level: '3', instance: instance(), step: step({ kit: 'inventory' }), departments })
  expect(kit.complete).toBeNull()
  const automatic = stepActions({
    me: head,
    level: '3',
    instance: instance({ status: 'done' }),
    step: step({ automatic: true }),
    departments,
  })
  expect(automatic.reopen).toBe(false)
})

test('a deactivated person gets nothing', () => {
  const a = stepActions({
    me: me({ id: 'p-head', status: 'deactivated' }),
    level: 'admin',
    instance: instance(),
    step: step(),
    departments,
  })
  expect(a).toEqual(NOTHING)
})

test('level 1 current owner completes but gets no other step action', () => {
  const a = stepActions({ me: me({ id: 'p-someone', level: '1' }), level: '1', instance: instance(), step: step(), departments })
  expect(a).toEqual({ complete: 'own', skip: false, waiting: false, sendBack: false, reassign: false, reopen: false })
  const optional = stepActions({
    me: me({ id: 'p-someone', level: '1' }),
    level: '1',
    instance: instance(),
    step: step({ optional: true }),
    departments,
  })
  expect(optional.skip).toBe(true)
  const waiting = stepActions({
    me: me({ id: 'p-someone', level: '1' }),
    level: '1',
    instance: instance({ status: 'waiting_external' }),
    step: step(),
    departments,
  })
  expect(waiting).toEqual(NOTHING)
})

test('level 1 department head gets no step action without owning or holding the role', () => {
  const head = me({ id: 'p-head', level: '1' })
  expect(stepActions({ me: head, level: '1', instance: instance(), step: step(), departments })).toEqual(NOTHING)
  expect(
    stepActions({ me: head, level: '1', instance: instance({ status: 'done' }), step: step(), departments }),
  ).toEqual(NOTHING)
  // Holding the role as well: complete only.
  const holder = stepActions({
    me: me({ id: 'p-head', role_id: 'r-owner', level: '1' }),
    level: '1',
    instance: instance(),
    step: step(),
    departments,
  })
  expect(holder).toEqual({ complete: 'own', skip: false, waiting: false, sendBack: false, reassign: false, reopen: false })
})

describe('canChangeKeyDate (mirrors manage.change_key_date)', () => {
  const heads: Department[] = [
    { id: 'd1', name: 'Customs', head_person_id: 'p-me' },
    { id: 'd2', name: 'Finance', head_person_id: 'p-me' },
  ]
  const item = (over: Partial<Parameters<typeof canChangeKeyDate>[0]['item']> = {}) => ({
    status: 'open',
    key_date_changes: 0,
    key_date_change_limit: 2 as number | null,
    steps: [{ department_id: 'd1' }],
    ...over,
  })
  const check = (level: Level, it = item(), departments = heads, person = me()) =>
    canChangeKeyDate({ me: person, level, departments, item: it })

  test('head of a department with a step on the item, under the limit', () => {
    expect(check('2')).toBe(true)
    expect(check('3')).toBe(true)
    expect(check('2', item({ key_date_change_limit: null, key_date_changes: 9 }))).toBe(true)
  })
  test('not at or past the limit unless admin', () => {
    expect(check('2', item({ key_date_changes: 2 }))).toBe(false)
    expect(check('admin', item({ key_date_changes: 5 }), [])).toBe(true)
  })
  test('heads only count for departments owning a step on the item', () => {
    expect(check('2', item({ steps: [{ department_id: 'd9' }] }))).toBe(false)
  })
  test('never level 1, auditors, inactive people or closed items', () => {
    expect(check('1')).toBe(false)
    expect(check('auditor')).toBe(false)
    expect(check('admin', item({ status: 'done' }))).toBe(false)
    expect(check('admin', item(), heads, me({ status: 'inactive' }))).toBe(false)
  })
})

test('canOwnStep mirrors the API: role holder at the branch or department head, any level', () => {
  const st = { owner_role_id: 'r-owner', alternate_role_id: null, department_id: 'd1' }
  const heads = [{ id: 'd1', name: 'Customs', head_person_id: 'p-head' }]
  const person = (over: Partial<Me> = {}) => ({ id: 'p-x', role_id: 'r-owner', branch_id: null, status: 'active', ...over })
  expect(canOwnStep(person(), st, 'b1', heads)).toBe(true)
  expect(canOwnStep(person({ branch_id: 'b1' }), st, 'b1', heads)).toBe(true)
  expect(canOwnStep(person({ branch_id: 'b2' }), st, 'b1', heads)).toBe(false)
  expect(canOwnStep(person({ status: 'deactivated' }), st, 'b1', heads)).toBe(false)
  expect(canOwnStep(person({ role_id: 'r-other' }), st, 'b1', heads)).toBe(false)
  // A null alternate role is never held.
  expect(canOwnStep(person({ role_id: null as unknown as string }), st, 'b1', heads)).toBe(false)
  expect(canOwnStep(person({ role_id: 'r-alt' }), { ...st, alternate_role_id: 'r-alt' }, 'b1', heads)).toBe(true)
  // The head of the step's department, whatever their role or branch.
  expect(canOwnStep(person({ id: 'p-head', role_id: 'r-other', branch_id: 'b2' }), st, 'b1', heads)).toBe(true)
  expect(canOwnStep(person({ id: 'p-head', status: 'away' }), { ...st, owner_role_id: 'r-z' }, 'b1', heads)).toBe(false)
})
