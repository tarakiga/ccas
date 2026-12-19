/**
 * What a person may do, by the same rules the API uses. The frontend only hides
 * actions with these; the API stays the authority and its 403/409/422 replies
 * are shown in place.
 *
 * Level 1 (ruling R7): completes, or skips an optional step, as the current
 * owner or a holder of the step's role at the item's branch (never as
 * department head), as of today only (never backdated), and acknowledges their
 * own alerts. The API holds the same rule: `complete.py` refuses a level 1
 * department head and any other date, and `require("2")` in
 * `backend/app/platform/api/items.py` refuses level 1 on key date, reassign,
 * reopen, send back and waiting, as it does on creating and editing items.
 */
import type { Department, Me, Step, StepInstance } from './api/types'

export type Level = '1' | '2' | '3' | 'admin' | 'auditor'

export const LEVELS: readonly Level[] = ['1', '2', '3', 'admin', 'auditor']

export function isLevel(value: unknown): value is Level {
  return typeof value === 'string' && (LEVELS as readonly string[]).includes(value)
}

export type Action = 'createItem' | 'editItem' | 'acknowledge' | 'remind' | 'admin' | 'audit' | 'allWork'

const ALLOWED: Record<Action, readonly Level[]> = {
  createItem: ['2', '3', 'admin'],
  editItem: ['2', '3', 'admin'],
  // Every recipient marks their own alerts read (`api/alerts.py`); an auditor receives none.
  acknowledge: ['1', '2', '3', 'admin'],
  remind: ['2', '3', 'admin'],
  admin: ['admin'],
  audit: ['admin', 'auditor'],
  allWork: ['3', 'admin', 'auditor'],
}

export function can(level: Level, action: Action): boolean {
  return ALLOWED[action].includes(level)
}

export interface StepActionContext {
  me: Me
  level: Level
  instance: StepInstance
  step: Step
  departments: Department[]
  /**
   * The item's branch. A role holder tied to another branch does not hold the
   * step's role for this item (the API checks this). When left out, the
   * branch is not checked and the API decides.
   */
  itemBranchId?: string | null
}

export interface StepActions {
  complete: 'own' | 'on_behalf' | null
  skip: boolean
  waiting: boolean
  sendBack: boolean
  reassign: boolean
  reopen: boolean
}

const ACTIVE = new Set(['open', 'waiting_external'])
const FINISHED = new Set(['done', 'skipped'])

/**
 * Mirrors `backend/app/platform/items/complete.py` and `manage.py`:
 *
 * - Complete and skip need level 1 or above; waiting, send back, reassign and
 *   reopen need level 2 or above. An auditor gets nothing, and so does a
 *   deactivated person.
 * - Complete (and skip, for an optional step) needs an open step that no
 *   module completes. `own` for the current owner, a holder of the owner or
 *   alternate role (at the item's branch or all branches) or the department
 *   head (from level 2); `on_behalf` for an admin who is none of those.
 * - Reassign and send back need a step in progress (open or waiting); reopen
 *   needs a finished step that is not automatic. All three are for the
 *   department head or an admin.
 * - Waiting (start or resume) needs a step in progress and is for the current
 *   owner, the department head or an admin.
 */
export function stepActions(ctx: StepActionContext): StepActions {
  const { me, level, instance, step, departments, itemBranchId } = ctx
  const none: StepActions = {
    complete: null,
    skip: false,
    waiting: false,
    sendBack: false,
    reassign: false,
    reopen: false,
  }
  if (me.status !== 'active' || level === 'auditor' || !isLevel(level)) return none

  const isOwner = instance.owner_person_id !== null && instance.owner_person_id === me.id
  const atBranch = itemBranchId === undefined || me.branch_id === null || me.branch_id === itemBranchId
  const holdsRole =
    atBranch && (me.role_id === step.owner_role_id || (step.alternate_role_id !== null && me.role_id === step.alternate_role_id))
  const isHead = departments.some((d) => d.id === step.department_id && d.head_person_id === me.id)
  const isAdmin = level === 'admin'
  const manages = isHead || isAdmin

  const active = ACTIVE.has(instance.status)
  const finished = FINISHED.has(instance.status)

  let complete: StepActions['complete'] = null
  if (instance.status === 'open' && step.kit === null) {
    if (isOwner || holdsRole || isHead) complete = 'own'
    else if (isAdmin) complete = 'on_behalf'
  }

  if (level === '1') {
    // Ruling R7, as the API: level 1 may complete, or skip an optional step,
    // only as the current owner or a holder of the step's role at the item's
    // branch, not as department head. The API refuses level 1 on waiting, send
    // back, reassign and reopen (level 2 and above), so none is shown.
    const own = complete !== null && (isOwner || holdsRole) ? 'own' : null
    return { ...none, complete: own, skip: own !== null && step.optional }
  }

  return {
    complete,
    skip: complete !== null && step.optional,
    waiting: active && (isOwner || manages),
    sendBack: active && manages,
    reassign: active && manages,
    reopen: finished && manages && !(step.automatic && step.kit === null),
  }
}

/**
 * Whether `person` may own `step` on an item at `itemBranchId`. Mirrors
 * `complete.can_own_step`: an active person who holds the step's owner or
 * alternate role at the item's branch (a person tied to no branch covers all
 * of them), or the head of the step's department. Level plays no part. The
 * API also accepts the current owner, so callers do not leave them out.
 */
export function canOwnStep(
  person: { id: string; role_id: string; branch_id: string | null; status: string },
  step: Pick<Step, 'owner_role_id' | 'alternate_role_id' | 'department_id'>,
  itemBranchId: string,
  departments: Department[],
): boolean {
  if (person.status !== 'active') return false
  const holdsRole =
    (person.role_id === step.owner_role_id || (step.alternate_role_id !== null && person.role_id === step.alternate_role_id)) &&
    (person.branch_id === null || person.branch_id === itemBranchId)
  const isHead = departments.some((d) => d.id === step.department_id && d.head_person_id === person.id)
  return holdsRole || isHead
}

export interface KeyDateContext {
  me: Me
  level: Level
  departments: Department[]
  item: {
    status: string
    key_date_changes: number
    key_date_change_limit: number | null
    /** Every step of the item (the API creates one per step of the item's workflow version). */
    steps: { department_id: string }[]
  }
}

/** Whether `me` heads a department that owns a step of the item (the key date rule's department heads). */
export function headsItemDepartment(
  me: Pick<Me, 'id'>,
  departments: Department[],
  item: { steps: { department_id: string }[] },
): boolean {
  const owning = new Set(item.steps.map((s) => s.department_id))
  return departments.some((d) => d.head_person_id === me.id && owning.has(d.id))
}

/**
 * Who may change an item's key date ("Update {key date}"). Mirrors
 * `manage.change_key_date`: an open item; an administrator, or the head of a
 * department that owns a step of the item's workflow version; and, for
 * anyone but an administrator, fewer changes so far than the on-time rule's
 * limit. The API refuses level 1 (ruling R7) and auditors, so they never see it.
 */
export function canChangeKeyDate({ me, level, departments, item }: KeyDateContext): boolean {
  if (me.status !== 'active' || item.status !== 'open') return false
  if (level === '1' || level === 'auditor' || !isLevel(level)) return false
  if (level === 'admin') return true
  const heads = headsItemDepartment(me, departments, item)
  const underLimit = item.key_date_change_limit === null || item.key_date_changes < item.key_date_change_limit
  return heads && underLimit
}
