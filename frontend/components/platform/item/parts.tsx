'use client'

/**
 * What the item page's tabs share: the item's status (so no tab, and no step
 * dialog, offers an action on an item that is no longer open), each step's
 * actions and dialog target, built from the step instance's own data, and the
 * text of field values.
 */
import { createContext, useContext } from 'react'
import { fieldText } from '@/components/platform/items/ItemsList'
import { type StepDialogTarget, useStepDialogs } from '@/components/platform/steps/StepDialogs'
import { RowActions } from '@/components/platform/work/WorkTable'
import type { ItemDetail, ItemStep, StepField, WorkflowField } from '@/lib/platform/api/endpoints/items'
import type { Step } from '@/lib/platform/api/types'
import { t } from '@/lib/platform/messages'
import { stepActions, type StepActions } from '@/lib/platform/permissions'
import type { Session } from '@/lib/platform/session/useSession'

export const ACTIVE = new Set(['open', 'waiting_external'])
export const FINISHED = new Set(['done', 'skipped'])

const NO_ACTIONS: StepActions = { complete: null, skip: false, waiting: false, sendBack: false, reassign: false, reopen: false }

/** The item's status, for anything under the item page that offers an action (Task 17's dialogs included). */
export interface ItemStatus {
  status: string
  /** False when the item is done or cancelled: the API refuses every step action then. */
  open: boolean
}

export const ItemStatusContext = createContext<ItemStatus>({ status: 'open', open: true })

export function useItemStatus(): ItemStatus {
  return useContext(ItemStatusContext)
}

/** The step definition `stepActions` reads, from the instance's own step (never the published workflow). */
export function stepDefinition(step: ItemStep): Step {
  return {
    id: step.step_id,
    key: step.step_key,
    // The instance carries its stage's key, not its id; `stepActions` never reads
    // the stage, so the key stands in (published stage ids change on republish).
    stage_id: step.stage_key,
    name: step.step_name,
    department_id: step.department_id,
    owner_role_id: step.owner_role_id,
    alternate_role_id: step.alternate_role_id,
    target_days: 0,
    after_keys: step.after_keys,
    critical: step.critical,
    automatic: step.automatic,
    optional: step.optional,
    kit: step.kit,
    position: step.position,
  }
}

/** What the signed-in person may do with one step. Nothing at all on an item that is not open. */
export function itemStepActions(session: Session, item: ItemDetail, step: ItemStep): StepActions {
  if (item.status !== 'open') return NO_ACTIONS
  return stepActions({
    me: session.me,
    level: session.level,
    instance: step,
    step: stepDefinition(step),
    departments: session.departments,
    itemBranchId: item.branch_id,
  })
}

export function departmentName(session: Session, id: string): string {
  return session.departments.find((d) => d.id === id)?.name ?? t('item.department.unknown')
}

export function roleName(session: Session, id: string): string {
  return session.roles.find((r) => r.id === id)?.name ?? t('item.role.unknown')
}

export function itemStepTarget(session: Session, item: ItemDetail, step: ItemStep): StepDialogTarget {
  return {
    workspaceId: item.workspace_id,
    itemId: item.id,
    itemReference: item.reference,
    branchId: item.branch_id,
    instanceId: step.instance_id,
    stepId: step.step_id,
    stepKey: step.step_key,
    stepName: step.step_name,
    departmentName: departmentName(session, step.department_id),
    ownerName: step.owner_name,
    ownerRoleId: step.owner_role_id,
    alternateRoleId: step.alternate_role_id,
    optional: step.optional,
    automatic: step.automatic,
    kit: step.kit,
    lockVersion: step.lock_version,
  }
}

const SECONDARY =
  'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,#0066FF)]'

/** A step's actions: the same as on My work for a step in progress, "Reopen" for a finished one. */
export function StepActionButtons({ session, item, step }: { session: Session; item: ItemDetail; step: ItemStep }) {
  const dialogs = useStepDialogs()
  const { open } = useItemStatus()
  if (!open) return null
  const actions = itemStepActions(session, item, step)
  const target = itemStepTarget(session, item, step)
  const hasRow = actions.complete !== null || actions.skip || actions.waiting || actions.sendBack || actions.reassign
  if (!hasRow && !actions.reopen) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {hasRow ? <RowActions actions={actions} target={target} waiting={step.status === 'waiting_external'} /> : null}
      {actions.reopen ? (
        <button
          type="button"
          aria-label={t('item.workflow.reopenStep', { step: step.step_name })}
          onClick={() => dialogs.openReopen(target)}
          className={SECONDARY}
        >
          {t('item.workflow.reopen')}
        </button>
      ) : null}
    </div>
  )
}

/** A field value as text, by its type; `null` when nothing was filled in. */
export function valueText(field: WorkflowField | StepField, value: unknown, session: Session): string | null {
  if (typeof value === 'boolean') return value ? t('item.value.yes') : t('item.value.no')
  const full: WorkflowField = {
    id: field.key,
    required: false,
    group: '',
    on_create: false,
    key_date: false,
    step_id: null,
    ...field,
  }
  return fieldText(full, value, session)
}

/** Steps completed (or skipped) out of every step. */
export function countDone(steps: ItemStep[]): number {
  return steps.filter((s) => FINISHED.has(s.status)).length
}

/** Steps grouped by stage (stage order, then step order), as the instances' own versions define them. */
export interface StageGroup {
  key: string
  name: string
  steps: ItemStep[]
}

export function stageGroups(steps: ItemStep[]): StageGroup[] {
  const sorted = [...steps].sort(
    (a, b) => a.stage_position - b.stage_position || a.position - b.position || a.step_key.localeCompare(b.step_key),
  )
  const groups: StageGroup[] = []
  for (const step of sorted) {
    const last = groups[groups.length - 1]
    if (last && last.key === step.stage_key) last.steps.push(step)
    else groups.push({ key: step.stage_key, name: step.stage_name, steps: [step] })
  }
  return groups
}

/** "1.2" for each step key: its stage's number and its place in the stage. */
export function stepNumbers(steps: ItemStep[]): Map<string, string> {
  const numbers = new Map<string, string>()
  stageGroups(steps).forEach((group, g) =>
    group.steps.forEach((step, i) => numbers.set(step.step_key, t('item.workflow.number', { stage: g + 1, step: i + 1 }))),
  )
  return numbers
}

/** Departments that own a step on the item, in workflow order, with their done and total counts. */
export function departmentProgress(steps: ItemStep[]): { id: string; done: number; total: number }[] {
  const out: { id: string; done: number; total: number }[] = []
  for (const group of stageGroups(steps)) {
    for (const step of group.steps) {
      let row = out.find((r) => r.id === step.department_id)
      if (!row) {
        row = { id: step.department_id, done: 0, total: 0 }
        out.push(row)
      }
      row.total += 1
      if (FINISHED.has(step.status)) row.done += 1
    }
  }
  return out
}
